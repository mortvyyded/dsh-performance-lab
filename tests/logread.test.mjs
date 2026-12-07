// Synthetic-event tests for the shared log reader. No user data, no real logs:
// every event here is built in the test.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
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
