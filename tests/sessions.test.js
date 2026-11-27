const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { spawnSync } = require("node:child_process")
const RS = require("../core/RootSearch.js")
const Sessions = require("../core/Sessions.js")
const OMARCHY = "/nix/omarchy-test"

const HOME = "/home/test"
const NOW = Date.parse("2026-11-06T10:00:00Z")

const rows = [
  { kind: "handoff", id: "h1", topic: "thinking-space", cwd: HOME + "/thinking", harness: "pi", updated: "2026-11-06T05:20:00+02:00", path: HOME + "/thinking/.handoff/HANDOFF.md" },
  { kind: "pi-resume", id: "s2", topic: "Chat app research", cwd: HOME + "/thinking", harness: "pi", updated: "2026-11-06T03:22:00+02:00", path: HOME + "/.pi/agent/sessions/x_2.jsonl", sessionFile: HOME + "/.pi/agent/sessions/x_2.jsonl", sessionName: "", resume: true }
]

function ctx(extra) { return Object.assign({ commands: {}, frecency: {}, nowMs: NOW, sensitivity: "medium" }, extra || {}) }

test("parseIndex rejects junk and accepts well-formed indexes", () => {
  assert.equal(Sessions.parseIndex("not json").ok, false)
  assert.equal(Sessions.parseIndex("{}").ok, false)
  const good = Sessions.parseIndex('{"generatedAt":"x","sessions":[]}')
  assert.equal(good.ok, true)
  assert.deepEqual(good.doc.sessions, [])
})

test("candidates keep row identity and hide the home prefix in subtitles", () => {
  const cs = Sessions.candidates({ sessions: rows }, NOW, HOME)
  assert.equal(cs.length, 2)
  assert.equal(cs[0].id, "sessions:handoff:h1")
  assert.equal(cs[0].kind, "session")
  assert.equal(cs[0].title, "thinking-space")
  assert.equal(cs[0].subtitle, "~/thinking")
  assert.equal(cs[0].typeLabel, "Hand-off")
  assert.equal(cs[1].subtitle.indexOf("~/thinking  · resume") >= 0, true)
  assert.equal(cs[1].session.resume, true)
})

test("launch argv uses the configured terminal, env -C, and the default agent", () => {
  const cs = Sessions.candidates({ sessions: rows }, NOW, HOME)
  assert.deepEqual(Sessions.launchArgv(cs[0], "claude"),
    ["omarchy-launch-tui", "--app-id=" + Sessions.LAUNCH_APP_ID, "env", "-C", HOME + "/thinking", "claude"])
  assert.deepEqual(Sessions.launchArgv(cs[0], "pi"),
    ["omarchy-launch-tui", "--app-id=" + Sessions.LAUNCH_APP_ID, "env", "-C", HOME + "/thinking", "pi"])
  // A pi session file resumes only in pi, whatever the default agent is.
  assert.deepEqual(Sessions.launchArgv(cs[1], "claude"),
    ["omarchy-launch-tui", "--app-id=" + Sessions.LAUNCH_APP_ID, "env", "-C", HOME + "/thinking", "pi", "--session", rows[1].sessionFile])
})

test("agent argv follows the default agent; pi session files resume only in pi", () => {
  assert.deepEqual(Sessions.agentArgv("pi", false, ""), ["pi"])
  assert.deepEqual(Sessions.agentArgv("claude", false, ""), ["claude"])
  assert.deepEqual(Sessions.agentArgv("codex", false, ""), ["codex"])
  assert.deepEqual(Sessions.agentArgv("", false, ""), ["pi"])
  assert.deepEqual(Sessions.agentArgv("pi", true, "/a/b.jsonl"), ["pi", "--session", "/a/b.jsonl"])
  assert.deepEqual(Sessions.agentArgv("claude", true, "/a/b.jsonl"), ["pi", "--session", "/a/b.jsonl"])
})

test("defaultAgent takes the preflight's last output line and rejects junk", () => {
  assert.equal(Sessions.defaultAgent("codex\n"), "codex")
  assert.equal(Sessions.defaultAgent("noise\ncodex\n"), "codex")
  assert.equal(Sessions.defaultAgent(""), "")
  assert.equal(Sessions.defaultAgent("not an agent"), "")
  assert.equal(Sessions.defaultAgent("$(rm -rf ~)"), "")
})

