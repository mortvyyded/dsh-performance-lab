// Synthetic-event tests for the measurement layer: interval union, coverage,
// Studio traffic, surface extraction and the aggregate envelope. Every event is
// built here; no real session log is read.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import {
  analyseSession,
  aggregate,
  collect,
  coverage,
  unionMs,
  MAX_SPAN_MS,
  setMaxSpanMs,
  excludeOverSpan,
  setExcludeOverSpan,
} from "../src/measure.mjs";
import { studioOf } from "../src/lib/studio.mjs";
import { surfaceOf, groupOf } from "../src/lib/surface.mjs";
import { contextOf } from "../src/lib/context.mjs";

const step = (turn, n, start, end, usage) => [
  { type: "step/start", time: start, data: { turn, step: n } },
  {
    type: "assistant/message",
    time: end,
    data: { turn, step: n, usage: usage ?? { inputTokens: 10, cacheReadTokens: 30, outputTokens: 5 }, stream: [] },
  },
];

const call = (name, id, time, args = "{}", stepNo = 1) => ({ type: "tool/call", time, data: { name, callId: id, step: stepNo, arguments: args } });
const result = (id, time, text = "ok") => ({ type: "tool/result", time, data: { message: { toolCallId: id, content: [{ type: "text", text }] } } });

test("unionMs counts parallel intervals once", () => {
  assert.equal(unionMs([[0, 100], [50, 150]]), 150);
  assert.equal(unionMs([[0, 100], [200, 300]]), 200);
  assert.equal(unionMs([]), 0);
});

test("coverage separates wait-only time from active work", () => {
  const spans = [
    [0, 1000, "model"],
    [1000, 2000, "tool"],
    [2000, 3000, "wait"],
  ];
  const c = coverage(spans);
  assert.equal(c.covered, 3000);
  assert.equal(c.waitOnly, 1000);
  assert.equal(c.pure.model, 1000);
  assert.equal(c.pure.tool, 1000);
  assert.equal(c.mixed, 0);
});

test("coverage does not double count a parallel tool call that overlaps model time", () => {
  const c = coverage([
    [0, 2000, "model"],
    [500, 1500, "tool"],
  ]);
  assert.equal(c.covered, 2000);
  assert.equal(c.byKind.model, 2000);
  assert.equal(c.byKind.tool, 1000);
  assert.equal(c.pure.model, 1000);
  assert.equal(c.mixed, 1000);
});

test("analyseSession measures model time, usage and turn spans", () => {
  const events = [
    { type: "turn/start", time: 0 },
    ...step(1, 1, 100, 2100),
    call("read", "c1", 2100),
    result("c1", 2600),
    { type: "turn/end", time: 3000 },
  ];
  const s = analyseSession(events);
  assert.equal(s.turns, 1);
  assert.equal(s.steps, 1);
  assert.equal(aggregate([s]).grossMs, 3000);
  const agg = aggregate([s]);
  assert.equal(agg.modelMs, 2000);
  assert.equal(agg.toolMs, 500);
  assert.equal(agg.tokens.input, 10);
  assert.equal(agg.tokens.cacheRead, 30);
});

test("analyseSession classifies a long span, keeps it in the totals and lists it", () => {
  const long = MAX_SPAN_MS + 60_000;
  const events = [{ type: "turn/start", time: 0 }, ...step(1, 1, 0, long), { type: "turn/end", time: long + 60_000 }];
  const s = analyseSession(events);
  assert.equal(s.longSpans.length, 1, "the span is reported, not dropped");
  assert.equal(s.longSpans[0].ms, long);
  const agg = aggregate([s]);
  assert.equal(agg.modelMs, long, "silent exclusion is gone: the time stays in the total");
  assert.equal(agg.excluded.steps, 0);
  assert.equal(agg.longSpans.length, 1);
});

test("setExcludeOverSpan reproduces the old exclusion on request, never silently", () => {
  const previous = excludeOverSpan;
  setExcludeOverSpan(true);
  try {
    const events = [{ type: "turn/start", time: 0 }, ...step(1, 1, 0, MAX_SPAN_MS + 60_000), { type: "turn/end", time: MAX_SPAN_MS + 120_000 }];
    const agg = aggregate([analyseSession(events)]);
    assert.equal(agg.excluded.steps, 1);
    assert.equal(agg.modelMs, 0);
    assert.equal(agg.excludedSpans[0].kind, "step");
    assert.equal(agg.excludedSpans[0].ms, MAX_SPAN_MS + 60_000);
  } finally {
    setExcludeOverSpan(previous);
  }
});

