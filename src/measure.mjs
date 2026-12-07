/**
 * dsh-timing — where an agent session actually spends its wall clock.
 *
 * Reads DSH session logs (`session.vN.jsonl[.zstd]`) and reports numbers only:
 * model step latency (TTFT, reasoning time, answer time, tool-argument time),
 * tool execution time by name, waits on the human, tokens and prefix-cache
 * hits. It never copies message text, tool arguments or file paths into its
 * output, so the result is safe to commit.
 *
 * Definitions (fixed once, used everywhere):
 *   model step   assistant/message.time - step/start.time  (dispatch -> end of stream)
 *   TTFT         first streamed block-start - step/start
 *   reasoning    time the model spent emitting reasoning blocks of one step
 *   answer       time on text blocks of a finished assistant message
 *   tool args    time spent streaming a tool-call block's arguments
 *   tool time    tool/call -> tool/result by callId; job/registered -> job/settled
 *                covers background and PTC sub-calls, so both are reported
 *   wait         ask_user_question / wait_agent — reported apart from work
 *
 * Usage:
 *   node src/measure.mjs [--sessions <dir>] [--limit N]
 *        [--since YYYY-MM-DD] [--json <file>] [--compare <file>]
 *
 * Exit code 0 even with no sessions; 2 on a broken/unsupported log format.
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import os from "node:os";
import { pathToFileURL } from "node:url";

export const WAIT_TOOLS = new Set(["ask_user_question", "wait_agent"]);

/**
 * A single step or tool call cannot legitimately run longer than this. Longer
 * spans come from a resumed session whose result was appended after the app was
 * closed or the machine slept, so they measure the gap, not the work. Such pairs
 * are excluded and counted, never silently included.
 */
export const MAX_SPAN_MS = 600_000;

/**
 * The live cap. `--max-span <minutes>` raises or lowers it so a long but real
 * job (a coop run, a big export) can be told apart from a session that slept
 * overnight: the report lists every excluded span either way.
 */
export let maxSpanMs = MAX_SPAN_MS;
export function setMaxSpanMs(ms) {
  if (!Number.isFinite(ms) || ms <= 0) throw new Error("max span must be a positive number of ms");
  maxSpanMs = ms;
}

/** Blocks the model streams inside one assistant message. */
const BLOCK_KINDS = { reasoning: "reasoning", text: "text", "tool-call": "toolArgs" };

export function readEvents(file) {
  const raw = fs.readFileSync(file);
  let text;
  if (file.endsWith(".zstd")) {
    if (typeof zlib.zstdDecompressSync !== "function") {
      throw new Error(
        "this Node cannot decompress .zstd session logs (needs Node >= 22.15): " + process.version,
      );
    }
    text = zlib.zstdDecompressSync(raw).toString("utf8");
  } else {
    text = raw.toString("utf8");
  }
  const out = [];
  for (const line of text.split("\n")) {
    if (!line) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      // A truncated tail line is normal for a live session; skip it.
    }
  }
  return out;
}

/** Sum of a chunk-delta array, in milliseconds. */
function dtSum(dt) {
  if (!Array.isArray(dt)) return 0;
  let total = 0;
  for (const v of dt) total += v;
  return total;
}

/**
 * Block timing of one streamed assistant message.
 * Returns { ttft, reasoning, text, toolArgs } in ms, the last stream time, the
 * character counts per block kind and the exact time intervals of every block.
 *
 * Characters come from the streamed delta entries (`texts` / `args` arrays) and
 * only fall back to a final content block when an index streamed no delta at all,
 * so the same text is never counted twice. These are characters, not tokens: the
 * provider reports no reasoning token count anywhere in the log.
 */
