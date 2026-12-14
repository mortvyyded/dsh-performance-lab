/**
 * Deterministic synthetic session-log generator.
 *
 * Writes `fixtures/<scenario>/session.v4.jsonl` (and `.zstd` where the scenario
 * needs it) plus `fixtures/manifest.json`, which carries the hand-derived
 * expectations the regression test asserts against.
 *
 * Rules this generator follows:
 *   - no real session is read: every id, name, path and timestamp is invented;
 *   - time is relative to a fixed base (2026-01-01T00:00:00Z), so output is
 *     byte-identical on every run and on every machine;
 *   - tool names are neutral (`read`, `write`, `pwsh`, `example_tool`, `studio_*`
 *     used only as a *shape* example, never against a real editor);
 *   - expectations are written here, computed by hand from the intervals below,
 *     never by running the meter.
 *
 * Usage: node scripts/generate-fixtures.mjs [--check]
 *   --check  fail if the files on disk differ from what would be generated
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURES = path.join(ROOT, "fixtures");
const BASE = Date.UTC(2026, 0, 1); // 2026-01-01T00:00:00Z, fixed on purpose
const SCHEMA = "session.v4.jsonl";

/** @param {number} ms @returns {number} epoch milliseconds */
const at = (ms) => BASE + ms;

const ev = (type, ms, data) => (data === undefined ? { type, time: at(ms) } : { type, time: at(ms), data });

function tool(name, descriptionLength = 40) {
  return {
    name,
    description: "x".repeat(descriptionLength),
    inputSchema: { type: "object", properties: { value: { type: "string" } }, required: ["value"] },
  };
}

function header(ms, { tools, provider = "example-provider", model = "example-model", effort = "high", depth = 0 }) {
  return ev("request/header", ms, { header: { config: { provider, model, reasoningEffort: effort }, tools, delegationDepth: depth } });
}

/**
 * One assistant message.
 * blocks: [{ kind: "reasoning"|"text"|"tool-call", from, to, chars }] — absolute ms.
 * The event time is the end of the stream, so the model step is step/start -> time.
 */
function assistant(ms, { turn, step, blocks, usage, provider = "example-provider", model = "example-model", withContent = true }) {
  const stream = [];
  const content = [];
  for (const [index, block] of blocks.entries()) {
    stream.push({ time: at(block.from), type: "chunk", chunk: { type: "block-start", index, blockType: block.kind } });
    stream.push({ time: at(block.to), type: "chunk", chunk: { type: "block-end", index } });
    if (withContent) {
      const text = "y".repeat(block.chars ?? 10);
      if (block.kind === "tool-call") content.push({ type: "tool-call", name: "tool", arguments: { value: text } });
      else content.push({ type: block.kind, text });
    }
  }
  return ev("assistant/message", ms, {
    turn,
    step,
    usage,
    message: { content, source: { provider, model } },
    stream,
  });
}

/**
 * A streamed message whose blocks carry `dt` deltas instead of a final content
 * block: the shape DSH writes for a live stream. A block's kind is declared by a
 * `block-start` chunk, as in the real log.
 */
function streamedDeltas(ms, { turn, step, usage, blocks }) {
  const stream = [];
  for (const block of blocks) {
    stream.push({ time: at(block.from), type: "chunk", chunk: { type: "block-start", index: block.index, blockType: block.kind } });
    stream.push({
      time0: at(block.from),
      dt: block.dt,
      index: block.index,
      ...(block.texts ? { texts: block.texts } : {}),
    });
  }
  return ev("assistant/message", ms, { turn, step, usage, message: { content: [] }, stream });
}

const call = (ms, callId, name) => ev("tool/call", ms, { callId, name });
const result = (ms, callId, content = "ok") => ev("tool/result", ms, { toolCallId: callId, content: [{ type: "text", text: content }] });
/** An event with an explicit top-level `seq`, the identity copies of a log share. */
const evSeq = (type, ms, seq, data) => ({ type, time: at(ms), seq, data });

const TINY_TOOLS = [tool("read", 20), tool("write", 20), tool("pwsh", 20)];

// ---------------------------------------------------------------- scenarios

