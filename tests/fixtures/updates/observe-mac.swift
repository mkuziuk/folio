// Look up only the exact disposable bundle. Never activate or quit another copy.
import AppKit
import Foundation

let target = URL(fileURLWithPath: CommandLine.arguments[1]).resolvingSymlinksInPath()
let apps = NSRunningApplication.runningApplications(withBundleIdentifier: "app.folio.reader")
let matches = apps.filter { $0.bundleURL?.resolvingSymlinksInPath().path == target.path }
guard matches.count == 1, let app = matches.first, !app.isTerminated,
      let executable = Bundle(url: target)?.executableURL?.resolvingSymlinksInPath(),
      ["Rillo", "Folio"].contains(executable.lastPathComponent),
      executable == target.appendingPathComponent("Contents/MacOS/" + executable.lastPathComponent),
      app.executableURL?.resolvingSymlinksInPath() == executable
else { exit(2) }
let env = ProcessInfo.processInfo.environment
let hosted = env["RUNNER_ENVIRONMENT"] == "github-hosted" && env["GITHUB_ACTIONS"] == "true"
guard hosted || !app.isActive else { exit(3) }
print(app.processIdentifier)
if CommandLine.arguments.count == 3 && CommandLine.arguments[2] == "--quit" {
    guard app.terminate() else { exit(4) }
    let deadline = Date().addingTimeInterval(15)
    while !app.isTerminated && Date() < deadline {
        RunLoop.main.run(until: Date().addingTimeInterval(0.1))
    }
    guard app.isTerminated else { exit(5) }
}