test("viewSections bucket by recency and honor the query", () => {
  const doc = { sessions: rows.concat([
    { kind: "handoff", id: "h3", topic: "mzanti backend", cwd: HOME + "/Work", harness: "pi", updated: "2026-06-01T00:00:00Z", path: "/x" }
  ]) }
  const all = Sessions.viewSections(doc, "", NOW, HOME)
  assert.equal(all.length, 2)
  assert.equal(all[0].title, "Last 48 hours")
  assert.equal(all[0].rows.length, 2)
  assert.equal(all[1].title, "Older")
  const filtered = Sessions.viewSections(doc, "mzanti", NOW, HOME)
  assert.equal(filtered.length, 1)
  assert.equal(filtered[0].rows[0].candidate.title, "mzanti backend")
})

test("sessions rows carry the generic command actions", () => {
  const cs = Sessions.candidates({ sessions: rows }, NOW, HOME)
  const actions = RS.actionsFor(cs[1])
  assert.equal(actions[0].id, "open")
  assert.equal(actions[0].title, "Resume Session")
  assert.ok(actions.some(a => a.id === "copy-workspace"))
  assert.ok(actions.some(a => a.id === "favorite-add"))
  assert.ok(actions.some(a => a.id === "set-alias"))
  const handoffPrimary = RS.actionsFor(cs[0])[0]
  assert.equal(handoffPrimary.title, "Open Workspace")
})

test("the Sessions browser is a BUILTins command that pushes the sessions view", () => {
  const b = RS.BUILTINS.find(x => x.id === "builtin:sessions")
  assert.ok(b, "builtin exists")
  assert.deepEqual(b.run.push, { kind: "sessions", title: "Sessions" })
  const cand = RS.builtinCandidate(b)
  assert.ok(RS.actionsFor(cand)[0])
})

test("sessions appear in root search results by query text", () => {
  const cands = Sessions.candidates({ sessions: rows }, NOW, HOME)
    .concat(RS.BUILTINS.map(RS.builtinCandidate))
  const sections = RS.rootSections(cands, "chat", ctx(), { Ranker: require("../core/Ranker.js"), Frecency: require("../core/Frecency.js"), OmarchyMenu: require("../core/OmarchyMenu.js") })
  assert.equal(sections[0].id, "results")
  assert.ok(sections[0].rows.some(r => r.candidate.title === "Chat app research"))
})

function preflightFixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oma-cast-sessions-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const script = (name, source) => fs.writeFileSync(path.join(dir, name), "#!/bin/bash\n" + source, { mode: 0o700 })
  for (const tool of ["omarchy-launch-tui", "env", "pi", "claude", "codex", "opencode"]) script(tool, "exit 0\n")
  script("omarchy-default-agent", 'printf "%s" "${TEST_AGENT-codex}"\n')
  script("xdg-terminal-exec", '[[ $1 == --print-id ]] || exit 9\nprintf "%s" "${TEST_TERMINAL-foot.desktop}"\n')
  const env = { ...process.env, PATH: dir }
  return { dir, env, script, check: extra => spawnSync("/bin/bash", ["-c", Sessions.preflightScript()], { env: { ...env, ...extra }, encoding: "utf8" }) }
}

test("preflight echoes the default agent on success", t => {
  const f = preflightFixture(t)
  for (const agent of ["pi", "claude", "codex", "opencode"]) {
    const r = f.check({ TEST_AGENT: agent })
    assert.equal(r.status, 0, r.stdout + r.stderr)
    assert.equal(Sessions.defaultAgent(r.stdout), agent)
  }
})

test("preflight distinguishes missing tooling, default agent, installation and terminal", t => {
  const f = preflightFixture(t)
  for (const [envv, message] of [
    [{ TEST_AGENT: "" }, /Choose a default agent/],
    [{ TEST_AGENT: "not-installed" }, /default agent is not installed/],
    [{ TEST_TERMINAL: "" }, /default terminal/]
  ]) {
    const r = f.check(envv)
    assert.equal(r.status, 1)
    assert.match(r.stdout, message)
  }
  fs.unlinkSync(path.join(f.dir, "omarchy-default-agent"))
  assert.match(f.check().stdout, /missing omarchy-default-agent/)
})
