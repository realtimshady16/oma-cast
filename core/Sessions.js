// Sessions: hand-off files + recent pi workspaces from the omasessions index
// (bash+jq; see ../../omasessions/bin/omasessions), turned into oma-cast
// candidates, pushed-view sections and launch argv. Pure logic; no Qt.
//
// Which agent a row opens is decided at launch time, not from the row: the
// Omarchy default agent (omarchy-default-agent), read live by the preflight.
// The row's harness field is only a search keyword. One exception: a pi
// session file resumes only in pi, so resume rows always run pi.

var LAUNCH_APP_ID = "oma.sessions"

// row shape from omasessions (one of):
//   {kind:"handoff",   id, topic, cwd, harness, updated, path}
//   {kind:"pi-resume", id, topic, cwd, harness, updated, path, sessionFile, sessionName, resume:true}



function workspaceLabel(cwd, home) {
  var c = String(cwd || "")
  if (home && c.indexOf(home) === 0) c = "~" + c.slice(home.length)
  return c || cwd
}

function parseIndex(text) {
  try {
    var doc = JSON.parse(String(text || ""))
    if (!doc || !Array.isArray(doc.sessions)) return { ok: false, error: "index has no sessions array" }
    return { ok: true, doc: doc }
  } catch (e) {
    return { ok: false, error: "unreadable omasessions index: " + e }
  }
}

var GLYPH = "\uf489"       // nf-oct-terminal

function candidateFromRow(row, nowMs, home) {
  var isResume = !!row.resume
  return {
    id: "sessions:" + row.kind + ":" + row.id,
    type: "command",
    kind: "session",
    title: String(row.topic || "Session"),
    subtitle: workspaceLabel(row.cwd, home) + (isResume ? "  · resume" : ""),
    keywords: ["session", "sessions", "pi", String(row.harness || ""), "handoff", "workspace",
      workspaceLabel(row.cwd, home), String(row.sessionName || "")],
    typeLabel: row.kind === "handoff" ? "Hand-off" : "Pi Session",
    glyph: GLYPH,
    session: {
      cwd: String(row.cwd || ""),
      resume: isResume,
      harness: String(row.harness || "pi"),
      sessionFile: String(row.sessionFile || ""),
      updated: String(row.updated || "")
    },
    rootSearch: { when: "searching" }
  }
}

// Cap keeps the root search from drowning in rows; the pushed view shows all.
var ROOT_ROWS_LIMIT = 32

function candidates(doc, nowMs, home) {
  var rows = (doc && doc.sessions) || []
  var out = []
  for (var i = 0; i < rows.length && out.length < ROOT_ROWS_LIMIT; i++) {
    if (!rows[i].cwd || !rows[i].topic) continue
    out.push(candidateFromRow(rows[i], nowMs, home))
  }
  return out
}

var DAY = 86400000

// Pushed view: newest first, bucketed by recency, filtered by query.
function viewSections(doc, query, nowMs, home) {
  var q = String(query || "").trim().toLowerCase()
  var rows = (doc && doc.sessions) || []
  var buckets = [{ id: "now", title: "Last 48 hours", max: 2 * DAY }, { id: "week", title: "Older than 48 hours", max: 30 * DAY }, { id: "older", title: "Older", max: Infinity }]
  var out = []
  for (var b = 0; b < buckets.length; b++) {
    var items = []
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i]
      if (!row.cwd || !row.topic) continue
      if (q) {
        var hay = (row.topic + " " + row.cwd + " " + (row.harness || "")).toLowerCase()
        if (hay.indexOf(q) < 0) continue
      }
      var age = msAge(row.updated, nowMs)
      if (!(age >= 0) || age > buckets[b].max || (b > 0 && age <= buckets[b - 1].max)) continue
      items.push({ candidate: candidateFromRow(row, nowMs, home), record: null })
    }
    if (items.length) out.push({ id: "sessions-" + buckets[b].id, title: buckets[b].title, rows: items })
  }
  return out
}

function msAge(updated, nowMs) {
  var t = Date.parse(String(updated || ""))
  if (isNaN(t)) return -1
  return Math.max(0, nowMs - t)
}

// The terminal is whatever Omarchy's default terminal is; `env -C` changes
// directory for the child (coreutils, always present) — no shell quoting.
// The agent is Omarchy's default, read live so changing it in Omarchy
// Settings applies immediately; it is echoed as the last line on success.
function preflightScript() {
  return [
    'for tool in omarchy-launch-tui xdg-terminal-exec env omarchy-default-agent; do',
    '  command -v "$tool" >/dev/null 2>&1 || { printf "Session launch unavailable: missing %s. Update Omarchy.\\n" "$tool"; exit 1; }',
    'done',
    'agent=$(omarchy-default-agent) || { printf "Could not read the default agent\\n"; exit 1; }',
    '[[ -n $agent ]] || { printf "Choose a default agent in Omarchy Settings first\\n"; exit 1; }',
    'command -v "$agent" >/dev/null 2>&1 || { printf "Your default agent is not installed\\n"; exit 1; }',
    'terminal=$(xdg-terminal-exec --print-id 2>/dev/null) || { printf "Choose an installed default terminal in Omarchy Settings\\n"; exit 1; }',
    '[[ -n $terminal ]] || { printf "Choose an installed default terminal in Omarchy Settings\\n"; exit 1; }',
    'printf \'%s\\n\' "$agent"'
  ].join("\n")
}

// The agent name is the preflight's last output line; anything above it is
// diagnostic text from a failing check, which never reaches this path.
function defaultAgent(output) {
  var lines = String(output || "").trim().split("\n")
  var agent = lines[lines.length - 1] || ""
  return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(agent) ? agent : ""
}

// The agent is the Omarchy default read at launch. A pi session file only
// resumes in pi, so resume rows run pi regardless of the default.
function agentArgv(agent, resume, sessionFile) {
  if (resume && sessionFile) return ["pi", "--session", sessionFile]
  return [String(agent || "pi")]
}

function launchArgv(c, agent) {
  var s = (c && c.session) || { cwd: c.cwd, resume: c.resume, harness: c.harness, sessionFile: c.sessionFile }
  if (!s.cwd) throw new Error("Session has no workspace")
  return ["omarchy-launch-tui", "--app-id=" + LAUNCH_APP_ID, "env", "-C", String(s.cwd)]
    .concat(agentArgv(agent, s.resume, s.sessionFile))
}

if (typeof module !== "undefined") {
  module.exports = {
    LAUNCH_APP_ID: LAUNCH_APP_ID,
    ROOT_ROWS_LIMIT: ROOT_ROWS_LIMIT,
    parseIndex: parseIndex,
    candidateFromRow: candidateFromRow,
    candidates: candidates,
    viewSections: viewSections,
    preflightScript: preflightScript,
    defaultAgent: defaultAgent,
    agentArgv: agentArgv,
    launchArgv: launchArgv
  }
}
