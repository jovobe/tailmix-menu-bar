# Tailmix Menu Bar

An unofficial macOS menu bar app for
[tailmix](https://github.com/maisem/tailmix). It is not made or supported by the
tailmix project, so please report problems with the app in
[this repository](https://github.com/jovobe/tailmix-menu-bar/issues).

From the menu bar you can:

- connect and disconnect each profile;
- pick an exit node from any connected profile, grouped by profile and, for
  nodes that report a location such as Mullvad, by country and city;
- turn the exit node off and back on (the app remembers the last one);
- open a profile's login page when it needs a login.

It talks to `tailmixd` over its control socket (`/var/run/tailmix/tailmixd.sock`)
and reads the state every few seconds and each time the menu opens.

## Requirements

- macOS 13 or newer
- tailmix v0.1.23 or newer, installed and running (see the
  [tailmix README](https://github.com/maisem/tailmix#install))
- Swift 5.9 or newer, from Xcode or the Command Line Tools, to build it

## Build and install

```sh
./build-app.sh                         # from the repository root
cp -R "build/Tailmix Menu Bar.app" /Applications/
open "/Applications/Tailmix Menu Bar.app"
```

The script takes these environment variables, all optional:

| Variable            | Meaning                                                                             | Default             |
| ------------------- | ----------------------------------------------------------------------------------- | ------------------- |
| `VERSION`           | the app's version, as `X.Y.Z`                                                       | `0.0.0`             |
| `ARCHS`             | architectures to build for, separated by spaces; more than one needs Xcode          | this Mac's          |
| `CODESIGN_IDENTITY` | signing identity; also turns on the hardened runtime and a secure timestamp         | none: signed ad hoc |
| `OUTPUT_DIR`        | where to put the app; a relative path starts at the repository root                 | `build`             |

For example, to build version 1.2.3 for both Apple silicon and Intel Macs:

```sh
VERSION=1.2.3 ARCHS="arm64 x86_64" ./build-app.sh
```

A build without a signing identity needs no credentials, but is only meant for
the Mac that built it: on other Macs, Gatekeeper blocks it once it has been
downloaded.

Choose **Open at Login** in the menu to start it automatically.

## Permissions

Anyone can read tailmix's state. Changes need root or an *operator*. tailmixd
keeps a list of operators (user names, `uid:N`, `gid:N` or `group:NAME`) that
only root may change; see the control API section of
[docs/profile-management.md](https://github.com/maisem/tailmix/blob/main/docs/profile-management.md#daemon-control-api).

The first time you use the app, choose **Allow <you> to Control tailmix…** and
enter an administrator password. This adds `uid:<your uid>` to the list by
sending `PATCH /v1/operators` to the daemon socket. tailmix has no CLI command
for operators yet, so to do it in a terminal use curl:

```sh
sock=/var/run/tailmix/tailmixd.sock
curl --unix-socket $sock http://local/v1/operators
sudo curl --unix-socket $sock -X PATCH -H 'Content-Type: application/json' \
  --data "{\"add\":[\"$USER\"]}" http://local/v1/operators
sudo curl --unix-socket $sock -X DELETE http://local/v1/operators   # clear
```

## Develop

The package has two targets:

- `TailmixKit` contains the control API client, its JSON models and the menu
  model. It does not depend on AppKit, so its tests also run on Linux:
  `swift test`. On macOS the tests need Xcode.
- `TailmixMenu` contains the AppKit status item and menu.

To use another daemon socket directory, run
`defaults write io.github.jovobe.tailmix-menu-bar SocketDirectory /path/to/dir`.

## License

BSD-3-Clause, see [LICENSE](LICENSE). It also carries tailmix's copyright
notice, because the app's models mirror tailmix's control API.

The agent skills in `.claude/skills` are not part of the app. They come from
[mattpocock/skills](https://github.com/mattpocock/skills) and are under the MIT
license, see [.claude/skills/LICENSE](.claude/skills/LICENSE).
