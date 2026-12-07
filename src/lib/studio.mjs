/**
 * Roblox Studio round trips of one session: which studio_* / roblox_* calls happened, how
 * long each took, how long the whole procedure lasted end to end, and what the
 * model was doing in the time between two calls.
 *
 * Three different numbers, never merged:
 *   toolSumMs   sum of call -> result deltas (parallel calls counted twice)
 *   toolUnionMs union of the same intervals (parallel counted once)
 *   e2eMs       first call start -> last result, one interval, NOT addable to gross
 *
 * Time between calls (P3). Every positive gap between consecutive Studio calls is
 * one bucket of `gapBetweenCallsMs`, and the buckets are disjoint:
 *   reasoningMsBetweenCalls    gap time inside a streamed reasoning block
 *   modelMsBetweenCalls        gap time inside a model step but outside reasoning
 *   otherToolMsBetweenCalls    gap time where another (non-Studio) tool was running
 *   waitMsBetweenCalls         gap time where the session was waiting on the human
 *   unattributedMsBetweenCalls gap time no event covers — NOT "thinking" and NOT
 *                              "idle": the log simply says nothing about it
 * They are measured as actual interval intersections, so a gap that is partly a
 * model step and partly a tool run is split instead of being attributed whole.
 *
 * `thinkingBetweenCallsMs` is kept only for backward compatibility
 * (DEPRECATED): it is the sum of gaps under a cap, which conflates model time,
 * tool time and pauses. The cap is a heuristic (default 120 s) and never changes
 * the underlying gap lengths.
 */
import { blockTiming, maxSpanMs, unionMs } from "../measure.mjs";

const STUDIO = /^(studio_|roblox_)/;
const WAIT = new Set(["ask_user_question", "wait_agent"]);
export const DEFAULT_GAP_CAP_MS = 120_000;

let gapCapMs = DEFAULT_GAP_CAP_MS;
export function setGapCapMs(ms) {
  if (ms === null) {
    gapCapMs = DEFAULT_GAP_CAP_MS;
    return;
  }
  if (!Number.isFinite(ms) || ms <= 0) throw new Error("gap cap must be a positive number of ms");
  gapCapMs = ms;
}

const resultText = (data) =>
  (data?.message?.content ?? []).map((c) => (typeof c?.text === "string" ? c.text : "")).join("");