/** 1. An ordinary session: two steps, two tool calls, one usage per step. */
function basic() {
  return {
    events: [
      ev("session", 0, { agentPreset: "example-preset", delegationDepth: 0 }),
      header(1, { tools: TINY_TOOLS }),
      ev("system/message", 2, { message: { content: [{ type: "text", text: "### On-demand tools from MCP server example\n- first_tool: does a thing\n- second_tool: does another thing" }] } }),
      ev("user/message", 3, { message: { content: [{ type: "text", text: "Instructions from: AGENTS.md\nSome workspace instructions." }] } }),
      ev("turn/start", 0),
      ev("step/start", 1000, { turn: 1, step: 1 }),
      assistant(2700, {
        turn: 1,
        step: 1,
        blocks: [
          { kind: "reasoning", from: 1050, to: 2050, chars: 120 },
          { kind: "text", from: 2050, to: 2150, chars: 40 },
          { kind: "tool-call", from: 2150, to: 2650, chars: 12 },
        ],
        usage: { inputTokens: 1000, cacheReadTokens: 9000, outputTokens: 50, totalTokens: 10050 },
      }),
      call(2800, "c1", "read"),
      result(3400, "c1"),
      ev("step/start", 3500, { turn: 1, step: 2 }),
      assistant(4700, {
        turn: 1,
        step: 2,
        blocks: [
          { kind: "reasoning", from: 3550, to: 4350, chars: 80 },
          { kind: "text", from: 4350, to: 4450, chars: 30 },
        ],
        usage: { inputTokens: 200, cacheReadTokens: 9800, outputTokens: 30, totalTokens: 10030 },
      }),
      call(4900, "c2", "pwsh"),
      result(5900, "c2"),
      ev("turn/end", 6000),
    ],
    expect: {
      // turn/start 0 -> turn/end 6000
      grossMs: 6000,
      // model 1000-2700, tool 2800-3400, model 3500-4700, tool 4900-5900;
      // the 100 ms seam between 2700 and 2800 is not covered
      coveredMs: 4500,
      activeMs: 4500,
      waitOnlyMs: 0,
      unattributedMs: 1500,
      modelMsSum: 2900,
      toolSumMs: 1600,
      outputTokens: 80,
      startingContextTokens: 10000,
      surfaceTools: 3,
      ttftMedian: 50,
      catalogs: 1,
      agentsMdBlocks: 1,
      reasoningChars: 200,
      answerChars: 70,
    },
  };
}

/** 2. Parallel and nested calls: two tool spans overlap and a job covers both. */
function parallel() {
  return {
    events: [
      ev("session", 0, { delegationDepth: 0 }),
      header(0, { tools: TINY_TOOLS }),
      ev("turn/start", 0),
      ev("step/start", 0, { turn: 1, step: 1 }),
      assistant(500, { turn: 1, step: 1, blocks: [{ kind: "reasoning", from: 100, to: 400, chars: 20 }], usage: { inputTokens: 10, cacheReadTokens: 90, outputTokens: 5 } }),
      call(600, "p1", "read"),
      call(900, "p2", "write"),
      ev("job/registered", 700, { jobId: "j1", kind: "shell" }),
      result(1300, "p2"),
      result(1600, "p1"),
      ev("job/settled", 1700, { jobId: "j1" }),
      ev("turn/end", 1800),
    ],
    expect: {
      grossMs: 1800,
      // 0-500 model, then 600-1600 (the two tool calls overlap)
      coveredMs: 1500,
      // 1000 + 400 from the tool pairs; the job row is visibility only and is
      // never added again, because the same call is already timed by tool/call
      toolSumMs: 1400,
      jobRowMs: 1000,
      // spanSum 500 + 1400 minus covered 1500
      duplicationMs: 400,
      duplicates: 0,
    },
  };
}

