/**
 * Selftest for the measuring kernel: builds synthetic session logs with hand-computed
 * numbers and checks every figure the report prints — including the three
 * clocks (gross / net / wait), parallel-call de-duplication and the exclusion of
 * a suspended (app closed) tool pair. Runs offline, touches only a temp folder.
 *
 *   node tests/selftest.mjs
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { readEvents, analyseSession, aggregate, unionMs, MAX_SPAN_MS, setExcludeOverSpan } from "../src/measure.mjs";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-timing-"));
const write = (name, events) => {
  const dir = path.join(tmp, "sessions", "workspace-x", name);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "session.v4.jsonl");
  fs.writeFileSync(file, events.map((e) => JSON.stringify(e)).join("\n") + "\n", "utf8");
  return file;
};

const answer = (ms, blocks) => ({
  type: "assistant/message",
  time: ms,
  data: {
    turn: 1,
    step: 1,
    usage: {},
    message: { role: "assistant", source: { provider: "deepseek-account", model: "deepseek-flash" }, content: [] },
    stream: blocks,
  },
});

// Session A. Timeline, in ms:
//   1000 turn/start, step 1 starts
//   2000 first block (TTFT 1000), reasoning block 2000..4000 (2000)
//   4000..4500 tool-arg block (500), step 1 ends at 6000 (model step 5000)
//   6100..7100 two tool calls IN PARALLEL, 1000 each (sum 2000, wall 1000)
//   7200..9200 step 2 (2000), then the agent waits 3000 on the human
//   12300 turn/end -> gross 11300, net 11000 (three 100 ms gaps), idle 300
const sessionA = [
  { type: "session", version: 4, id: "session-a", time: 900 },
  { type: "model/selection", time: 950, data: { provider: "deepseek-account", model: "deepseek-flash", reasoningEffort: "low" } },
  { type: "turn/start", time: 1000, data: { turn: 1 } },
  { type: "step/start", time: 1000, data: { turn: 1, step: 1 } },
  answer(6000, [
    { type: "chunk", time: 2000, chunk: { type: "block-start", index: 0, blockType: "reasoning" } },
    { type: "reasoning-chunks", time0: 2100, index: 0, dt: [100, 700] },
    { type: "chunk", time: 4000, chunk: { type: "block-end", index: 0, block: { type: "reasoning", text: "x" } } },
    { type: "chunk", time: 4000, chunk: { type: "block-start", index: 1, blockType: "tool-call" } },
    { type: "tool-call-chunks", time0: 4000, index: 1, dt: [100, 300], id: "c1", name: "read", args: ["{}"] },
    { type: "chunk", time: 4500, chunk: { type: "block-end", index: 1, block: { type: "tool-call", id: "c1", name: "read" } } },
  ]),
  { type: "tool/call", time: 6100, data: { turn: 1, step: 1, callId: "c1", name: "read", arguments: "{}" } },
  { type: "tool/call", time: 6100, data: { turn: 1, step: 1, callId: "c3", name: "read", arguments: "{}" } },
  { type: "job/registered", time: 6100, data: { jobId: "j1", kind: "read" } },
  { type: "job/settled", time: 7100, data: { jobId: "j1" } },
  { type: "tool/result", time: 7100, data: { turn: 1, step: 1, message: { role: "tool", source: { kind: "tool", callId: "c1" } }, content: [] } },
  { type: "tool/result", time: 7100, data: { turn: 1, step: 1, message: { role: "tool", source: { kind: "tool", callId: "c3" } }, content: [] } },
  { type: "step/start", time: 7200, data: { turn: 1, step: 2 } },
  {
    type: "assistant/message",
    time: 9200,
    data: {
      turn: 1,
      step: 2,
      usage: { inputTokens: 100, outputTokens: 50, cacheReadTokens: 900 },
      message: { role: "assistant", source: { provider: "deepseek-account", model: "deepseek-flash" }, content: [] },
      stream: [],
    },
  },
  { type: "tool/call", time: 9300, data: { turn: 1, step: 2, callId: "c2", name: "ask_user_question", arguments: "{}" } },
  { type: "tool/result", time: 12300, data: { turn: 1, step: 2, toolCallId: "c2", message: { role: "tool", source: { kind: "tool", callId: "c2" } }, content: [] } },
  { type: "turn/end", time: 12300, data: { turn: 1 } },
];

// Session B: one call whose result was appended after the app was closed for
// 20 minutes. It must be KEPT and flagged as a long span, never silently
// dropped: the 20 minutes are real elapsed time and the report must say so.
const sessionB = [
  { type: "session", version: 4, id: "session-b", time: 0 },
  { type: "turn/start", time: 1000, data: { turn: 1 } },
  { type: "step/start", time: 1000, data: { turn: 1, step: 1 } },
  answer(2000, []),
  { type: "tool/call", time: 2100, data: { turn: 1, step: 1, callId: "slow", name: "pwsh", arguments: "{}" } },
  { type: "tool/result", time: 2100 + 20 * 60_000, data: { turn: 1, step: 1, message: { role: "tool", source: { kind: "tool", callId: "slow" } }, content: [] } },
  { type: "turn/end", time: 2100 + 20 * 60_000, data: { turn: 1 } },
];

const fileA = write("session-a", sessionA);
const fileB = write("session-b", sessionB);

// Session C: a wait that overlaps a real tool. Covered 3000 ms, of which only
// the 1000 ms with no other work is wait-only; the overlap stays active, because
// the work really happened while the agent waited.
const sessionC = [
  { type: "session", version: 4, id: "session-c", time: 0 },
  { type: "turn/start", time: 1000, data: { turn: 1 } },
  { type: "step/start", time: 1000, data: { turn: 1, step: 1 } },
  { type: "tool/call", time: 1000, data: { turn: 1, step: 1, callId: "w", name: "wait_agent", arguments: "{}" } },
  { type: "tool/call", time: 2000, data: { turn: 1, step: 1, callId: "t", name: "grep", arguments: "{}" } },
  { type: "tool/result", time: 3000, data: { turn: 1, step: 1, message: { role: "tool", source: { kind: "tool", callId: "w" } }, content: [] } },
  { type: "tool/result", time: 4000, data: { turn: 1, step: 1, message: { role: "tool", source: { kind: "tool", callId: "t" } }, content: [] } },
  { type: "turn/end", time: 4000, data: { turn: 1 } },
];
const fileC = write("session-c", sessionC);assert.equal(readEvents(fileA).length, sessionA.length, "every event parses");

const a = aggregate([analyseSession(readEvents(fileA))]);
const b = analyseSession(readEvents(fileB));
const c = aggregate([analyseSession(readEvents(fileC))]);

const checks = [
  ["A steps", a.steps, 2],
  ["A turns", a.turns, 1],
  ["A model time", a.modelMs, 7000],
  ["A median step", a.modelStepMs.median, 3500],
  ["A p90 step", a.modelStepMs.p90, 4700],
  ["A ttft samples", a.ttftMs.n, 1],
  ["A ttft median", a.ttftMs.median, 1000],
  ["A reasoning blocks", a.reasoningMs, 2000],
  ["A tool-arg blocks", a.toolArgsMs, 500],
  ["A wait", a.waitsMs, 3000],
  ["A gross (turn span)", a.grossMs, 11300],
  ["A covered (union, parallel once)", a.coveredMs, 11000],
  ["A wait only", a.waitOnlyMs, 3000],
  ["A active work", a.activeMs, 8000],
  ["A unattributed", a.unattributedMs, 300],
  ["A disjoint buckets sum to covered", a.buckets.modelOnlyMs + a.buckets.toolOnlyMs + a.buckets.waitOnlyMs + a.buckets.mixedMs, a.coveredMs],
  ["A tool time (sum, parallel twice)", a.toolMs, 5000],
  ["A parallel duplication (sum - net)", a.modelMs + a.toolMs - a.netMs, 1000],
  ["A out tokens", a.tokens.output, 50],
  ["A cache hit", a.tokens.cacheHitRatio, 0.9],
  ["A reasoning/covered", a.ratios["reasoning/covered"].value, +(2000 / 11000).toFixed(3)],
  ["A ratio names its denominator", a.ratios["reasoning/covered"].denominatorMs, 11000],
  ["A model key", a.models["deepseek-account/deepseek-flash"], 2],
  ["B no silent drop", b.excluded.toolPairs, 0],
  ["B long span kept", b.longSpans.length, 1],
  ["B long span kind", b.longSpans[0]?.kind, "tool"],
  ["B long span is the real call", b.longSpans[0]?.ms, 20 * 60_000],
  ["B long span is over the threshold", b.longSpans[0]?.ms > MAX_SPAN_MS, true],
  ["B tool time counts the real span", b.toolMsBy.get("pwsh"), 20 * 60_000],
  ["C covered", c.coveredMs, 3000],
  ["C wait only (not the overlap)", c.waitOnlyMs, 1000],
  ["C active keeps the overlapping work", c.activeMs, 2000],
  ["C mixed bucket counts the overlap", c.buckets.mixedMs, 1000],
  ["union of overlaps", unionMs([[0, 10], [5, 15], [100, 110]]), 25],
];

let failed = 0;
const runChecks = (list) => {
  for (const [label, actual, expected] of list) {
    try {
      assert.equal(actual, expected);
      console.log(`ok   ${label} = ${actual}`);
    } catch {
      failed++;
      console.log(`FAIL ${label}: got ${actual}, expected ${expected}`);
    }
  }
};
runChecks(checks);

// Compatibility: the old exclude policy is still switchable for historic
// comparisons, and only then do the counters and excludedSpans move.
setExcludeOverSpan(true);
const bLegacy = analyseSession(readEvents(fileB));
setExcludeOverSpan(false);
runChecks([
  ["legacy: suspended pair excluded", bLegacy.excluded.toolPairs, 1],
  ["legacy: no tool time", bLegacy.toolMsBy.get("pwsh") ?? 0, 0],
  ["legacy: span recorded", bLegacy.excludedSpans[0]?.kind, "tool:pwsh"],
  ["legacy: span length", bLegacy.excludedSpans[0]?.ms, 20 * 60_000],
]);

// The report must carry numbers only: no stream blocks, message text, tool
// arguments or tool-result content. Tool names are part of the report by design.
// `stream` is checked as a JSON key (`"stream":`), not as a substring: the
// contract text legitimately says "streamed characters" in a note.
const json = JSON.stringify([a, b]);
for (const leak of ["block-start", "block-end", "arguments", "content", '"stream":']) {
  try {
    assert.equal(json.includes(leak), false);
    console.log(`ok   payload has no "${leak}"`);
  } catch {
    failed++;
    console.log(`FAIL payload leaks "${leak}"`);
  }
}

fs.rmSync(tmp, { recursive: true, force: true });
if (failed > 0) {
  console.log(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nall selftest checks passed");
