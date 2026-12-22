# Signing setup

A checklist for the maintainer. It needs an Apple Developer Program membership, a Mac with Xcode, and admin access to this repository, so an agent can't do it. Secret values never go into the repository, an issue, a PR or a chat with an agent.

Run the commands on the Mac, in a clone of this repository.

## 1. Developer ID Application certificate

Only the Account Holder of the developer team can create it. Apple limits how many a team can have, so reuse an existing one if you have its private key.

- [ ] In Xcode, open Settings → Accounts, select the team, then Manage Certificates → + → **Developer ID Application**. "Developer ID Installer" and "Apple Development" are the wrong kinds.
- [ ] Check that `security find-identity -v -p codesigning` lists `Developer ID Application: <name> (<team ID>)`. This full name is the signing identity. It is visible to everyone in the signed app.
- [ ] In Keychain Access, under login → My Certificates, expand the certificate and check that a private key is below it. Right-click the certificate → Export, choose the `.p12` format and set a strong password.
- [ ] Keep the `.p12` and its password in your password manager. The private key can't be downloaded from Apple again.

## 2. App Store Connect team API key

- [ ] In [App Store Connect](https://appstoreconnect.apple.com), open Users and Access → Integrations → App Store Connect API → **Team Keys**. The first time, the Account Holder has to request access there. An individual key doesn't work here, because it has no issuer ID.
- [ ] Generate a key with the **Developer** role, which is enough for notarization.
- [ ] Download `AuthKey_<key ID>.p8`. Apple offers the download only once, so keep it in your password manager too.
- [ ] Note the **key ID** next to the key and the **issuer ID** above the list.
- [ ] Check all three. This should print a (possibly empty) submission history, not an error:

  ```sh
  xcrun notarytool history --key AuthKey_<key ID>.p8 --key-id <key ID> --issuer <issuer ID>
  ```

  An error about an agreement means the Account Holder has to accept new terms on developer.apple.com.

## 3. GitHub environment `release`

Only runs on `main` can use this environment, so a PR can't read its secrets. On GitHub's Free plan, environments need a public repository.

- [ ] Create it with `main` as the only branch that can deploy:

  ```sh
  gh api -X PUT repos/jovobe/tailmix-menu-bar/environments/release \
    -F 'deployment_branch_policy[protected_branches]=false' \
    -F 'deployment_branch_policy[custom_branch_policies]=true'
  gh api -X POST repos/jovobe/tailmix-menu-bar/environments/release/deployment-branch-policies \
    -f name=main -f type=branch
  ```

- [ ] Check that this prints only `branch main`:

  ```sh
  gh api repos/jovobe/tailmix-menu-bar/environments/release/deployment-branch-policies \
    --jq '.branch_policies[] | "\(.type) \(.name)"'
  ```

- [ ] Add no required reviewers: merging a PR should be all it takes to release.

## 4. Secrets

The names must match exactly, because the release workflow reads them.

| Secret                           | Value                                           |
| -------------------------------- | ----------------------------------------------- |
| `DEVELOPER_ID_CERTIFICATE_P12`   | the `.p12` file, base64-encoded                 |
| `DEVELOPER_ID_CERTIFICATE_PASSWORD` | the password you set when exporting it       |
| `APP_STORE_CONNECT_API_KEY_P8`   | the text of the `.p8` file, unchanged           |
| `APP_STORE_CONNECT_KEY_ID`       | the key ID                                      |
| `APP_STORE_CONNECT_ISSUER_ID`    | the issuer ID                                   |

- [ ] Add them to the environment, not to the repository. The last three commands ask for the value, which keeps it out of your shell history:

  ```sh
  base64 -i <certificate>.p12 | gh secret set DEVELOPER_ID_CERTIFICATE_P12 --env release
  gh secret set APP_STORE_CONNECT_API_KEY_P8 --env release < AuthKey_<key ID>.p8
  gh secret set DEVELOPER_ID_CERTIFICATE_PASSWORD --env release
  gh secret set APP_STORE_CONNECT_KEY_ID --env release
  gh secret set APP_STORE_CONNECT_ISSUER_ID --env release
  ```

- [ ] Check that `gh secret list --env release` shows all five and `gh secret list` shows none of them.
- [ ] Delete the exported `.p12` and `.p8` files from the Mac once they are in your password manager.

## 5. Check the administrator prompt locally

The app becomes a tailmix operator by running a shell command through AppleScript with administrator privileges. The hardened runtime, which notarization requires, could block that. It didn't on 2026-12-22, without any entitlement (#7). Check again after changing how the app asks or is signed.

- [ ] Build the app with the identity from step 1. That also turns on the hardened runtime. The README describes the build script's inputs.

  ```sh
  CODESIGN_IDENTITY="Developer ID Application: <name> (<team ID>)" ./build-app.sh
  ```

- [ ] Check the signature:

  ```sh
  codesign -dvv "build/Tailmix Menu Bar.app"
  ```

  It must show `flags=0x10000(runtime)`, `Authority=Developer ID Application: …` and a `Timestamp=` line. `Signature=adhoc` means the identity wasn't used.
- [ ] Make sure your user isn't an operator yet. List the operators:

  ```sh
  curl --unix-socket /var/run/tailmix/tailmixd.sock http://local/v1/operators
  ```

  If an entry matches you (your user name, `uid:<your id>`, or one of your groups), note it and remove it:

  ```sh
  sudo curl --unix-socket /var/run/tailmix/tailmixd.sock -X PATCH \
    -H 'Content-Type: application/json' --data '{"remove":["<entry>"]}' http://local/v1/operators
  ```

- [ ] Quit every other copy of the app, open the new build and choose "Allow … to Control tailmix…" from its menu.
- [ ] Check that macOS asked for an administrator password and that the operator list now contains `uid:<your id>`. Add back any entry you still need, with `"add"` instead of `"remove"`.
- [ ] If the prompt was blocked, try again with the Apple Events entitlement. Save this as `~/entitlements.plist`, outside the repository:

  ```xml
  <?xml version="1.0" encoding="UTF-8"?>
  <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
  <plist version="1.0">
  <dict>
    <key>com.apple.security.automation.apple-events</key>
    <true/>
  </dict>
  </plist>
  ```

  Then sign the built app again and repeat the check:

  ```sh
  codesign --force --options runtime --timestamp --entitlements ~/entitlements.plist \
    --sign "Developer ID Application: <name> (<team ID>)" "build/Tailmix Menu Bar.app"
  ```

  If that fixes it, the build script has to sign with this entitlement.