test("setMaxSpanMs raises the window for a long but real job", () => {
  setMaxSpanMs(30 * 60_000);
  const events = [{ type: "turn/start", time: 0 }, ...step(1, 1, 0, 900_000), { type: "turn/end", time: 900_000 }];
  const agg = aggregate([analyseSession(events)]);
  assert.equal(agg.excluded.steps, 0);
  assert.equal(agg.modelMs, 900_000);
  setMaxSpanMs(MAX_SPAN_MS);
});

test("studioOf reports sum, union and end-to-end separately", () => {
  const events = [
    call("studio_exec", "s1", 1000, "{\"code\":\"return 1\"}"),
    call("studio_exec", "s2", 1500, "{\"code\":\"return 2\"}"),
    result("s1", 3000),
    result("s2", 2500),
  ];
  const s = studioOf(events);
  assert.equal(s.calls, 2);
  assert.equal(s.toolSumMs, 2000 + 1000);
  assert.equal(s.toolUnionMs, 2000);
  assert.equal(s.e2eMs, 2000);
  assert.equal(s.byName.studio_exec, 2);
});

test("studioOf caps thinking gaps and reports the rest as idle", () => {
  const events = [call("studio_exec", "a", 0), result("a", 1000), call("studio_exec", "b", 4000), result("b", 5000), call("studio_exec", "c", 300_000), result("c", 301_000)];
  const s = studioOf(events);
  assert.equal(s.thinkingBetweenCallsMs, 3000);
  assert.equal(s.thinkingGaps, 1);
  assert.equal(s.idleBetweenCallsMs, 295_000);
  assert.equal(s.idleGaps, 1);
  assert.equal(s.e2eMs, 301_000);
});

test("studioOf counts an unfinished call instead of timing it", () => {
  const events = [call("studio_exec", "a", 0), result("a", 1000), call("studio_play", "b", 2000), { type: "session/end", time: 5000 }];
  const s = studioOf(events);
  assert.equal(s.calls, 2);
  assert.equal(s.openCalls, 1);
  assert.equal(s.toolSumMs, 1000);
  assert.ok(s.excluded.some((e) => e.reason === "unfinished call"));
});

test("groupOf classifies by subsystem and never guesses exact tools", () => {
  assert.equal(groupOf("studio_exec"), "studio");
  assert.equal(groupOf("roblox_call"), "studio");
  assert.equal(groupOf("mcp__wincu__load_tools"), "wincu");
  assert.equal(groupOf("mcp__roblox-devforum__get_thread"), "devforum");
  assert.equal(groupOf("pwsh"), "shell");
  assert.equal(groupOf("ask_user_question"), "other");
});

test("surfaceOf measures the header, catalogs and dynamic additions", () => {
  const tools = [
    { name: "studio_exec", description: "x", parameters: {} },
    { name: "read", description: "y", parameters: {} },
    { name: "mcp__roblox-devforum__load_tools", description: "z", parameters: {} },
  ];
  const events = [
    { type: "request/header", time: 0, data: { header: { tools } } },
    {
      type: "system/message",
      time: 1,
      data: { message: { content: [{ type: "text", text: "### On-demand tools from MCP server roblox-devforum\n- a\n- b\n" }] } },
    },
    { type: "tool/call", time: 2, data: { name: "studio_exec" } },
    { type: "developer/message", time: 3, data: { content: [{ type: "tool-addition", name: "mcp__roblox-devforum__get_thread" }] } },
  ];
  const s = surfaceOf(events);
  assert.equal(s.tools, 3);
  assert.equal(s.chars, JSON.stringify(tools).length);
  assert.deepEqual(s.loaders, ["mcp__roblox-devforum__load_tools"]);
  assert.deepEqual(s.catalogs, [{ server: "roblox-devforum", chars: 60, listed: 2 }]);
  assert.equal(s.additions.count, 1);
  assert.deepEqual(s.additions.names, ["mcp__roblox-devforum__get_thread"]);
  assert.equal(s.neverCalled.length, 2);
});

test("contextOf reports the starting context as uncached plus cached of the first request", () => {
  const events = [
    { type: "turn/start", time: 0 },
    ...step(1, 1, 100, 200, { inputTokens: 5486, cacheReadTokens: 32896, outputTokens: 70 }),
    ...step(1, 2, 300, 400, { inputTokens: 100, cacheReadTokens: 40000, outputTokens: 10 }),
  ];
  const c = contextOf(events);
  assert.equal(c.startingContextTokens, 38_382);
  assert.equal(c.firstRequest.uncachedInputTokens, 5486);
  assert.equal(c.firstRequest.cachedInputTokens, 32_896);
  assert.equal(c.unavailable.length, 2);
});

