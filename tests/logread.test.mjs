// Synthetic-event tests for the shared log reader. No user data, no real logs:
// every event here is built in the test.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { normalizeTime, normalizeEvent, readLines, loadSession, resolveSessionDir } from "../src/lib/logread.mjs";

function tempSession(lines) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-meter-test-"));
  const file = path.join(dir, "session.v4.jsonl");
  fs.writeFileSync(file, lines.map((l) => (typeof l === "string" ? l : JSON.stringify(l))).join("\n") + "\n", "utf8");
  return dir;
}

test("normalizeTime accepts epoch ms, ISO strings and numeric strings, rejects junk", () => {
  assert.equal(normalizeTime(1_760_000_000_000), 1_760_000_000_000);
  assert.equal(normalizeTime("1760000000000"), 1_760_000_000_000);
  assert.equal(normalizeTime("2026-12-06T15:50:41+03:00"), Date.parse("2026-12-06T15:50:41+03:00"));
  assert.equal(normalizeTime("not a time"), null);
  assert.equal(normalizeTime(null), null);
  assert.equal(normalizeTime(undefined), null);
});

test("normalizeEvent converts time without mutating the input", () => {
  const input = { type: "turn/start", time: "1760000000000" };
  const out = normalizeEvent(input);
  assert.equal(out.time, 1_760_000_000_000);
  assert.equal(input.time, "1760000000000");
  assert.equal(normalizeEvent({ type: "x" }).time, undefined);
});

test("readLines counts unparsable lines instead of dropping them silently", () => {
  const dir = tempSession(['{"type":"a","time":1}', '{"type":"b","time":2', '{"type":"c","time":3}']);
  const { events, badLines, lines } = readLines(path.join(dir, "session.v4.jsonl"));
  assert.equal(events.length, 2);
  assert.equal(badLines, 1);
  assert.equal(lines, 3);
});

test("loadSession drops exact duplicates, counts them and keeps timestamps numeric", () => {
  const dir = tempSession([
    { type: "session", time: 1, data: { delegationDepth: 1 } },
    { type: "turn/start", time: 2 },
    { type: "turn/start", time: 2 },
    { type: "turn/end", time: 3 },
  ]);
  const session = loadSession(dir);
  assert.equal(session.events.length, 3);
  assert.equal(session.duplicates, 1);
  assert.equal(session.depth, 1);
  assert.equal(session.role, "delegated");
  assert.ok(session.warnings.some((w) => w.includes("duplicate")));
  assert.equal(typeof session.events[1].time, "number");
});

test("loadSession reports a session with no log file", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-meter-empty-"));
  assert.throws(() => loadSession(dir), /no session\.v/);
});

test("resolveSessionDir finds a directory by name prefix, newest wins", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-meter-root-"));
  // Explicit mtimes: two directories created in the same millisecond tie on mtime,
  // and a fast CI filesystem does exactly that.
  const stamps = { "abc111-aaaa": 1_700_000_000, "abc222-bbbb": 1_700_000_100, "zzz999-cccc": 1_700_000_050 };
  for (const [name, seconds] of Object.entries(stamps)) {
    const dir = path.join(root, name);
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, "session.v4.jsonl"), "", "utf8");
    fs.utimesSync(dir, seconds, seconds);
  }
  const found = resolveSessionDir("abc", root);
  assert.equal(path.basename(found), "abc222-bbbb");
  assert.throws(() => resolveSessionDir("nope", root), /no session directory/);
});

test("a path that does not exist is reported as that path, not as a missing root", () => {
  // Regression: the CLI used to fall back to ~/.dsh/sessions and report a missing
  // root there, pointing the reader away from the path they actually typed.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-meter-root2-"));
  const missing = path.join(root, "does-not-exist");
  assert.throws(() => resolveSessionDir(missing, root), /no session directory at /);
  assert.throws(() => resolveSessionDir(missing, root), (err) => !/sessions root/.test(err.message));
  assert.throws(() => resolveSessionDir("./relative-nowhere", root), /no session directory at /);
  // A bare name without a separator still searches the root by prefix.
  assert.throws(() => resolveSessionDir("zzz-not-there", root), /no session directory starts with/);
});

test("flat Session V4 header: role, depth, workspace and preset come from the event itself", () => {
  const dir = tempSession([
    {
      type: "session",
      version: 4,
      time: 1,
      role: "delegated",
      delegationDepth: 2,
      cwd: "C:/work/alpha",
      agentPreset: "target-preset",
    },
    { type: "turn/start", time: 2, data: { turn: 1 } },
    { type: "turn/end", time: 3, data: { turn: 1 } },
  ]);
  const session = loadSession(dir);
  assert.equal(session.role, "delegated", "the flat role is observed, not derived");
  assert.equal(session.depth, 2);
  assert.equal(session.workspace, "C:/work/alpha");
  assert.equal(session.workspaceSource, "cwd");
  assert.equal(session.agentPreset, "target-preset");
  assert.equal(session.presetSource, "session header");
});

test("the preset the session actually ran wins over the header and the conflict is reported", () => {
  const dir = tempSession([
    { type: "session", time: 1, agentPreset: "old-preset" },
    { type: "agent-preset/selected", time: 2, data: { agentPreset: "new-preset" } },
  ]);
  const session = loadSession(dir);
  assert.equal(session.agentPreset, "new-preset");
  assert.equal(session.presetSource, "agent-preset/selected");
  assert.deepEqual(session.presetConflict, { header: "old-preset", selected: "new-preset" });
});

test("plain and zstd copies of one log are read once, and the repeats are counted", () => {
  const lines = [
    { type: "session", time: 1 },
    { type: "turn/start", time: 2, data: { turn: 1 } },
    { type: "turn/end", time: 3, data: { turn: 1 } },
  ];
  const text = lines.map((l) => JSON.stringify(l)).join("\n") + "\n";
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-meter-zstd-"));
  fs.writeFileSync(path.join(dir, "session.v4.jsonl"), text, "utf8");
  fs.writeFileSync(path.join(dir, "session.v4.jsonl.zstd"), zlib.zstdCompressSync(Buffer.from(text, "utf8")));
  const session = loadSession(dir);
  assert.equal(session.files.length, 2, "both files are read");
  assert.equal(session.events.length, 3, "the same event must not be counted twice");
  assert.equal(session.duplicates, 3, "every repeat is counted, not hidden");
});