export function blockTiming(message) {
  const stream = message?.data?.stream ?? [];
  const content = message?.data?.message?.content ?? [];
  const kinds = new Map(); // index -> "reasoning" | "text" | "toolArgs"
  const open = new Map(); // index -> { kind, time }
  const blockSpans = new Map(); // index -> [start, end] from block-start/block-end
  const deltaSeen = new Set(); // indices that carried dt deltas
  const charsByIndex = new Map();
  const total = { reasoning: 0, text: 0, toolArgs: 0 };
  const chars = { reasoning: 0, text: 0, toolArgs: 0 };
  const intervals = { reasoning: [], text: [], toolArgs: [] };
  let first = null;
  let last = null;
  let pendingEnd = 0; // fallback end for messages without block-end chunks

  for (const entry of stream) {
    if (entry.type === "chunk" && entry.chunk !== undefined) {
      // Older logs store the chunk as a JSON string, newer ones as an object.
      let chunk = entry.chunk;
      if (typeof chunk === "string") {
        try {
          chunk = JSON.parse(chunk);
        } catch {
          continue;
        }
      }
      if (!chunk || typeof chunk !== "object") continue;
      if (typeof entry.time === "number") {
        if (first === null || entry.time < first) first = entry.time;
        if (last === null || entry.time > last) last = entry.time;
      }
      if (chunk.type === "block-start") {
        const kind = BLOCK_KINDS[chunk.blockType] ?? null;
        if (kind) kinds.set(chunk.index, kind);
        open.set(chunk.index, { kind, time: entry.time });
      } else if (chunk.type === "block-end") {
        const started = open.get(chunk.index);
        if (started && started.kind && typeof started.time === "number") {
          total[started.kind] += Math.max(0, entry.time - started.time);
          blockSpans.set(chunk.index, [started.time, entry.time]);
        }
        open.delete(chunk.index);
      }
      continue;
    }
    if (
      typeof entry.time0 === "number" &&
      (Array.isArray(entry.dt) || Array.isArray(entry.texts) || Array.isArray(entry.args))
    ) {
      const end = entry.time0 + dtSum(entry.dt);
      if (end > pendingEnd) pendingEnd = end;
      if (first === null || entry.time0 < first) first = entry.time0;
      if (last === null || end > last) last = end;
      const kind = kinds.get(entry.index) ?? null;
      if (!kind) continue;
      let added = 0;
      if (Array.isArray(entry.texts)) for (const t of entry.texts) if (typeof t === "string") added += t.length;
      if (Array.isArray(entry.args)) for (const a of entry.args) if (typeof a === "string") added += a.length;
      if (added > 0) charsByIndex.set(entry.index, (charsByIndex.get(entry.index) ?? 0) + added);
      if (Array.isArray(entry.dt)) {
        deltaSeen.add(entry.index);
        let at = entry.time0;
        for (const d of entry.dt) {
          if (typeof d === "number" && d > 0) intervals[kind].push([at, at + d]);
          at += typeof d === "number" ? d : 0;
        }
      }
      continue;
    }
    if (typeof entry.time0 === "number" && Array.isArray(entry.dt)) {
      const end = entry.time0 + dtSum(entry.dt);
      if (end > pendingEnd) pendingEnd = end;
      if (first === null || entry.time0 < first) first = entry.time0;
      if (last === null || end > last) last = end;
    }
  }

  // Messages whose stream was interrupted keep their blocks open: attribute the
  // tail to the kind that never closed instead of dropping the time.
  if (pendingEnd > 0) {
    for (const [index, started] of open) {
      if (started.kind && typeof started.time === "number") {
        total[started.kind] += Math.max(0, pendingEnd - started.time);
        intervals[started.kind].push([started.time, pendingEnd]);
        deltaSeen.add(index);
      }
    }
  }

  // A block that streamed deltas gets its interval from the deltas; one that did
  // not falls back to its block-start/block-end pair.
  for (const [index, span] of blockSpans) {
    const kind = kinds.get(index);
    if (kind && !deltaSeen.has(index)) intervals[kind].push(span);
  }

  // Final content blocks supply a length only where the stream did not.
  let charsFromContent = 0;
  content.forEach((block, index) => {
    const kind = BLOCK_KINDS[block?.type] ?? null;
    if (!kind) return;
    if ((charsByIndex.get(index) ?? 0) > 0) return;
    const length =
      kind === "toolArgs"
        ? JSON.stringify(block.arguments ?? "").length
        : String(block.text ?? "").length;
    if (length > 0) {
      charsByIndex.set(index, length);
      charsFromContent++;
    }
  });
  for (const [index, n] of charsByIndex) {
    const kind = kinds.get(index) ?? BLOCK_KINDS[content[index]?.type] ?? null;
    if (kind) chars[kind] += n;
  }

  return { ttft: first, end: last, ...total, chars, intervals, charsFromContent };
}

