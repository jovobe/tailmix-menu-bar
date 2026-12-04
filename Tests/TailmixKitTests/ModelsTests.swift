import Foundation
import XCTest
@testable import TailmixKit

final class ModelsTests: XCTestCase {
    func testDecodesStatus() throws {
        let status = try JSONDecoder().decode(Status.self, from: Data(Fixtures.status.utf8))
        XCTAssertEqual(status.state, "up")
        XCTAssertEqual(status.profiles.map(\.name), ["home", "work", "lab"])
        XCTAssertEqual(status.profiles[0].peerCount, 3)
        XCTAssertEqual(status.profiles[0].selfDNSName, "mac.home.ts.net.")
        XCTAssertFalse(status.profiles[1].enabled)
        XCTAssertEqual(status.profiles[2].authURL, "https://login.example/a")
        XCTAssertEqual(status.profiles[2].lastError, "boom")
    }

    func testDecodesExitNodes() throws {
        let nodes = try JSONDecoder().decode(ExitNodes.self, from: Data(Fixtures.exitNodes.utf8))
        XCTAssertEqual(nodes.selected?.nodeID, "nGW")
        XCTAssertEqual(nodes.selected?.state, "installed")
        XCTAssertEqual(nodes.available.count, 2)
        XCTAssertEqual(nodes.available[1].location?.city, "Berlin")
        XCTAssertEqual(nodes.available[1].location?.priority, 50)
        XCTAssertNil(nodes.available[0].location)
    }

    func testDecodesEmptyExitNodes() throws {
        let nodes = try JSONDecoder().decode(ExitNodes.self, from: Data("{}".utf8))
        XCTAssertNil(nodes.selected)
        XCTAssertEqual(nodes.available, [])
    }

    func testDecodesOperatorAndError() throws {
        XCTAssertEqual(try JSONDecoder().decode(Operators.self, from: Data(Fixtures.operators.utf8)),
                       Operators(operators: ["alice", "group:admin"]))
        XCTAssertEqual(try JSONDecoder().decode(Operators.self, from: Data("{}".utf8)), Operators())
        let body = try JSONSerialization.jsonObject(with: ControlClient.addOperatorBody("uid:501")) as? [String: [String]]
        XCTAssertEqual(body, ["add": ["uid:501"]])
        let command = try ControlClient(socketDirectory: "/var/run/it's").addOperatorShellCommand("uid:501")
        XCTAssertEqual(command, #"'/usr/bin/curl' '--silent' '--show-error' '--fail-with-body' '--unix-socket' '/var/run/it'\''s/tailmixd.sock' '-X' 'PATCH' '-H' 'Content-Type: application/json' '--data' '{"add":["uid:501"]}' 'http://local/v1/operators'"#)
        let error = try JSONDecoder().decode(APIError.self, from: Data(Fixtures.permissionDenied.utf8))
        XCTAssertTrue(error.isPermissionDenied)
    }
}
