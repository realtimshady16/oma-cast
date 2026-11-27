import QtQuick
import Quickshell.Io
import "../core/Sessions.js" as Sessions

// Reads the omasessions index (hand-off files + recent pi workspaces).
// One bash run per refresh; `omasessions generate --stdout` prints the JSON.
Item {
  id: source

  property var rows: []
  property bool running: false
  property int revision: 0

  signal message(string level, string text, var metadata)

  function refresh() {
    if (source.running) return
    proc.collected = ""
    proc.running = true
  }

  Process {
    id: proc
    property string collected: ""
    command: ["bash", "-lc", "command -v omasessions >/dev/null 2>&1 && omasessions generate --stdout"]
    stdout: SplitParser {
      onRead: function(line) { proc.collected = proc.collected + line + "\n" }
    }
    onExited: {
      source.running = false
      var parsed = Sessions.parseIndex(proc.collected)
      if (parsed.ok) {
        source.rows = parsed.doc.sessions
        source.revision++
      } else if (proc.collected.trim().length > 0) {
        source.message("warning", parsed.error, null)
      }
      // silent when omasessions is not installed: sessions area stays empty
    }
  }
}
