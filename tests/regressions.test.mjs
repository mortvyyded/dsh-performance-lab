/**
 * Regressions for the reviewer's MET-R01..R10 findings (2026-12-13 round 2).
 *
 * Each test reproduces one reported defect on a minimal fixture, so a future
 * change that reintroduces it fails here instead of only in a hand audit.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { collect, analyseSession, aggregate } from "../src/measure.mjs";
import { loadSession } from "../src/lib/logread.mjs";
import { metaOf } from "../src/lib/meta.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BIN = path.join(ROOT, "bin", "dsh-meter.mjs");
const BASE = Date.UTC(2026, 1, 1);
const at = (ms) => BASE + ms;

const tmpRoot = () => fs.mkdtempSync(path.join(os.tmpdir(), "dsh-meter-reg-"));
const writeSession = (dir, events, { compressed = false, version = 4 } = {}) => {
  fs.mkdirSync(dir, { recursive: true });
  const body = events.map((e) => JSON.stringify(e)).join("\n") + "\n";
  const file = path.join(dir, `session.v${version}.jsonl`);
  if (compressed) fs.writeFileSync(file + ".zstd", zlib.zstdCompressSync(Buffer.from(body, "utf8")));
  else fs.writeFileSync(file, body);
  return dir;
};
const ev = (type, ms, data) => (data === undefined ? { type, time: at(ms) } : { type, time: at(ms), data });

test("MET-R06: workspace falls back to the BUCKET directory, never the session name", () => {
  const root = tmpRoot();
  const bucket = path.join(root, "--C-Users-example--");
  writeSession(path.join(bucket, "session-fixture-one"), [
    ev("session", 0, { delegationDepth: 0 }),
  ]);
  const s = loadSession("session-fixture-one", { root });
  // The bucket decodes `-` to `\` literally; it is a stable label, not a
  // normalized Windows path, which is exactly why `workspaceSource` says where
  // the value came from.
  assert.equal(s.workspace, "C\\Users\\example");
  assert.equal(s.workspaceSource, "directory");
});

test("MET-R06: an explicit workspace wins over cwd and is reported as such", () => {
  const root = tmpRoot();
  const bucket = path.join(root, "--C-ignored--");
  writeSession(path.join(bucket, "session-fixture-two"), [
    ev("session", 0, { delegationDepth: 0, workspace: "D:\\explicit-ws", cwd: "C:\\from-cwd" }),
  ]);
  const s = loadSession("session-fixture-two", { root });
  assert.equal(s.workspace, "D:\\explicit-ws");
  assert.equal(s.workspaceSource, "session header");
});

test("MET-R06: preset and role are read from the nested header and the flat event", () => {
  const root = tmpRoot();
  writeSession(path.join(root, "--C-x--", "session-fixture-three"), [
    ev("session", 0, { delegationDepth: 1, role: "delegated" }),
    ev("request/header", 1, { header: { config: { provider: "p", model: "m", agentPreset: "nested-preset" } } }),
  ]);
  const s = loadSession("session-fixture-three", { root });
  assert.equal(s.agentPreset, "nested-preset");
  assert.equal(s.presetSource, "session header");
  assert.equal(s.role, "delegated");
  const meta = metaOf(s, s.events);
  assert.equal(meta.fields.agentPreset.value, "nested-preset");
});

test("MET-R07: collect applies --limit to sessions, not to files", () => {
  const root = tmpRoot();
  for (let i = 0; i < 3; i++) {
    const dir = writeSession(path.join(root, `--C-ws${i}--`, `session-4444444${i}`), [ev("session", 0, { delegationDepth: 0 })]);
    // A recompressed session: both copies in one directory.
    writeSession(dir, [ev("session", 0, { delegationDepth: 0 })], { compressed: true, version: 3 });
    const stamp = new Date(BASE + i * 1000);
    fs.utimesSync(dir, stamp, stamp);
  }
  const sessions = collect({ dir: root, limit: 2 });
  assert.equal(sessions.length, 2, "two sessions, even though each has two files");
});

test("MET-R07: the CLI group applies --limit to sessions as well", () => {
  const root = tmpRoot();
  for (let i = 0; i < 3; i++) {
    const dir = writeSession(path.join(root, `--C-ws${i}--`, `session-5555555${i}`), [ev("session", 0, { delegationDepth: 0 })]);
    writeSession(dir, [ev("session", 0, { delegationDepth: 0 })], { compressed: true, version: 3 });
    const stamp = new Date(BASE + i * 1000);
    fs.utimesSync(dir, stamp, stamp);
  }
  const out = path.join(root, "out.json");
  execFileSync(process.execPath, [BIN, "group", "--root", root, "--limit", "2", "--json", out], { stdio: "pipe" });
  const report = JSON.parse(fs.readFileSync(out, "utf8"));
  assert.equal(report.sessions.length, 2);
});

test("MET-R09: a long job span carries no raw command in its label or payload", () => {
  const secret = "Invoke-EvilCommand --token abcdef";
  const events = [
    ev("session", 0, { delegationDepth: 0 }),
    ev("turn/start", 0),
    ev("job/registered", 1000, { jobId: "job-1", kind: "workflow", startedAt: at(1000), label: secret }),
    ev("job/settled", 1200000 + 1000, { jobId: "job-1", kind: "workflow" }),
    ev("turn/end", 1202000),
  ];
  const m = analyseSession(events);
  const job = m.longSpans.find((x) => x.kind === "job");
  assert.ok(job, "the long job is listed");
  assert.equal(job.label, "job workflow");
  assert.equal(job.id, "job-1");
  assert.equal(JSON.stringify(m).includes("Invoke-EvilCommand"), false, "the command never reaches the report");
});

test("MET-R05: identical type/time/data with different seq stays two events", () => {
  const events = [
    ev("session", 0, { delegationDepth: 0 }),
    ev("turn/start", 0),
    { type: "step/start", time: at(10), seq: 1, data: { turn: 1, step: 1 } },
    { type: "step/start", time: at(10), seq: 2, data: { turn: 1, step: 1 } },
    ev("turn/end", 600),
  ];
  const m = analyseSession(events);
  assert.equal(m.steps, 2);
});

test("MET-R02: covered time outside every turn is reported as overhang, not lost", () => {
  const events = [
    ev("session", 0, { delegationDepth: 0 }),
    ev("turn/start", 0),
    ev("step/start", 0, { turn: 1, step: 1 }),
    ev("assistant/message", 100, { turn: 1, step: 1, usage: { inputTokens: 1, outputTokens: 1 }, message: { content: [] } }),
    ev("tool/call", 100, { callId: "c1", name: "pwsh" }),
    ev("turn/end", 1000),
    ev("tool/result", 4000, { toolCallId: "c1" }),
  ];
  const agg = aggregate([analyseSession(events)]);
  assert.equal(agg.grossMs, 1000);
  assert.equal(agg.coveredMs, 4000);
  assert.equal(agg.insideTurnMs, 1000);
  assert.equal(agg.overhangMs, 3000);
  assert.equal(agg.grossMs, agg.insideTurnMs + agg.turnOnlyMs);
  assert.equal(agg.coveredMs, agg.insideTurnMs + agg.overhangMs);
});

test("MET-R01: stream, finalize and model work add up to the model span", () => {
  const events = [
    ev("session", 0, { delegationDepth: 0 }),
    ev("turn/start", 0),
    ev("step/start", 1000, { turn: 1, step: 1 }),
    {
      type: "assistant/message",
      time: at(1900),
      data: {
        turn: 1,
        step: 1,
        usage: { inputTokens: 10, cacheReadTokens: 20, outputTokens: 40 },
        message: { content: [] },
        stream: [
          { time: at(1000), type: "chunk", chunk: { type: "block-start", index: 0, blockType: "reasoning" } },
          { time0: at(1000), dt: [100, 100], index: 0, texts: ["a", "b"] },
          { time: at(1200), type: "chunk", chunk: { type: "block-end", index: 0 } },
          { time: at(1600), type: "chunk", chunk: { type: "block-start", index: 1, blockType: "text" } },
          { time: at(1800), type: "chunk", chunk: { type: "block-end", index: 1 } },
        ],
      },
    },
    ev("turn/end", 2000),
  ];
  const a = aggregate([analyseSession(events)]);
  assert.equal(a.modelMs, 900);
  assert.equal(a.streamMs.median, 800);
  assert.equal(a.finalizeMs.median, 100);
  assert.equal(a.modelWorkMs.median, 400);
  assert.equal(a.decodeTokensPerSec, 50);
  assert.equal(a.decodeSample.steps, 1);
});

test("MET-R02 round 2: overhang outside the turn keeps a signed gross-covered gap", () => {
  // Turn [4000,5000] with a model step [4000,4500]; the tool [1000,4000] ran
  // before the turn and ends exactly when it starts. gross 1000, covered 3500,
  // inside 500, overhang 3000, turnOnly 500, gap -2500 — the legacy
  // `unattributed = max(0, gross - covered)` is 0 by construction and must not
  // be read as "everything attributed".
  const events = [
    ev("session", 0, { delegationDepth: 0 }),
    ev("tool/call", 1000, { callId: "c1", name: "pwsh" }),
    ev("tool/result", 4000, { toolCallId: "c1" }),
    ev("turn/start", 4000),
    ev("step/start", 4000, { turn: 1, step: 1 }),
    ev("assistant/message", 4500, { turn: 1, step: 1, usage: { inputTokens: 1, outputTokens: 1 }, message: { content: [] } }),
    ev("turn/end", 5000),
  ];
  const a = aggregate([analyseSession(events)]);
  assert.equal(a.grossMs, 1000);
  assert.equal(a.coveredMs, 3500);
  assert.equal(a.insideTurnMs, 500);
  assert.equal(a.overhangMs, 3000);
  assert.equal(a.turnOnlyMs, 500);
  assert.equal(a.attribution.grossCoveredGapMs, -2500);
  assert.equal(a.unattributedMs, 0, "legacy field stays max(0, gross - covered)");
  assert.equal(a.insideTurnMs + a.turnOnlyMs, a.grossMs);
  assert.equal(a.insideTurnMs + a.overhangMs, a.coveredMs);
});

test("MET-R03 round 2: a turn stopped by end-seed is surfaced, not reported complete", () => {
  const events = [
    ev("session", 0, { delegationDepth: 0 }),
    ev("turn/start", 0),
    ev("step/start", 100, { turn: 1, step: 1 }),
    ev("session/end-seed", 500),
    ev("model/selection", 600, { provider: "p", model: "m" }),
    ev("turn/start", 700),
    ev("step/start", 700, { turn: 2, step: 1 }),
    ev("assistant/message", 900, { turn: 2, step: 1, usage: { inputTokens: 1, outputTokens: 1 }, message: { content: [] } }),
    ev("turn/end", 1000),
  ];
  const m = analyseSession(events);
  assert.equal(m.unfinished.turns, 1, "the seed-closed turn is not complete");
  assert.equal(m.unfinished.open[0].closedBy, "session/end-seed");
  const a = aggregate([m]);
  assert.equal(a.grossMs, 800, "the seed keeps its time boundary");
  assert.equal(a.status, "unfinished");
});

test("MET-R04 round 2: a mismatched message keeps usage and chars, drops block time", () => {
  const events = [
    ev("session", 0, { delegationDepth: 0 }),
    ev("turn/start", 0),
    ev("step/start", 100, { turn: 1, step: 1 }),
    {
      type: "assistant/message",
      time: at(300),
      data: {
        turn: 1,
        step: 2,
        usage: { inputTokens: 3, outputTokens: 40 },
        message: { content: [] },
        stream: [
          { time: at(150), type: "chunk", chunk: { type: "block-start", index: 0, blockType: "reasoning" } },
          { time0: at(150), dt: [150], index: 0, texts: ["x".repeat(10)] },
        ],
      },
    },
    ev("turn/end", 600),
  ];
  const m = analyseSession(events);
  assert.equal(m.modelMs.length, 0, "no confirmed step owns the message");
  assert.equal(m.reasoningMs, 0, "unconfirmed block time is not a completed-step metric");
  assert.equal(m.reasoningChars, 10, "characters are still counted");
  assert.equal(m.out, 40, "usage is still counted");
  assert.equal(m.unpaired.messages, 1);
  assert.equal(m.unpaired.stepMismatch, 1);
  const a = aggregate([m]);
  assert.equal(a.unconfirmed.blockMs, 150);
  assert.equal(a.unconfirmed.messages, 1);
});

test("MET-R05 round 2: flat payloads without seq stay distinct, copies still collapse", () => {
  const root = tmpRoot();
  const dir = path.join(root, "--C-x--", "session-fixture-four");
  const events = [
    { type: "session", time: at(0), data: { delegationDepth: 0 } },
    { type: "agent-preset/selected", time: at(10), agentPreset: "standard" },
    { type: "agent-preset/selected", time: at(10), agentPreset: "custom-preset" },
  ];
  writeSession(dir, events);
  const plain = loadSession(dir);
  assert.equal(plain.events.length, 3, "two distinct flat payloads survive");
  assert.equal(plain.duplicates, 0);
  assert.equal(plain.agentPreset, "custom-preset", "the later selection wins");
  // Same bytes in a second file: verbatim copies of each line collapse.
  writeSession(dir, events, { compressed: true, version: 3 });
  const both = loadSession(dir);
  assert.equal(both.events.length, 3);
  assert.equal(both.duplicates, 3);
});