/** Per-session figures. Independent of any other session. */
export function analyseSession(events) {
  const session = { steps: 0, turns: 0, modelMs: [], ttftMs: [], reasoningMs: 0, textMs: 0, toolArgsMs: 0, reasoningChars: 0, answerChars: 0, toolArgsChars: 0, charsByStep: [], charsFromContentBlocks: 0, out: 0, input: 0, cache: 0, waitsMs: 0, tools: new Map(), models: new Map(), excluded: { steps: 0, toolPairs: 0 }, excludedSpans: [], workIntervals: [], spans: [], turnSpans: [], firstAt: null, lastAt: null };
  let turnOpen = null;

  const stepStart = new Map();
  const callAt = new Map();
  const callName = new Map();
  const jobAt = new Map();
  const jobName = new Map();
  const toolMs = new Map(); // name -> ms (from tool/call pairs)
  let modelKey = null;

  const add = (map, key, ms) => map.set(key, (map.get(key) ?? 0) + ms);

  for (const e of events) {
    if (typeof e?.time === "number") {
      session.lastAt = e.time;
    }
    switch (e.type) {
      case "request/header": {
        const cfg = e.data?.header?.config;
        if (cfg?.model) modelKey = `${cfg.provider}/${cfg.model}/${cfg.reasoningEffort ?? "default"}`;
        break;
      }
      case "model/selection": {
        const d = e.data ?? {};
        if (d.model) modelKey = `${d.provider}/${d.model}/${d.reasoningEffort ?? "default"}`;
        break;
      }
      case "turn/start":
        session.turns++;
        turnOpen = e.time;
        // The session span is measured from the first turn, not from the session
        // record (whose time is the app start, minutes before the first prompt).
        if (session.firstAt === null) session.firstAt = e.time;
        break;
      case "turn/end":
        if (typeof turnOpen === "number" && e.time >= turnOpen) session.turnSpans.push([turnOpen, e.time]);
        turnOpen = null;
        break;
      case "step/start":
        session.steps++;
        stepStart.set(`${e.data.turn}:${e.data.step}`, e.time);
        break;
      case "assistant/message": {
        const key = `${e.data.turn}:${e.data.step}`;
        const started = stepStart.get(key);
        if (typeof started === "number") {
          const span = e.time - started;
          if (span < 0 || span > maxSpanMs) {
            session.excluded.steps++;
            session.excludedSpans.push({ kind: "step", ms: span });
          } else {
            session.modelMs.push(span);
            session.workIntervals.push([started, e.time]);
            session.spans.push([started, e.time, "model"]);
          }
        }
        const bt = blockTiming(e);
        if (bt.ttft !== null && typeof started === "number") {
          session.ttftMs.push(Math.max(0, bt.ttft - started));
        }
        session.reasoningMs += bt.reasoning;
        session.textMs += bt.text;
        session.toolArgsMs += bt.toolArgs;
        session.reasoningChars += bt.chars.reasoning;
        session.answerChars += bt.chars.text;
        session.toolArgsChars += bt.chars.toolArgs;
        session.charsFromContentBlocks += bt.charsFromContent;
        session.charsByStep.push({
          turn: e.data.turn,
          step: e.data.step,
          reasoningChars: bt.chars.reasoning,
          answerChars: bt.chars.text,
          toolArgsChars: bt.chars.toolArgs,
        });
        const u = e.data.usage ?? {};
        session.out += u.outputTokens ?? 0;
        session.input += u.inputTokens ?? 0;
        session.cache += u.cacheReadTokens ?? 0;
        const src = e.data.message?.source;
        if (src?.model) {
          const k = `${src.provider}/${src.model}`;
          session.models.set(k, (session.models.get(k) ?? 0) + 1);
        }
        break;
      }
      case "tool/call":
        callAt.set(e.data.callId, e.time);
        callName.set(e.data.callId, e.data.name);
        break;
      case "tool/result": {
        // Newer logs carry the id both flat and inside the message; either may be
        // the only one present, so all three shapes are accepted.
        const id = e.data.toolCallId ?? e.data.message?.toolCallId ?? e.data.message?.source?.callId;
        const started = callAt.get(id);
        if (typeof started === "number") {
          const name = callName.get(id) ?? "?";
          const span = e.time - started;
          if (span < 0 || span > maxSpanMs) {
            session.excluded.toolPairs++;
            session.excludedSpans.push({ kind: "tool:" + name, ms: span });
          } else {
            add(toolMs, name, span);
            session.workIntervals.push([started, e.time]);
            const isWait = WAIT_TOOLS.has(name);
            session.spans.push([started, e.time, isWait ? "wait" : "tool"]);
            if (isWait) session.waitsMs += span;
          }
        }
        break;
      }
      case "job/registered":
        jobAt.set(e.data.jobId, e.time);
        jobName.set(e.data.jobId, e.data.kind ?? "job");
        break;
      case "job/settled": {
        const started = jobAt.get(e.data.jobId);
        if (typeof started === "number") {
          const span = e.time - started;
          if (span >= 0 && span <= maxSpanMs) add(toolMs, `job:${jobName.get(e.data.jobId) ?? "job"}`, span);
        }
        break;
      }
      default:
        break;
    }
  }

  // A turn with no turn/end (the app was closed mid-turn) still has a gross span.
  if (typeof turnOpen === "number" && typeof session.lastAt === "number" && session.lastAt > turnOpen) {
    session.turnSpans.push([turnOpen, session.lastAt]);
  }

  session.toolMsBy = toolMs;
  session.modelKey = modelKey;
  return session;
}

