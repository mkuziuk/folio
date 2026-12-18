import AppKit
import Foundation

// Count only the hidden test agent's activations. A Space change is diagnostic:
// the reader may be working in another desktop while the suite runs.
let center = NSWorkspace.shared.notificationCenter
let bundle = ProcessInfo.processInfo.environment["FOLIO_TEST_BUNDLE_ID"] ?? "app.folio.hidden-tests"
var activations = 0
var spaces = 0
let focus = center.addObserver(
    forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main
) { notification in
    if let app = notification.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication,
       app.bundleIdentifier == bundle {
        activations += 1
        print("Unexpected activation of \(bundle), PID \(app.processIdentifier)")
    }
}
let change = center.addObserver(
    forName: NSWorkspace.activeSpaceDidChangeNotification, object: nil, queue: .main
) { _ in
    spaces += 1
}
let process = Process()
process.executableURL = URL(fileURLWithPath: "/usr/bin/env")
process.arguments = Array(CommandLine.arguments.dropFirst())
try process.run()
while process.isRunning { RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.1)) }
RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.3))
print("Test app activations: \(activations), Space changes: \(spaces)")
exit(activations > 0 ? 1 : process.terminationStatus)