/** 3. A PTC container with three inner calls, one of them a child of another. */
function ptc() {
  const dispatchStart = (ms, { rootCallId = "rc1", parentCallId, subCallId, name }) =>
    ev("tool/ptc-dispatch-start", ms, { rootCallId, parentCallId, subCallId, name, arguments: { value: "a" } });
  const dispatch = (ms, { rootCallId = "rc1", parentCallId, subCallId, name }) =>
    ev("tool/ptc-dispatch", ms, { rootCallId, parentCallId, subCallId, name, isError: false, content: [{ type: "text", text: "done" }] });
  return {
    events: [
      ev("session", 0, { delegationDepth: 0 }),
      header(0, { tools: [...TINY_TOOLS, tool("run_code", 30)] }),
      ev("turn/start", 0),
      ev("step/start", 0, { turn: 1, step: 1 }),
      assistant(300, { turn: 1, step: 1, blocks: [{ kind: "reasoning", from: 50, to: 250, chars: 10 }], usage: { inputTokens: 5, cacheReadTokens: 95, outputTokens: 5 } }),
      call(300, "rc1", "run_code"),
      dispatchStart(400, { parentCallId: "rc1", subCallId: "d1", name: "read" }),
      dispatchStart(400, { parentCallId: "rc1", subCallId: "d2", name: "write" }),
      dispatchStart(500, { parentCallId: "d1", subCallId: "d3", name: "pwsh" }),
      dispatch(800, { parentCallId: "d1", subCallId: "d3", name: "pwsh" }),
      dispatch(900, { parentCallId: "rc1", subCallId: "d1", name: "read" }),
      dispatch(1400, { parentCallId: "rc1", subCallId: "d2", name: "write" }),
      result(2300, "rc1"),
      ev("turn/end", 2400),
    ],
    expect: {
      executor: "ptc",
      ptcRunCodeCalls: 1,
      ptcNestedCalls: 3,
      // d1 has a child, so only d2 (1000 ms) and d3 (300 ms) are leaves
      ptcLeafCalls: 2,
      ptcLeafSumMs: 1300,
      // d1 and d2 start together, so their union is the wider span, not the sum
      ptcLeafUnionMs: 1000,
      ptcMaxDepth: 1,
      ptcContainerMs: 2000,
      grossMs: 2400,
      // 0-300 model then 300-2300 container
      coveredMs: 2300,
    },
  };
}

/** 4. CUA-style desktop calls that are not a PTC container. */
function cua() {
  return {
    events: [
      ev("session", 0, { delegationDepth: 0 }),
      header(0, { tools: [tool("desktop_shot", 20), tool("desktop_click", 20), tool("desktop_wait_for", 20)] }),
      ev("turn/start", 0),
      ev("step/start", 0, { turn: 1, step: 1 }),
      assistant(200, { turn: 1, step: 1, blocks: [{ kind: "reasoning", from: 20, to: 180, chars: 10 }], usage: { inputTokens: 1, cacheReadTokens: 9, outputTokens: 2 } }),
      call(200, "u1", "desktop_shot"),
      result(450, "u1"),
      call(500, "u2", "desktop_click"),
      result(550, "u2"),
      ev("turn/end", 600),
    ],
    expect: {
      // No tool/ptc-* events at all: the calls were made directly.
      executor: "native",
      toolSumMs: 300,
      grossMs: 600,
      // model 0-200, tools 200-450 and 500-550: the 50 ms seam is not covered
      coveredMs: 500,
    },
  };
}

/** 5. Studio-shaped calls with model steps between them: gap decomposition. */
function studioGaps() {
  return {
    events: [
      ev("session", 0, { delegationDepth: 0 }),
      header(0, { tools: [tool("studio_exec", 20), tool("studio_tree", 20)] }),
      ev("turn/start", 0),
      ev("step/start", 0, { turn: 1, step: 1 }),
      assistant(1000, { turn: 1, step: 1, blocks: [{ kind: "reasoning", from: 100, to: 900, chars: 30 }], usage: { inputTokens: 1, cacheReadTokens: 9, outputTokens: 2 } }),
      call(1200, "s1", "studio_exec"),
      result(1600, "s1"),
      ev("step/start", 5000, { turn: 1, step: 2 }),
      assistant(6000, { turn: 1, step: 2, blocks: [{ kind: "reasoning", from: 5100, to: 5900, chars: 30 }], usage: { inputTokens: 1, cacheReadTokens: 9, outputTokens: 2 } }),
      call(6200, "s2", "studio_exec"),
      result(7000, "s2"),
      ev("step/start", 8000, { turn: 1, step: 3 }),
      assistant(9000, { turn: 1, step: 3, blocks: [{ kind: "reasoning", from: 8100, to: 8900, chars: 30 }], usage: { inputTokens: 1, cacheReadTokens: 9, outputTokens: 2 } }),
      call(9200, "s3", "studio_tree"),
      result(10000, "s3"),
      ev("turn/end", 20000),
    ],
    expect: {
      // first Studio call start 1200 -> last Studio result 10000
      studioE2eMs: 8800,
      studioCalls: 3,
      studioToolSumMs: 2000,
      // gaps 1600-6200 = 4600 and 7000-9200 = 2200
      gapBetweenCallsMs: 6800,
      gapCount: 2,
      // the reasoning blocks of the two steps inside those gaps, 800 + 800
      reasoningMsBetweenCalls: 1600,
      // the rest of those model steps: 200 + 200
      modelMsBetweenCalls: 400,
      // 6800 - 1600 - 400 - 0 - 0
      unattributedMsBetweenCalls: 4800,
      // model 0-1000, 5000-6000, 8000-9000; tools 1200-1600, 6200-7000, 9200-10000
      coveredMs: 5000,
      grossMs: 20000,
    },
  };
}