/** Length of the union of intervals: overlapping parallel work counts once. */
export function unionMs(intervals) {
  if (intervals.length === 0) return 0;
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  let total = 0;
  let [start, end] = sorted[0];
  for (const [from, to] of sorted.slice(1)) {
    if (from > end) {
      total += end - start;
      start = from;
      end = to;
    } else if (to > end) {
      end = to;
    }
  }
  return total + (end - start);
}

/**
 * Disjoint decomposition of covered time over spans `[start, end, kind]`.
 *
 * covered  = union of every span (parallel calls count once)
 * waitOnly = covered time in which ONLY waiting runs — the only time that is
 *            genuinely lost; waiting that overlaps useful work is left in
 * active
 * active   = covered - waitOnly
 * byKind   = covered time touching each kind (overlapping by construction, so
 *            these are ratios of covered, never shares of it)
 */
export function coverage(spans) {
  const points = [];
  for (const [start, end, kind] of spans) {
    if (!(end > start)) continue;
    points.push([start, 1, kind], [end, -1, kind]);
  }
  // Ends before starts at the same instant, so no zero-length segments appear.
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  const active = new Map();
  const byKind = { model: 0, tool: 0, wait: 0 };
  const result = { covered: 0, waitOnly: 0, pure: { model: 0, tool: 0 }, mixed: 0, byKind };
  let last = null;

  const classify = (from, to) => {
    const length = to - from;
    if (length <= 0) return;
    const kinds = [...active.entries()].filter(([, n]) => n > 0).map(([k]) => k);
    if (kinds.length === 0) return;
    result.covered += length;
    for (const k of kinds) byKind[k] = (byKind[k] ?? 0) + length;
    if (kinds.length === 1 && kinds[0] === "wait") result.waitOnly += length;
    else if (kinds.length === 1) result.pure[kinds[0]] = (result.pure[kinds[0]] ?? 0) + length;
    else result.mixed += length;
  };

  for (const [time, delta, kind] of points) {
    if (last !== null) classify(last, time);
    active.set(kind, (active.get(kind) ?? 0) + delta);
    last = time;
  }
  return result;
}