// --- P2: characters of streamed blocks --------------------------------
import { ptcOf } from "../src/lib/ptc.mjs";
import { metaOf, linkChildren } from "../src/lib/meta.mjs";
import { blockTiming } from "../src/measure.mjs";

const streamed = (blocks) => blocks.flat();

test("blockTiming counts streamed characters once, never deltas plus the final block", () => {
  const message = {
    time: 100,
    data: {
      usage: { inputTokens: 1, cacheReadTokens: 1, outputTokens: 4 },
      stream: streamed([
        { type: "chunk", time: 0, chunk: { type: "block-start", index: 0, blockType: "reasoning" } },
        { type: "chunk", time0: 10, index: 0, dt: [5, 5], texts: ["hello", " world"] },
        { type: "chunk", time: 40, chunk: { type: "block-end", index: 0 } },
        { type: "chunk", time: 41, chunk: { type: "block-start", index: 1, blockType: "text" } },
        { type: "chunk", time0: 50, index: 1, dt: [10], texts: ["answer"] },
        { type: "chunk", time: 60, chunk: { type: "block-end", index: 1 } },
      ]),
      message: {
        content: [
          { type: "reasoning", text: "hello world" },
          { type: "text", text: "answer" },
        ],
      },
    },
  };
  const bt = blockTiming(message);
  assert.equal(bt.chars.reasoning, 11, "deltas are summed, the final block is not added on top");
  assert.equal(bt.chars.text, 6);
  assert.equal(bt.charsFromContent, 0);
});

test("blockTiming falls back to the final block only when the stream carried no deltas", () => {
  const message = {
    time: 100,
    data: {
      stream: [
        { type: "chunk", time: 0, chunk: { type: "block-start", index: 0, blockType: "text" } },
        { type: "chunk", time: 10, chunk: { type: "block-end", index: 0 } },
      ],
      message: { content: [{ type: "text", text: "from content" }] },
    },
  };
  const bt = blockTiming(message);
  assert.equal(bt.chars.text, 12);
  assert.equal(bt.charsFromContent, 1);
});

test("aggregate reports characters as characters and never as tokens", () => {
  const events = [
    { type: "turn/start", time: 0 },
    ...step(1, 1, 100, 200, { inputTokens: 10, cacheReadTokens: 30, outputTokens: 10 }),
    {
      type: "assistant/message",
      time: 400,
      data: { turn: 1, step: 1, usage: { outputTokens: 10 }, message: { content: [{ type: "text", text: "0123456789" }] }, stream: [] },
    },
    { type: "turn/end", time: 500 },
  ];
  const agg = aggregate([analyseSession(events)]);
  assert.equal(agg.chars.answerChars, 10, "one text block of ten characters");
  assert.match(agg.chars.note, /characters, never converted to reasoning tokens/);
});

// --- P3: gap decomposition ------------------------------------------
const studioCall = (name, id, from, to) => [
  { type: "tool/call", time: from, data: { name, callId: id, step: 1, arguments: "{}" } },
  { type: "tool/result", time: to, data: { message: { toolCallId: id, content: [{ type: "text", text: "ok" }] } } },
];

test("gap buckets are disjoint and sum to the uncapped gap total", () => {
  const events = [
    ...studioCall("studio_shot", "a", 0, 1_000),
    // A model step and a reasoning block inside a five-minute gap.
    { type: "step/start", time: 1_000, data: { turn: 1, step: 2 } },
    {
      type: "assistant/message",
      time: 200_000,
      data: {
        turn: 1,
        step: 2,
        usage: { outputTokens: 1 },
        stream: [
          { type: "chunk", time: 2_000, chunk: { type: "block-start", index: 0, blockType: "reasoning" } },
          { type: "chunk", time: 150_000, chunk: { type: "block-end", index: 0 } },
        ],
      },
    },
    ...studioCall("studio_shot", "b", 301_000, 302_000),
  ];
  const s = studioOf(events);
  assert.equal(s.gapBetweenCallsMs, 300_000, "the cap never shortens the reported gap");
  assert.equal(s.reasoningMsBetweenCalls, 148_000);
  assert.ok(s.modelMsBetweenCalls > 0, "model time outside reasoning is attributed to the model");
  assert.ok(s.unattributedMsBetweenCalls > 0, "time no event covers is named unattributed, not thinking");
  const sum =
    s.reasoningMsBetweenCalls + s.modelMsBetweenCalls + s.otherToolMsBetweenCalls + s.waitMsBetweenCalls + s.unattributedMsBetweenCalls;
  assert.equal(sum, s.gapBetweenCallsMs, "buckets are disjoint and cover the gap exactly");
  assert.equal(s.idleBetweenCallsMs, 300_000, "the deprecated heuristic still caps at 120 s");
});