/** 6. Compactions: one automatic, one started by a command, plus a prune. */
function compaction() {
  return {
    events: [
      ev("session", 0, { delegationDepth: 0 }),
      header(0, { tools: TINY_TOOLS }),
      ev("compaction/start", 0, { compactionId: "c1" }),
      ev("compaction/summary", 9000, { compactionId: "c1", usage: { inputTokens: 100, cacheReadTokens: 20, outputTokens: 5 }, shadowedTokenCount: 900 }),
      ev("compaction/start", 10000, { compactionId: "c2", sourceCommandId: "cmd-1" }),
      ev("compaction/summary", 10500, { compactionId: "c2", usage: { inputTokens: 10, outputTokens: 1 }, shadowedTokenCount: 100 }),
      ev("compaction/prune", 11000, { shadowedTokenCount: 50 }),
      ev("turn/start", 12000),
      ev("step/start", 12000, { turn: 1, step: 1 }),
      assistant(13000, { turn: 1, step: 1, blocks: [{ kind: "text", from: 12100, to: 12900, chars: 20 }], usage: { inputTokens: 30, cacheReadTokens: 70, outputTokens: 3 } }),
      ev("turn/end", 13500),
    ],
    expect: {
      compactionCount: 2,
      compactionAutomatic: 1,
      compactionManual: 1,
      compactionUsageInput: 110,
      compactionShadowedTokens: 1050,
      // 0 -> 9000 and 10000 -> 10500
      compactionDurationMs: 9500,
      grossMs: 1500,
      coveredMs: 1000,
    },
  };
}

/** 7. A parent session and the delegated child it links to. */
function parent() {
  return {
    events: [
      ev("session", 0, { delegationDepth: 0, agentPreset: "example-preset" }),
      header(0, { tools: TINY_TOOLS, depth: 0 }),
      ev("subagent/catalog", 100, { childId: "07-child-01", label: "example" }),
      ev("turn/start", 0),
      ev("step/start", 0, { turn: 1, step: 1 }),
      assistant(1000, { turn: 1, step: 1, blocks: [{ kind: "reasoning", from: 100, to: 900, chars: 10 }], usage: { inputTokens: 4, cacheReadTokens: 96, outputTokens: 4 } }),
      ev("turn/end", 1200),
    ],
    expect: {
      childIds: ["07-child-01"],
      role: "parent",
      grossMs: 1200,
      coveredMs: 1000,
    },
  };
}

function child() {
  return {
    events: [
      ev("session", 0, { delegationDepth: 1 }),
      ev("subagent/descriptor", 0, { mode: "subagent", label: "example", provider: "native", agentProvider: "example-provider", agentModel: "example-model", agentReasoningEffort: "high" }),
      header(0, { tools: TINY_TOOLS, depth: 1 }),
      ev("turn/start", 0),
      ev("step/start", 0, { turn: 1, step: 1 }),
      assistant(800, { turn: 1, step: 1, blocks: [{ kind: "text", from: 100, to: 700, chars: 10 }], usage: { inputTokens: 2, cacheReadTokens: 8, outputTokens: 3 } }),
      ev("turn/end", 900),
    ],
    expect: { role: "delegated", depth: 1, subagentLabel: "example", grossMs: 900, coveredMs: 800 },
  };
}

