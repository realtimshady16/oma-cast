import QtQuick
import Quickshell.Io
import "../core/Sessions.js" as Sessions

// Terminal-that-is-configured launch for sessions, keeping AgentLauncher's
// bounded preflight shape: check tooling first (which also reads the live
// default agent), only then build argv from the candidate.
Item {
  id: service
  property bool checking: false
  property var pendingCandidate: null
  property string output: ""
  signal prepared(var argv)
  signal failed(string message)

  function start(candidate) {
    if (service.checking) throw new Error("Session launch is already being checked")
    if (!candidate || !candidate.session || !candidate.session.cwd) throw new Error("Session has no workspace")
    service.pendingCandidate = candidate
    service.output = ""
    service.checking = true
    timeout.restart()
    check.running = true
  }

  function cancel() {
    service.pendingCandidate = null
    timeout.stop()
    check.running = false
  }

  Component.onDestruction: service.cancel()

  Timer {
    id: timeout
    interval: 5000
    onTriggered: {
      service.cancel()
      service.failed("Session launch check timed out. Try again.")
    }
  }

  Process {
    id: check
    command: ["bash", "-lc", Sessions.preflightScript()]
    stdout: SplitParser {
      onRead: function(line) { service.output = (service.output + line + "\n").slice(0, 400) }
    }
    onExited: function(exitCode, exitStatus) {
      timeout.stop()
      var candidate = service.pendingCandidate
      service.pendingCandidate = null
      service.checking = false
      if (!candidate) return
      if (exitCode !== 0 || exitStatus !== 0) {
        service.failed(service.output.trim() || "Could not check the default agent or terminal. Try again.")
        return
      }
      var agent = Sessions.defaultAgent(service.output)
      if (!agent) {
        service.failed("Could not read the default agent. Try again.")
        return
      }
      service.prepared(Sessions.launchArgv(candidate, agent))
    }
  }
}