export function stats(values) {
  const v = values.filter((x) => typeof x === "number" && Number.isFinite(x)).sort((a, b) => a - b);
  if (v.length === 0) return { n: 0, mean: 0, median: 0, p90: 0, sum: 0 };
  // Linear interpolation between ranks: a median of two samples is their mean,
  // not the lower one, which would bias short sessions downward.
  const q = (p) => {
    const at = p * (v.length - 1);
    const lo = Math.floor(at);
    const hi = Math.ceil(at);
    return lo === hi ? v[lo] : v[lo] + (v[hi] - v[lo]) * (at - lo);
  };
  const sum = v.reduce((a, b) => a + b, 0);
  return { n: v.length, mean: sum / v.length, median: q(0.5), p90: q(0.9), sum };
}

const round = (x) => Math.round(x);
const secs = (ms) => (ms / 1000).toFixed(1) + "s";

/** Merge per-session figures into one aggregate. Aggregates only — no text. */
export function aggregate(sessions) {
  const modelAll = [];
  const ttftAll = [];
  const tools = new Map();
  const models = new Map();
  const excluded = { steps: 0, toolPairs: 0 };
  const excludedSpans = [];
  const workIntervals = [];
  const spans = [];
  let steps = 0, turns = 0, reasoning = 0, text = 0, toolArgs = 0, out = 0, input = 0, cache = 0, waits = 0;
  let reasoningChars = 0, answerChars = 0, toolArgsChars = 0, charsFromContent = 0;
  let sumTurnSpans = 0, span = 0;
  for (const s of sessions) {
    steps += s.steps;
    turns += s.turns;
    reasoning += s.reasoningMs;
    text += s.textMs;
    toolArgs += s.toolArgsMs;
    reasoningChars += s.reasoningChars ?? 0;
    answerChars += s.answerChars ?? 0;
    toolArgsChars += s.toolArgsChars ?? 0;
    charsFromContent += s.charsFromContentBlocks ?? 0;
    out += s.out;
    input += s.input;
    cache += s.cache;
    waits += s.waitsMs;
    excluded.steps += s.excluded?.steps ?? 0;
    excluded.toolPairs += s.excluded?.toolPairs ?? 0;
    excludedSpans.push(...(s.excludedSpans ?? []));
    workIntervals.push(...(s.workIntervals ?? []));
    spans.push(...(s.spans ?? []));
    for (const [a, b] of s.turnSpans ?? []) sumTurnSpans += b - a;
    if (typeof s.firstAt === "number" && typeof s.lastAt === "number") span += Math.max(0, s.lastAt - s.firstAt);
    modelAll.push(...s.modelMs);
    ttftAll.push(...s.ttftMs);
    for (const [k, v] of s.toolMsBy) tools.set(k, (tools.get(k) ?? 0) + v);
    for (const [k, v] of s.models) models.set(k, (models.get(k) ?? 0) + v);
  }
  const model = stats(modelAll);
  const ttft = stats(ttftAll);
  const toolRows = [...tools].map(([name, ms]) => ({ name, ms })).sort((a, b) => b.ms - a.ms);
  // Waits are a subset of tool time (ask_user_question is a tool), so work time
  // subtracts them instead of adding them on top. `job:*` entries describe
  // background/PTC execution of calls that are already timed by tool/call, so
  // they are reported for visibility and never added again.
  const toolSum = toolRows.filter((t) => !t.name.startsWith("job:")).reduce((a, b) => a + b.ms, 0);
  // Clocks, each with its denominator written down:
  //   gross        sum of turn spans — how long the human waited
  //   covered      union of model and tool intervals (parallel counts once)
  //   waitOnly     covered time in which ONLY waiting runs; waiting that overlaps
  //                useful work stays inside active
  //   active       covered − waitOnly
  //   unattributed gross − covered (gaps between turns, human thinking, app idle)
  // Coverage is computed PER SESSION and summed. Sessions of one workspace
  // overlap in wall-clock time (a subagent runs inside its parent's span), so a
  // single union over all sessions would collapse them and invent unattributed
  // time: 1549s per-session became 15517s when merged.
  const cov = { covered: 0, waitOnly: 0, pure: { model: 0, tool: 0 }, mixed: 0, byKind: { model: 0, tool: 0, wait: 0 } };
  for (const s of sessions) {
    const one = coverage(s.spans ?? []);
    cov.covered += one.covered;
    cov.waitOnly += one.waitOnly;
    cov.mixed += one.mixed;
    cov.pure.model += one.pure.model;
    cov.pure.tool += one.pure.tool;
    for (const k of Object.keys(cov.byKind)) cov.byKind[k] += one.byKind[k] ?? 0;
  }
  const gross = sumTurnSpans;
  const active = cov.covered - cov.waitOnly;
  const ratios = {
    "model/covered": [model.sum, cov.covered],
    "reasoning/covered": [reasoning, cov.covered],
    "reasoning/model": [reasoning, model.sum],
    "tools/covered": [toolSum, cov.covered],
    "tools-wait/covered": [toolSum - waits, cov.covered],
    "waitOnly/covered": [cov.waitOnly, cov.covered],
    "waitSum/covered": [waits, cov.covered],
    "covered/gross": [cov.covered, gross],
  };
  const pct = {};
  for (const [k, [num, den]] of Object.entries(ratios)) pct[k] = den > 0 ? +(num / den).toFixed(3) : null;
  const denominators = { ...pct, "reasoning/blockTime": reasoning + text + toolArgs > 0 ? +(reasoning / (reasoning + text + toolArgs)).toFixed(3) : null };
  return {
    sessions: sessions.length,
    turns,
    steps,
    stepsPerTurn: turns ? +(steps / turns).toFixed(2) : null,
    grossMs: round(gross),
    coveredMs: round(cov.covered),
    waitOnlyMs: round(cov.waitOnly),
    activeMs: round(active),
    unattributedMs: round(Math.max(0, gross - cov.covered)),
    buckets: {
      modelOnlyMs: round(cov.pure.model),
      toolOnlyMs: round(cov.pure.tool),
      waitOnlyMs: round(cov.waitOnly),
      mixedMs: round(cov.mixed),
      note: "disjoint shares of covered: modelOnly + toolOnly + waitOnly + mixed = covered",
    },
    // Sum of span lengths: each call once, so parallel calls are counted twice
    // here. duplication = spanSum - covered, a ratio of covered.
    spanSumMs: round(model.sum + toolSum),
    duplicationMs: round(Math.max(0, model.sum + toolSum - cov.covered)),
    // Kept for --compare against the pre-union baseline.
    netMs: round(cov.covered),
    sessionSpanMs: round(span),
    waitsMs: round(waits),
    modelMs: round(model.sum),
    modelStepMs: { n: model.n, mean: round(model.mean), median: round(model.median), p90: round(model.p90) },
    ttftMs: { n: ttft.n, mean: round(ttft.mean), median: round(ttft.median), p90: round(ttft.p90) },
    reasoningMs: round(reasoning),
    textMs: round(text),
    toolArgsMs: round(toolArgs),
    // Characters, not tokens: the provider never reports a reasoning token count.
    chars: {
      reasoningChars,
      answerChars,
      toolArgsChars,
      totalChars: reasoningChars + answerChars + toolArgsChars,
      charsFromContent,
      // Characters per output token of the model — a size ratio, not a token
      // count of its own: the provider reports reasoning tokens nowhere.
      charsPerOutputToken: out > 0 ? +(((reasoningChars + answerChars + toolArgsChars) / out).toFixed(2)) : null,
      answerCharsPerOutputToken: out > 0 ? +((answerChars / out).toFixed(3)) : null,
      note: "streamed characters, never converted to reasoning tokens",
    },
    toolMs: round(toolSum),
    ratios: Object.fromEntries(Object.entries(ratios).map(([k, [num, den]]) => [k, { numeratorMs: round(num), denominatorMs: round(den), value: den > 0 ? +(num / den).toFixed(3) : null }])),
    denominators,
    // Kept for --compare against the first baseline, where work was a plain sum.
    workMs: round(model.sum + toolSum - waits),
    excluded,
    excludedSpans: excludedSpans.map((s) => ({ kind: s.kind, ms: round(s.ms) })).slice(0, 40),
    tokens: { input, cacheRead: cache, output: out, cacheHitRatio: input + cache > 0 ? +((cache / (input + cache)).toFixed(3)) : null },
    outTokensPerStep: steps ? round(out / steps) : null,
    decodeTokensPerSec: model.n && ttft.mean ? round(((out / steps) / Math.max(0.001, (model.mean - ttft.mean) / 1000))) : null,
    models: Object.fromEntries(models),
    tools: toolRows.filter((t) => !t.name.startsWith("job:")),
    jobs: toolRows.filter((t) => t.name.startsWith("job:")),
  };
}