/** 8. Repeats and damage: a duplicated event and one unparseable line. */
function dirt() {
  const dup = call(500, "d1", "read");
  return {
    events: [
      ev("session", 0, { delegationDepth: 0 }),
      header(0, { tools: TINY_TOOLS }),
      ev("turn/start", 0),
      ev("step/start", 0, { turn: 1, step: 1 }),
      assistant(500, { turn: 1, step: 1, blocks: [{ kind: "text", from: 100, to: 400, chars: 5 }], usage: { inputTokens: 1, cacheReadTokens: 9, outputTokens: 1 } }),
      dup,
      dup,
      result(900, "d1"),
      ev("turn/end", 1000),
    ],
    rawTail: ["{ this line is not JSON"], // appended verbatim, never parsed
    expect: { duplicates: 1, badLines: 1, grossMs: 1000, coveredMs: 900, toolSumMs: 400 },
  };
}

/** 9. Missing data: no header, no usage, no turn/end. */
function missing() {
  return {
    events: [
      ev("session", 0, { delegationDepth: 0 }),
      ev("turn/start", 0),
      ev("step/start", 0, { turn: 1, step: 1 }),
      assistant(700, { turn: 1, step: 1, blocks: [{ kind: "text", from: 100, to: 600, chars: 10 }] }),
      call(800, "m1", "read"),
      ev("job/registered", 900, { jobId: "never-settles", kind: "shell" }),
    ],
    expect: {
      modelKey: "unavailable",
      startingContextTokens: null,
      surfaceTools: 0,
      // The open turn ends at the last event time: the job is registered at 900
      // and never settles, so no tool time can be attributed to it.
      grossMs: 900,
      coveredMs: 700,
      toolSumMs: 0,
    },
  };
}

/** 10. A span longer than the default max-span: classified, listed and still counted (M1). */
function longSpan() {
  return {
    events: [
      ev("session", 0, { delegationDepth: 0 }),
      header(0, { tools: TINY_TOOLS }),
      ev("turn/start", 0),
      ev("step/start", 0, { turn: 1, step: 1 }),
      assistant(1000, { turn: 1, step: 1, blocks: [{ kind: "text", from: 100, to: 900, chars: 10 }], usage: { inputTokens: 1, cacheReadTokens: 9, outputTokens: 1 } }),
      call(1000, "long", "pwsh"),
      result(701000, "long"),
      call(701000, "short", "read"),
      result(701500, "short"),
      ev("turn/end", 702000),
    ],
    expect: {
      // The 700 s pwsh call is a long span, not a silent exclusion: it stays in
      // the totals and is named in longSpans for the reader to judge.
      excludedToolPairs: 0,
      longSpanCount: 1,
      longSpanKind: "tool",
      longSpanMs: 700000,
      toolSumMs: 700500,
      grossMs: 702000,
      // model 0-1000, pwsh 1000-701000 and read 701000-701500 tile the turn
      coveredMs: 701500,
    },
  };
}

/** 11. The same session stored with Zstandard instead of plain JSONL. */
function compressed() {
  return {
    zstd: true,
    events: [
      ev("session", 0, { delegationDepth: 0 }),
      header(0, { tools: TINY_TOOLS }),
      ev("turn/start", 0),
      ev("step/start", 0, { turn: 1, step: 1 }),
      assistant(400, { turn: 1, step: 1, blocks: [{ kind: "text", from: 50, to: 350, chars: 8 }], usage: { inputTokens: 3, cacheReadTokens: 27, outputTokens: 2 } }),
      call(500, "z1", "read"),
      result(800, "z1"),
      ev("turn/end", 900),
    ],
    expect: { grossMs: 900, coveredMs: 700, toolSumMs: 300, startingContextTokens: 30 },
  };
}