// --- P1: PTC tree ----------------------------------------------------
test("ptcOf rebuilds the dispatch tree, keeps containers out of leaves and counts parallel siblings", () => {
  const dispatchStart = (root, parent, sub, name, time) => ({
    type: "tool/ptc-dispatch-start",
    time,
    data: { rootCallId: root, parentCallId: parent, subCallId: sub, name, arguments: {} },
  });
  const dispatchEnd = (root, parent, sub, name, time, isError = false) => ({
    type: "tool/ptc-dispatch",
    time,
    data: { rootCallId: root, parentCallId: parent, subCallId: sub, name, isError, content: [{ type: "text", text: "ok" }] },
  });
  const events = [
    ...studioCall("run_code", "root", 0, 100_000),
    dispatchStart("root", "root", "root:ptc:1", "a", 1_000),
    dispatchStart("root", "root", "root:ptc:2", "b", 3_000),
    dispatchStart("root", "root:ptc:1", "root:ptc:3", "c", 2_000),
    dispatchEnd("root", "root:ptc:1", "root:ptc:3", "c", 2_500),
    dispatchEnd("root", "root", "root:ptc:1", "a", 5_000),
    dispatchEnd("root", "root", "root:ptc:2", "b", 7_000, true),
  ];
  const p = ptcOf(events);
  assert.equal(p.executor, "ptc");
  assert.equal(p.runCodeCalls, 1);
  assert.equal(p.nestedToolCalls, 3);
  assert.equal(p.leafToolCalls, 2, "the container and the parent node are not leaf operations");
  assert.equal(p.maxDepth, 1);
  assert.equal(p.parallelPairs, 1, "a and b overlap under the same parent");
  assert.equal(p.errors, 1);
  assert.equal(p.containerMs, 100_000);
  assert.ok(p.leafUnionMs <= p.containerMs, "leaf time is inside the container, never added to it");
  assert.equal(p.leafToolSumMs, 4_500, "b runs 4000 ms, c runs 500 ms");
});

test("ptcOf never derives the executor from a preset name", () => {
  const p = ptcOf([...studioCall("studio_shot", "a", 0, 100)]);
  assert.equal(p.executor, "native", "no dispatch events means native, whatever the preset is called");
});

// --- P4: metadata and compactions -----------------------------------
test("metaOf separates automatic and manual compactions and keeps their usage apart", () => {
  const events = [
    { type: "request/header", data: { header: { config: { provider: "p", model: "m", reasoningEffort: "high" } } } },
    { type: "session", data: { agentPreset: "example-preset", delegationDepth: 0 } },
    { type: "compaction/start", time: 0, data: { compactionId: "c1" } },
    { type: "compaction/summary", time: 9_000, data: { compactionId: "c1", usage: { inputTokens: 100, cacheReadTokens: 20, outputTokens: 5 }, shadowedTokenCount: 900 } },
    { type: "compaction/start", time: 10_000, data: { compactionId: "c2", sourceCommandId: "cmd-1" } },
    { type: "compaction/summary", time: 10_500, data: { compactionId: "c2", usage: { inputTokens: 10, outputTokens: 1 }, shadowedTokenCount: 100 } },
    { type: "compaction/prune", data: { shadowedTokenCount: 50 } },
  ];
  const meta = metaOf({ agentPreset: "example-preset" }, events, { executor: "ptc", parentSessionId: "parent-dir" });
  assert.equal(meta.compaction.count, 2);
  assert.equal(meta.compaction.automatic, 1);
  assert.equal(meta.compaction.manual, 1);
  assert.equal(meta.compaction.durationMs, 9_500);
  assert.equal(meta.compaction.usage.inputTokens, 110);
  assert.equal(meta.compaction.shadowedTokens, 1_050);
  assert.equal(meta.compaction.usageCountedSeparately, true);
  assert.equal(meta.parentSessionId, "parent-dir");
  assert.equal(meta.fields.parentSessionId.source, "derived", "a link is derived, never observed");
  assert.equal(meta.executor, "ptc");
  // role/workspace/cwd are read from the flat session header in 0.3.0-rc.1; this
  // synthetic log has none of them, so they are honestly listed as unavailable.
  assert.deepEqual(
    meta.unavailable,
    ["role", "workspace", "cwd", "subagentMode", "subagentLabel", "subagentSpawn"],
    "only the fields this log cannot show stay unavailable",
  );
});