export function findSessionFiles(dir) {
  const found = [];
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/^session\.v\d+\.jsonl(\.zstd)?$/.test(entry.name)) {
        found.push({ file: full, mtime: fs.statSync(full).mtimeMs });
      }
    }
  };
  if (!fs.existsSync(dir)) return [];
  walk(dir);
  return found.sort((a, b) => a.mtime - b.mtime);
}

export function defaultSessionsDir() {
  return path.join(os.homedir(), ".dsh", "sessions");
}

export function collect({ dir, limit, since, after } = {}) {
  const sessionsDir = dir ?? defaultSessionsDir();
  let files = findSessionFiles(sessionsDir);
  if (since) {
    const from = Date.parse(since + "T00:00:00Z");
    if (Number.isNaN(from)) throw new Error("bad --since date: " + since);
    files = files.filter((f) => f.mtime >= from);
  }
  // --after takes a full ISO timestamp, which is what an A/B run needs: exactly
  // the sessions written after this run was started, not everything from today.
  if (after) {
    const from = Date.parse(after);
    if (Number.isNaN(from)) throw new Error("bad --after timestamp: " + after);
    files = files.filter((f) => f.mtime >= from);
  }
  if (limit) files = files.slice(-limit);
  const sessions = [];
  for (const f of files) {
    try {
      sessions.push(analyseSession(readEvents(f.file)));
    } catch (error) {
      process.stderr.write(`skip ${path.basename(path.dirname(f.file))}: ${error.message}\n`);
    }
  }
  return sessions;
}