/** 12. Reasoning characters exist, reasoning tokens do not: they stay unavailable. */
function reasoningChars() {
  return {
    events: [
      ev("session", 0, { delegationDepth: 0 }),
      header(0, { tools: TINY_TOOLS }),
      ev("turn/start", 0),
      ev("step/start", 0, { turn: 1, step: 1 }),
      streamedDeltas(2000, {
        turn: 1,
        step: 1,
        usage: { inputTokens: 500, cacheReadTokens: 1500, outputTokens: 40 },
        blocks: [
          // 4 deltas of 100 ms each, 30 characters each: 400 ms, 120 characters
          { index: 0, kind: "reasoning", from: 1000, dt: [100, 100, 100, 100], texts: ["a".repeat(30), "b".repeat(30), "c".repeat(30), "d".repeat(30)] },
          { index: 1, kind: "text", from: 1600, dt: [200], texts: ["e".repeat(10)] },
        ],
      }),
      ev("turn/end", 2100),
    ],
    expect: {
      reasoningChars: 120,
      answerChars: 10,
      // usage carries no reasoning token field at all
      reasoningTokensUnavailable: true,
      grossMs: 2100,
      coveredMs: 2000,
      modelMsSum: 2000,
      startingContextTokens: 2000,
    },
  };
}

// ---------------------------------------------------------------- writing

/** 13. More long spans than the detailed list can hold: the count stays exact. */
function manyLongSpans() {
  const events = [ev("session", 0, { delegationDepth: 0 }), header(0, { tools: TINY_TOOLS }), ev("turn/start", 0)];
  for (let i = 0; i < 45; i++) {
    const start = 10000 + i * 6020000;
    events.push(call(start, `l${i}`, "pwsh"), result(start + 6010000, `l${i}`));
  }
  events.push(ev("turn/end", 270900000));
  return {
    events,
    expect: { grossMs: 270900000, longSpansTotal: 45, longSpansListed: 40, longSpansTruncated: true, longSpanCount: 45, steps: 0 },
  };
}

/** 14. More invalid spans than the list holds: jobs whose startedAt is later than their settlement. */
function manyInvalidSpans() {
  const events = [ev("session", 0, { delegationDepth: 0 }), header(0, { tools: TINY_TOOLS }), ev("turn/start", 0)];
  for (let i = 0; i < 45; i++) {
    events.push(ev("job/registered", 1000 + i * 100, { jobId: `j${i}`, kind: "workflow", startedAt: at(900000 + i) }));
    events.push(ev("job/settled", 2000 + i * 100, { jobId: `j${i}`, kind: "workflow" }));
  }
  events.push(ev("turn/end", 100000));
  return {
    events,
    expect: { grossMs: 100000, invalidSpansTotal: 45, invalidSpansListed: 40, invalidSpansTruncated: true },
  };
}

/** 15. More unfinished pairs than the list holds. */
function manyUnfinished() {
  const events = [ev("session", 0, { delegationDepth: 0 }), header(0, { tools: TINY_TOOLS }), ev("turn/start", 0)];
  for (let i = 0; i < 45; i++) events.push(call(100 + i * 10, `u${i}`, "pwsh"));
  events.push(ev("turn/end", 5000));
  return {
    events,
    expect: { grossMs: 5000, unfinishedTools: 45, unfinishedOpenTotal: 45, unfinishedOpenListed: 40 },
  };
}

/** 16. Stream / finalize / model work split (MET-R01). */
function streamSplit() {
  return {
    events: [
      ev("session", 0, { delegationDepth: 0 }),
      header(0, { tools: TINY_TOOLS }),
      ev("turn/start", 0),
      ev("step/start", 1000, { turn: 1, step: 1 }),
      streamedDeltas(1900, {
        turn: 1,
        step: 1,
        usage: { inputTokens: 10, cacheReadTokens: 20, outputTokens: 40 },
        blocks: [
          { index: 0, kind: "reasoning", from: 1000, dt: [100, 100, 100, 100], texts: ["r1", "r2", "r3", "r4"] },
          { index: 1, kind: "text", from: 1600, dt: [200], texts: ["answer"] },
        ],
      }),
      ev("turn/end", 2000),
    ],
    expect: {
      grossMs: 2000,
      coveredMs: 900,
      modelMsSum: 900,
      ttftMedian: 0,
      streamMsMedian: 800,
      finalizeMsMedian: 100,
      modelWorkMsMedian: 600,
      decodeTokensPerSec: 50,
      startingContextTokens: 30,
    },
  };
}