/** Merge overlapping [start, end] pairs. */
function merge(intervals) {
  const sorted = intervals.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  const out = [];
  for (const [a, b] of sorted) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** Total length of merged intervals. */
const mergedMs = (intervals) => intervals.reduce((n, [a, b]) => n + (b - a), 0);

/** Intersection of two merged interval lists. */
function intersect(left, right) {
  const out = [];
  let i = 0;
  let j = 0;
  while (i < left.length && j < right.length) {
    const [a1, b1] = left[i];
    const [a2, b2] = right[j];
    const from = Math.max(a1, a2);
    const to = Math.min(b1, b2);
    if (to > from) out.push([from, to]);
    if (b1 <= b2) i++;
    else j++;
  }
  return out;
}

/** left minus the parts covered by cut (both merged). */
function subtract(left, cut) {
  if (cut.length === 0) return left;
  const out = [];
  for (const [a, b] of left) {
    let cursor = a;
    for (const [c, d] of cut) {
      if (d <= cursor) continue;
      if (c >= b) break;
      if (c > cursor) out.push([cursor, Math.min(c, b)]);
      cursor = Math.max(cursor, d);
      if (cursor >= b) break;
    }
    if (cursor < b) out.push([cursor, b]);
  }
  return out;
}

/** Timing of every model step inside the session, split by what streamed. */
function stepIntervals(events) {
  const start = new Map();
  const model = [];
  const reasoning = [];
  const text = [];
  const toolArgs = [];
  for (const event of events) {
    if (event.type === "step/start") {
      start.set(`${event.data?.turn}:${event.data?.step}`, event.time);
    } else if (event.type === "assistant/message") {
      const key = `${event.data?.turn}:${event.data?.step}`;
      const from = start.get(key);
      if (typeof from === "number" && typeof event.time === "number" && event.time > from) model.push([from, event.time]);
      const bt = blockTiming(event);
      for (const [a, b] of bt.intervals.reasoning) reasoning.push([a, b]);
      for (const [a, b] of bt.intervals.text) text.push([a, b]);
      for (const [a, b] of bt.intervals.toolArgs) toolArgs.push([a, b]);
    }
  }
  return {
    model: merge(model),
    reasoning: merge(reasoning),
    text: merge(text),
    toolArgs: merge(toolArgs),
  };
}

/** Intervals of non-Studio tool calls and of human waits. */
function otherIntervals(events) {
  const at = new Map();
  const name = new Map();
  const other = [];
  const wait = [];
  for (const event of events) {
    const data = event.data ?? {};
    if (event.type === "tool/call") {
      at.set(data.callId, event.time);
      name.set(data.callId, String(data.name ?? ""));
      continue;
    }
    if (event.type !== "tool/result") continue;
    const id = data.toolCallId ?? data.message?.toolCallId ?? data.message?.source?.callId;
    const from = at.get(id);
    if (typeof from !== "number" || typeof event.time !== "number" || event.time <= from) continue;
    const tool = name.get(id) ?? "";
    if (STUDIO.test(tool)) continue;
    (WAIT.has(tool) ? wait : other).push([from, event.time]);
  }
  return { other: merge(other), wait: merge(wait) };
}

export function studioOf(events) {
  const calls = [];
  const pending = new Map();
  let lastAt = null;
  let open = 0;

  for (const event of events) {
    if (typeof event.time === "number") lastAt = event.time;
    const data = event.data ?? {};
    if (event.type === "tool/call" && STUDIO.test(String(data.name ?? ""))) {
      const record = {
        name: String(data.name),
        callId: data.callId,
        step: data.step ?? null,
        start: event.time,
        end: null,
        argsChars: String(data.arguments ?? "").length,
        resultChars: null,
        args: String(data.arguments ?? ""),
        excludedReason: null,
      };
      calls.push(record);
      if (record.callId) pending.set(record.callId, record);
    } else if (event.type === "tool/result") {
      const id = data.message?.toolCallId ?? data.toolCallId;
      const record = pending.get(id);
      if (record && typeof event.time === "number") {
        record.end = event.time;
        record.resultChars = resultText(data).length;
        pending.delete(id);
      }
    }
  }

  const excluded = [];
  for (const call of calls) {
    const end = call.end ?? lastAt ?? call.start;
    const ms = end - call.start;
    if (call.end === null) {
      open++;
      call.excludedReason = "unfinished (no tool/result before the log ended)";
      excluded.push({ kind: "studio:" + call.name, ms, reason: "unfinished call" });
    } else if (ms < 0 || ms > maxSpanMs) {
      call.excludedReason = ms < 0 ? "negative span" : `longer than --max-span (${maxSpanMs} ms)`;
      excluded.push({ kind: "studio:" + call.name, ms, reason: call.excludedReason });
    }
  }

  const timed = calls.filter((c) => !c.excludedReason);
  const intervals = timed.map((c) => [c.start, c.end]);

  // Gaps: walk in start order and measure from the running end so an overlapping
  // call is never counted as a gap.
  const ordered = [...timed].sort((a, b) => a.start - b.start);
  const gaps = [];
  let cursor = null;
  for (const call of ordered) {
    if (cursor !== null && call.start > cursor) gaps.push([cursor, call.start]);
    cursor = cursor === null ? call.end : Math.max(cursor, call.end);
  }

  // What filled those gaps, as interval intersections (P3).
  const steps = stepIntervals(events);
  const kinds = otherIntervals(events);
  let reasoningMs = 0;
  let modelMs = 0;
  let otherMs = 0;
  let waitMs = 0;
  let unattributedMs = 0;
  for (const [from, to] of gaps) {
    const gap = [[from, to]];
    const inGap = (list) => intersect(gap, list);
    let claimed = inGap(steps.reasoning);
    reasoningMs += mergedMs(claimed);
    // Model time below reasoning: the step span minus what reasoning already took.
    const modelPart = subtract(inGap(steps.model), claimed);
    modelMs += mergedMs(modelPart);
    claimed = merge([...claimed, ...modelPart]);
    const otherPart = subtract(inGap(kinds.other), claimed);
    otherMs += mergedMs(otherPart);
    claimed = merge([...claimed, ...otherPart]);
    const waitPart = subtract(inGap(kinds.wait), claimed);
    waitMs += mergedMs(waitPart);
    claimed = merge([...claimed, ...waitPart]);
    unattributedMs += subtract(gap, claimed).reduce((n, [a, b]) => n + (b - a), 0);
  }
  const gapMs = gaps.reduce((n, [a, b]) => n + (b - a), 0);

  // DEPRECATED heuristic kept for older reports: gaps under the cap, all lumped
  // together as "thinking"; longer gaps reported as "idle".
  let thinkMs = 0;
  let thinkGaps = 0;
  let idleMs = 0;
  let idleGaps = 0;
  for (const [a, b] of gaps) {
    const length = b - a;
    if (length > gapCapMs) {
      idleMs += length;
      idleGaps++;
    } else {
      thinkMs += length;
      thinkGaps++;
    }
  }

  // A call whose span sits entirely inside another call's span is nested (a PTC
  // job or a wrapper); it stays in the sum, but is named so nobody adds it twice.
  let nested = 0;
  for (const inner of timed) {
    if (timed.some((outer) => outer !== inner && outer.start <= inner.start && outer.end >= inner.end && (outer.end - outer.start) > (inner.end - inner.start))) nested++;
  }

  const byName = new Map();
  for (const call of calls) byName.set(call.name, (byName.get(call.name) ?? 0) + 1);
  const repeats = new Map();
  for (const call of calls) {
    const key = `${call.name}|${call.args}`;
    repeats.set(key, (repeats.get(key) ?? 0) + 1);
  }

  const stepsWithCalls = new Set(ordered.filter((c) => c.step !== null).map((c) => c.step)).size;
  const decomposed = reasoningMs + modelMs + otherMs + waitMs + unattributedMs;

  return {
    calls: calls.length,
    timedCalls: timed.length,
    openCalls: open,
    byName: Object.fromEntries([...byName.entries()].sort((a, b) => b[1] - a[1])),
    stepsWithStudioCalls: ordered.some((c) => c.step !== null) ? stepsWithCalls : null,
    toolSumMs: intervals.reduce((n, [a, b]) => n + (b - a), 0),
    toolUnionMs: unionMs(intervals),
    e2eMs: timed.length ? Math.max(...timed.map((c) => c.end)) - Math.min(...timed.map((c) => c.start)) : null,
    gapBetweenCallsMs: gapMs,
    gapCount: gaps.length,
    reasoningMsBetweenCalls: reasoningMs,
    modelMsBetweenCalls: modelMs,
    otherToolMsBetweenCalls: otherMs,
    waitMsBetweenCalls: waitMs,
    unattributedMsBetweenCalls: unattributedMs,
    gapsReconcile: Math.abs(decomposed - gapMs) <= 1,
    thinkingBetweenCallsMs: thinkMs,
    thinkingGaps: thinkGaps,
    idleBetweenCallsMs: idleMs,
    idleGaps,
    gapCapMs,
    capIsHeuristic: true,
    thinkingBetweenCallsDeprecated: true,
    nestedCalls: nested,
    argsChars: calls.reduce((n, c) => n + c.argsChars, 0),
    resultChars: calls.reduce((n, c) => n + (c.resultChars ?? 0), 0),
    repeatedCallKinds: [...repeats.values()].filter((n) => n > 1).length,
    excluded,
    detail: ordered.map((c) => ({
      step: c.step,
      name: c.name,
      ms: Math.round(c.end - c.start),
      argsChars: c.argsChars,
      resultChars: c.resultChars ?? 0,
    })),
  };
}