function printHuman(agg) {
  const line = (label, value) => console.log(String(label).padEnd(26) + value);
  const pc = (x) => (x === null || x === undefined ? "n/a" : (100 * x).toFixed(1) + "%");
  line("sessions", agg.sessions);
  line("turns / steps", `${agg.turns} / ${agg.steps}  (${agg.stepsPerTurn} per turn)`);
  line("gross (turn spans)", secs(agg.grossMs));
  line("covered (union)", secs(agg.coveredMs));
  line("  wait only", secs(agg.waitOnlyMs));
  line("  active work", secs(agg.activeMs));
  line("unattributed", secs(agg.unattributedMs) + "  (gross - covered)");
  console.log("covered, disjoint (sums to covered):");
  line("  model only", secs(agg.buckets.modelOnlyMs));
  line("  tool only", secs(agg.buckets.toolOnlyMs));
  line("  wait only", secs(agg.buckets.waitOnlyMs));
  line("  mixed (2+ kinds)", secs(agg.buckets.mixedMs));
  line("model time", secs(agg.modelMs));
  line("  per step (median)", secs(agg.modelStepMs.median));
  line("  per step (p90)", secs(agg.modelStepMs.p90));
  line("  TTFT median / p90", `${secs(agg.ttftMs.median)} / ${secs(agg.ttftMs.p90)}`);
  line("  reasoning blocks", secs(agg.reasoningMs));
  line("  answer blocks", secs(agg.textMs));
  line("  tool-arg blocks", secs(agg.toolArgsMs));
  line("tool time (sum)", secs(agg.toolMs));
  line("duplication (sum - covered)", secs(agg.duplicationMs) + `  (${pc(agg.coveredMs > 0 ? agg.duplicationMs / agg.coveredMs : null)} of covered)`);
  console.log("ratios, overlapping by construction (numerator / denominator):");
  for (const [k, v] of Object.entries(agg.ratios)) {
    line("  " + k, `${secs(v.numeratorMs)} / ${secs(v.denominatorMs)} = ${pc(v.value)}`);
  }
  if (agg.excluded.steps || agg.excluded.toolPairs) {
    line("excluded (suspended)", `${agg.excluded.steps} steps, ${agg.excluded.toolPairs} tool pairs`);
  }
  line("output tokens", `${agg.tokens.output}  (${agg.outTokensPerStep}/step)`);
  line("decode speed", `${agg.decodeTokensPerSec} tok/s`);
  line("cache hit (of prompt)", pc(agg.tokens.cacheHitRatio));
  line("models", Object.entries(agg.models).map(([k, v]) => `${k}=${v}`).join(" "));
  console.log("\ntools by total time:");
  for (const t of [...agg.tools.slice(0, 18)]) {
    console.log("  " + t.name.padEnd(30) + secs(t.ms).padStart(9));
  }
}