/** 17. A tool call that starts inside a turn and ends outside it (MET-R02). */
function overhang() {
  return {
    events: [
      ev("session", 0, { delegationDepth: 0 }),
      header(0, { tools: TINY_TOOLS }),
      ev("turn/start", 0),
      ev("step/start", 0, { turn: 1, step: 1 }),
      assistant(100, { turn: 1, step: 1, blocks: [], usage: { inputTokens: 1, outputTokens: 1 } }),
      call(100, "c1", "pwsh"),
      ev("turn/end", 1000),
      result(4000, "c1"),
    ],
    expect: { grossMs: 1000, coveredMs: 4000, insideTurnMs: 1000, turnOnlyMs: 0, overhangMs: 3000, overhangToolMs: 3000, toolSumMs: 3900 },
  };
}

/** 18. Resume after session/end-seed must not extend the previous turn (MET-R03). */
function seedResume() {
  return {
    events: [
      ev("session", 0, { delegationDepth: 0 }),
      header(0, { tools: TINY_TOOLS }),
      ev("turn/start", 0),
      ev("step/start", 100, { turn: 1, step: 1 }),
      ev("session/end-seed", 500),
      ev("model/selection", 600, { provider: "example-provider", model: "example-model" }),
      ev("turn/start", 700),
      ev("step/start", 700, { turn: 2, step: 1 }),
      assistant(900, { turn: 2, step: 1, blocks: [], usage: { inputTokens: 1, outputTokens: 1 } }),
      ev("turn/end", 1000),
    ],
    // The first turn never ends: seed closes it at the boundary, but the
    // closure is artificial and must stay visible (MET-R03, round 2).
    expect: { grossMs: 800, steps: 2, unfinishedTurns: 1, unfinishedSteps: 1, syntheticSeedTurns: 1 },
  };
}

/** 19. A message naming a different step than the one open (MET-R04). */
function stepMismatch() {
  return {
    events: [
      ev("session", 0, { delegationDepth: 0 }),
      header(0, { tools: TINY_TOOLS }),
      ev("turn/start", 0),
      ev("step/start", 100, { turn: 1, step: 1 }),
      // The mismatched message carries a reasoning block: its wall time is not
      // confirmed by a step, so it goes to `unconfirmed`, not to `reasoningMs`
      // (MET-R04, round 2).
      assistant(300, {
        turn: 1,
        step: 2,
        blocks: [{ from: 150, to: 300, kind: "reasoning", chars: 10 }],
        usage: { inputTokens: 1, outputTokens: 1 },
      }),
      ev("step/start", 400, { turn: 1, step: 2 }),
      assistant(500, { turn: 1, step: 2, blocks: [], usage: { inputTokens: 1, outputTokens: 1 } }),
      ev("turn/end", 600),
    ],
    expect: {
      grossMs: 600,
      steps: 2,
      modelMsSum: 100,
      unpairedMessages: 1,
      pairViolations: 1,
      unfinishedSteps: 1,
      reasoningMs: 0,
      unconfirmedBlockMs: 150,
    },
  };
}

/** 20. Two real events share type, time and payload but differ in seq (MET-R05). */
function seqIdentity() {
  return {
    events: [
      ev("session", 0, { delegationDepth: 0 }),
      header(0, { tools: TINY_TOOLS }),
      ev("turn/start", 0),
      evSeq("step/start", 10, 1, { turn: 1, step: 1 }),
      evSeq("step/start", 10, 2, { turn: 1, step: 1 }),
      assistant(500, { turn: 1, step: 1, blocks: [], usage: { inputTokens: 1, outputTokens: 1 } }),
      ev("turn/end", 600),
    ],
    expect: {
      grossMs: 600,
      steps: 2,
      modelMsSum: 490,
      duplicates: 0,
      // Without seq in the dedupe key these two step/start events collapse into
      // one and `steps` would read 1.
      longSpansTotal: 0,
    },
  };
}

function lines(events, rawTail = []) {
  return [...events.map((e) => JSON.stringify(e)), ...rawTail].join("\n") + "\n";
}