test("linkChildren uses the parent catalog and keeps an unknown parent unavailable", () => {
  const links = linkChildren([
    { name: "parent-dir", events: [{ type: "subagent/catalog", data: { childId: "child-1" } }] },
    { name: "child-1", events: [] },
  ]);
  assert.equal(links.get("child-1"), "parent-dir");
  const meta = metaOf({}, [{ type: "session", data: {} }], { executor: undefined });
  assert.equal(meta.parentSessionId, null);
  assert.ok(meta.unavailable.includes("parentSessionId"));
});

test("a pair that never closes is reported as unfinished, not silently dropped", () => {
  const events = [
    { type: "session", time: 0 },
    { type: "turn/start", time: 1000, data: { turn: 1 } },
    ...step(1, 1, 1000, 2000),
    call("pwsh", "a", 2000, "{}", 1),
    { type: "turn/start", time: 3000, data: { turn: 2 } },
  ];
  const a = analyseSession(events);
  assert.equal(a.unfinished.tools, 1, "the open tool call is an unfinished pair");
  const openTool = a.unfinished.open.filter((o) => o.kind === "tool");
  assert.equal(openTool.length, 1);
  assert.equal(openTool[0].name, "pwsh");
  assert.ok(openTool[0].openMs > 0);
  assert.equal(a.unfinished.turns, 2, "a turn without turn/end is unfinished");
  assert.equal(a.status, "unfinished");
});

test("an unpaired result or settlement is counted instead of being ignored", () => {
  const events = [
    { type: "session", time: 0 },
    { type: "turn/start", time: 1000, data: { turn: 1 } },
    result("ghost", 1500),
    { type: "job/settled", time: 1600, data: { jobId: "j9" } },
    ...step(1, 1, 1000, 2000),
    { type: "turn/end", time: 2000, data: { turn: 1 } },
  ];
  const a = analyseSession(events);
  assert.equal(a.unpaired.results, 1, "a result with no open call is unpaired");
  assert.equal(a.unpaired.settlements, 1, "a settlement with no registration is unpaired");
});

test("a span with an impossible clock is listed as invalid, never counted or dropped silently", () => {
  const events = [
    { type: "session", time: 0 },
    { type: "turn/start", time: 1000, data: { turn: 1 } },
    ...step(1, 1, 1000, 2000),
    call("read", "r", 5000),
    result("r", 3000),
    { type: "turn/end", time: 5000, data: { turn: 1 } },
  ];
  const a = analyseSession(events);
  assert.equal(a.excluded.invalid, 1);
  assert.equal(a.invalidSpans.length, 1);
  assert.equal(a.invalidSpans[0].kind, "tool");
  assert.equal(a.toolMsBy.get("read") ?? 0, 0, "a negative span adds no tool time");
});

test("instruction blocks are counted with their characters, not just their number", () => {
  const events = [
    { type: "request/header", data: { header: { config: { provider: "p", model: "m" } } } },
    {
      type: "user/message",
      data: {
        message: {
          role: "user",
          content: [{ type: "text", text: "<system-reminder>Instructions from: AGENTS.md\nrule one</system-reminder>" }],
        },
      },
    },
  ];
  const c = contextOf(events);
  assert.equal(c.instructions.agentsMdBlocks, 1);
  assert.ok(c.instructions.agentsMdChars > 0, "AGENTS.md characters are reported");
});

test("collect reads one session per directory even when plain and zstd copies both exist", () => {
  // Two files in one session directory are two copies of one log, not two
  // sessions: reading each file as its own session doubled that session's time.
  const events = [
    { type: "session", time: 1, delegationDepth: 0, agentPreset: "standard" },
    { type: "turn/start", time: 2, data: { turn: 1 } },
    ...step(1, 1, 2, 1002),
    { type: "turn/end", time: 1002, data: { turn: 1 } },
  ];
  const text = events.map((e) => JSON.stringify(e)).join("\n") + "\n";
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-meter-collect-"));
  const dir = path.join(root, "session-abc");
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, "session.v4.jsonl"), text, "utf8");
  fs.writeFileSync(path.join(dir, "session.v4.jsonl.zstd"), zlib.zstdCompressSync(Buffer.from(text, "utf8")));
  const sessions = collect({ dir: root });
  assert.equal(sessions.length, 1, "one directory is one session");
  assert.equal(sessions[0].steps, 1, "the copy adds no second step");
});