function main(argv) {
  const args = { dir: undefined, limit: undefined, since: undefined, after: undefined, json: undefined, compare: undefined };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--sessions") args.dir = argv[++i];
    else if (a === "--limit") args.limit = Number(argv[++i]);
    else if (a === "--since") args.since = argv[++i];
    else if (a === "--after") args.after = argv[++i];
    else if (a === "--max-span") args.maxSpan = Number(argv[++i]);
    else if (a === "--json") args.json = argv[++i];
    else if (a === "--compare") args.compare = argv[++i];
    else if (a === "--help" || a === "-h") {
      console.log("usage: measure.mjs [--sessions <dir>] [--limit N] [--since YYYY-MM-DD] [--json <file>] [--compare <file>]");
      return 0;
    } else {
      process.stderr.write(`unknown argument: ${a}\n`);
      return 2;
    }
  }

  if (args.maxSpan !== undefined) {
    if (!Number.isFinite(args.maxSpan) || args.maxSpan <= 0) {
      process.stderr.write("--max-span takes minutes, e.g. --max-span 30\n");
      return 2;
    }
    setMaxSpanMs(args.maxSpan * 60_000);
  }

  const sessions = collect(args);
  if (sessions.length === 0) {
    console.log("no sessions found" + (args.dir ? " in " + args.dir : "") + "; nothing measured");
    return 0;
  }
  const agg = aggregate(sessions);
  printHuman(agg);

  if (args.json) {
    const payload = { generatedAt: new Date().toISOString(), scope: { sessions: sessions.length, since: args.since ?? null, limit: args.limit ?? null }, ...agg };
    fs.mkdirSync(path.dirname(path.resolve(args.json)), { recursive: true });
    fs.writeFileSync(args.json, JSON.stringify(payload, null, 2) + "\n", "utf8");
    console.log("\nwrote " + args.json);
  }

  if (args.compare) {
    const before = JSON.parse(fs.readFileSync(args.compare, "utf8"));
    const pct = (a, b) => (b ? ((100 * (a - b)) / b).toFixed(1) + "%" : "n/a");
    console.log("\nbefore -> after (this run):");
    const rows = [
      ["model time", before.modelMs, agg.modelMs],
      ["work time", before.workMs, agg.workMs],
      ["median step", before.modelStepMs?.median, agg.modelStepMs.median],
      ["p90 step", before.modelStepMs?.p90, agg.modelStepMs.p90],
      ["median TTFT", before.ttftMs?.median, agg.ttftMs.median],
      ["steps", before.steps, agg.steps],
      ["output tokens", before.tokens?.output, agg.tokens.output],
      ["out tokens/step", before.outTokensPerStep, agg.outTokensPerStep],
    ];
    for (const [label, a, b] of rows) {
      console.log("  " + label.padEnd(20) + String(a).padStart(10) + String(b).padStart(10) + pct(b, a).padStart(9));
    }
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