const SCENARIOS = [
  { dir: "01-basic", purpose: "ordinary session, two steps, two tool calls", covers: [1], make: basic },
  { dir: "02-parallel", purpose: "parallel tool calls and a background job", covers: [2], make: parallel },
  { dir: "03-ptc", purpose: "PTC container with three leaves, one nested", covers: [3], make: ptc },
  { dir: "04-cua", purpose: "desktop calls outside a PTC container", covers: [4], make: cua },
  { dir: "05-studio-gaps", purpose: "Studio calls with model steps between them", covers: [5], make: studioGaps },
  { dir: "06-compaction", purpose: "automatic and manual compaction with their own usage", covers: [6], make: compaction },
  { dir: "07-parent", purpose: "parent session linking to a delegated child", covers: [7], make: parent },
  { dir: "07-child-01", purpose: "delegated child session", covers: [7], make: child },
  { dir: "08-dirt", purpose: "duplicated event and an unparseable line", covers: [8], make: dirt },
  { dir: "09-missing", purpose: "no header, no usage, no turn end", covers: [9], make: missing },
  { dir: "10-max-span", purpose: "a span longer than max-span is excluded and counted", covers: [10], make: longSpan },
  { dir: "11-zstd", purpose: "the same log stored with Zstandard", covers: [11], make: compressed },
  { dir: "12-reasoning-chars", purpose: "reasoning characters without reasoning tokens", covers: [12], make: reasoningChars },
  { dir: "13-many-long-spans", purpose: "45 long spans: exact count, capped list", covers: [13], make: manyLongSpans },
  { dir: "14-many-invalid", purpose: "45 spans with an impossible clock: exact count, capped list", covers: [14], make: manyInvalidSpans },
  { dir: "15-many-unfinished", purpose: "45 pairs that never close: exact count, capped list", covers: [15], make: manyUnfinished },
  { dir: "16-stream-split", purpose: "stream, finalization and model work split", covers: [16], make: streamSplit },
  { dir: "17-overhang", purpose: "a tool call that outlives its turn: exact time balance", covers: [17], make: overhang },
  { dir: "18-seed-resume", purpose: "resume after end-seed does not extend the old turn", covers: [18], make: seedResume },
  { dir: "19-step-mismatch", purpose: "a message naming a different step is diagnosed, not merged", covers: [19], make: stepMismatch },
  { dir: "20-seq-identity", purpose: "same type/time/payload but different seq stays two events", covers: [20], make: seqIdentity },
];

function generate() {
  const files = new Map(); // relative path -> Buffer
  const manifest = { generatedBy: "scripts/generate-fixtures.mjs", format: SCHEMA, baseTime: new Date(BASE).toISOString(), scenarios: [] };
  for (const scenario of SCENARIOS) {
    const made = scenario.make();
    const dir = path.join("fixtures", scenario.dir);
    const text = lines(made.events, made.rawTail ?? []);
    if (made.zstd) {
      files.set(path.join(dir, SCHEMA + ".zstd"), zlib.zstdCompressSync(Buffer.from(text, "utf8")));
    } else {
      files.set(path.join(dir, SCHEMA), Buffer.from(text, "utf8"));
    }
    manifest.scenarios.push({
      dir: scenario.dir,
      purpose: scenario.purpose,
      coversRequirement: scenario.covers,
      file: path.basename(made.zstd ? SCHEMA + ".zstd" : SCHEMA),
      compressed: Boolean(made.zstd),
      expect: made.expect,
    });
  }
  files.set(path.join("fixtures", "manifest.json"), Buffer.from(JSON.stringify(manifest, null, 2) + "\n", "utf8"));
  return files;
}

const generated = generate();
const check = process.argv.includes("--check");

// A zstd frame is not a canonical encoding: Node 22.15 and 24.x link different
// zlib builds and their output differs byte for byte while decoding to the same
// log. The fixture contract is "the same log", so the compressed one is compared
// after decompression, and the plain ones stay byte-identical.
function sameContent(relative, target, buffer) {
  if (!fs.existsSync(target)) return false;
  const actual = fs.readFileSync(target);
  if (!relative.endsWith(".zstd")) return actual.equals(buffer);
  return zlib.zstdDecompressSync(actual).equals(zlib.zstdDecompressSync(buffer));
}

let drift = 0;
for (const [relative, buffer] of generated) {
  const target = path.join(ROOT, relative);
  if (check) {
    const same = sameContent(relative, target, buffer);
    if (!same) {
      drift++;
      console.log(`drift ${relative}`);
    }
    continue;
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, buffer);
}
if (!check) console.log(`wrote ${generated.size} files under fixtures/`);
if (check && drift > 0) {
  console.error(`${drift} file(s) differ from the generator; run node scripts/generate-fixtures.mjs`);
  process.exit(1);
}
if (check) console.log("fixtures are up to date");
