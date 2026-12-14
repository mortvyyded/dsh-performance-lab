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
import { pathToFileURL } from "node:url";
import { findSessionFiles, defaultSessionsDir, readLines, normalizeEvent, dedupeKey } from "./lib/logfs.mjs";
import { loadSession } from "./lib/logread.mjs";

export { findSessionFiles, defaultSessionsDir };

export const WAIT_TOOLS = new Set(["ask_user_question", "wait_agent"]);

/**
 * The classification threshold for one step or one tool call. A longer span is
 * NOT dropped: it is listed in `longSpans` and still counted, because a missing
 * thirteen-hour job is a wrong total, not a filter (M1). A span that long can
 * come from a resumed session — the report names it so the reader can decide.
 */
export const MAX_SPAN_MS = 600_000;

/**
 * The live threshold. `--max-span <minutes>` raises or lowers it so a long but
 * real job can be told apart from a session that slept overnight; the report
 * lists every span over the threshold either way.
 */
export let maxSpanMs = MAX_SPAN_MS;
export function setMaxSpanMs(ms) {
  if (!Number.isFinite(ms) || ms <= 0) throw new Error("max span must be a positive number of ms");
  maxSpanMs = ms;
}

/**
 * Opt-in legacy behaviour: spans longer than `maxSpanMs` are excluded from the
 * sums (what the tool did before the M1 fix). Off by default so nothing vanishes
 * silently; `--exclude-over-span` exists only to reproduce old reports.
 */
export let excludeOverSpan = false;
export function setExcludeOverSpan(flag) {
  excludeOverSpan = flag === true;
}

/** Blocks the model streams inside one assistant message. */
const BLOCK_KINDS = { reasoning: "reasoning", text: "text", "tool-call": "toolArgs" };

/**
 * Legacy reader kept for `selftest` and the old CLI: normalised, sorted and
 * deduplicated exactly like `loadSession`, so calling it on one file of a
 * directory that also holds its `.zstd` twin cannot double count.
 */
export function readEvents(file) {
  const parsed = readLines(file);
  const normalized = parsed.events.map(normalizeEvent).filter(Boolean);
  normalized.sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
  const seen = new Set();
  const out = [];
  for (const event of normalized) {
    const key = dedupeKey(event);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(event);
  }
  // Attach, so a caller can report the file's own damage without a second parse.
  Object.defineProperty(out, "badLines", { value: parsed.badLines, enumerable: false });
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
  const chars = { reasoning: 0, text: 0, toolArgs: 0 };
  /** index -> [[start, end], ...]; one block owns one list, never two. */
  const blockIntervals = new Map();
  let first = null;
  let last = null;
  let pendingEnd = 0; // fallback end for messages without block-end chunks

  const addInterval = (index, start, end) => {
    if (typeof start !== "number" || typeof end !== "number" || end <= start) return;
    if (!blockIntervals.has(index)) blockIntervals.set(index, []);
    blockIntervals.get(index).push([start, end]);
  };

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
          if (typeof d === "number" && d > 0) addInterval(entry.index, at, at + d);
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
  // A block that has a real block-start/block-end pair owns that interval: deltas
  // measure characters, not the block's wall time (they omit the silence between
  // deltas). Blocks without a pair fall back to their deltas.
  for (const [index, span] of blockSpans) blockIntervals.set(index, [[span[0], span[1]]]);
  if (pendingEnd > 0) {
    for (const [index, started] of open) {
      if (started.kind && typeof started.time === "number" && !deltaSeen.has(index) && !blockSpans.has(index)) {
        addInterval(index, started.time, pendingEnd);
      }
    }
  }

  // Per-kind clocks are the UNION of the block intervals: a block that streamed
  // deltas must not also contribute its block-start/block-end pair (MET-R01).
  const intervals = { reasoning: [], text: [], toolArgs: [] };
  const total = { reasoning: 0, text: 0, toolArgs: 0 };
  for (const [index, list] of blockIntervals) {
    const kind = kinds.get(index) ?? BLOCK_KINDS[content[index]?.type] ?? null;
    if (!kind) continue;
    intervals[kind].push(...list);
  }
  for (const kind of ["reasoning", "text", "toolArgs"]) {
    total[kind] = unionMs(intervals[kind]);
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
/**
 * Measurement of one session.
 *
 * Every clock is a sum of intervals inside this session, in milliseconds:
 *   turnSpans   turn/start -> turn/end (a turn with no end closes at its own
 *               last event and is reported as unfinished, never at the
 *               session's end — that is how a 21-hour gap used to appear).
 *   modelMs     step/start -> assistant/message, decomposed into TTFT (first
 *               streamed block), streaming (first block -> last block),
 *               finalization (last block -> message) and provider silence.
 *   toolMs      tool/call -> tool/result by callId; waits are kept apart.
 *   jobMs       job/registered -> job/settled, from `startedAt` when the log
 *               carries it; a `job:` row is visibility only (the underlying
 *               tool/call is already timed), so it is never added to toolMs.
 *
 * A span over `maxSpanMs` is classified, never dropped: it is listed in
 * `longSpans` and still counted. `setExcludeOverSpan(true)` restores the old
 * exclusion for historic comparisons only.
 *
 * Pairs that never close are counted in `unfinished` with the open time they
 * had reached, which is an upper bound and stays out of the totals.
 */
export function analyseSession(events) {
  let turns = 0;
  let steps = 0;
  const modelMs = [];
  const ttftMs = [];
  const streamMs = [];
  const finalizeMs = [];
  const modelWorkMs = [];
  let reasoningMs = 0;
  let textMs = 0;
  let toolArgsMs = 0;
  let reasoningChars = 0;
  let answerChars = 0;
  let toolArgsChars = 0;
  let charsFromContentBlocks = 0;
  const charsByStep = [];
  let out = 0;
  let input = 0;
  let cache = 0;
  let waits = 0;
  const waitsByTool = new Map();
  const toolMsBy = new Map();
  const models = new Map();
  const excluded = { steps: 0, toolPairs: 0, invalid: 0 };
  const excludedSpans = [];
  const longSpans = [];
  const invalidSpans = [];
  const pairViolations = [];
  const streamSamples = [];
  const unpaired = { results: 0, messages: 0, settlements: 0, stepMismatch: 0 };
  const unfinished = { steps: 0, tools: 0, jobs: 0, turns: 0, ms: 0, open: [] };
  // Block times are only trusted when the step they belong to is confirmed by a
  // matching `step/start` (MET-R04, round 2). An unmatched message keeps its
  // usage and characters, but its block wall time must not enter reasoningMs /
  // textMs / toolArgsMs of "completed steps"; it is reported here instead.
  const unconfirmed = { blockMs: 0, messages: 0 };
  const stepOpen = new Map();
  const callOpen = new Map();
  const jobOpen = new Map();
  const turnOpen = new Map();
  const turnLast = new Map();
  const workIntervals = [];
  const spans = [];
  const turnSpans = [];
  let firstAt = null;
  let lastAt = null;
  let seedEndAt = null;
  let currentTurn = null;
  let seq = 0;

  const touchTurn = (turnKey, at) => {
    if (turnKey === null || turnKey === undefined || at === null) return;
    const seen = turnLast.get(turnKey);
    if (seen === undefined || at > seen) turnLast.set(turnKey, at);
  };

  const addTool = (name, ms) => {
    toolMsBy.set(name, (toolMsBy.get(name) ?? 0) + ms);
  };

  /** Count a span in the sums, or explain why it was not counted. */
  const classify = (ms, kind, label, counted, legacyName = label, id = null) => {
    if (!Number.isFinite(ms) || ms < 0) {
      excluded.invalid += 1;
      if (kind === "step") excluded.steps += 1;
      if (kind === "tool") excluded.toolPairs += 1;
      invalidSpans.push({ kind, ms, label });
      return false;
    }
    if (ms <= maxSpanMs) return counted() !== false;
    longSpans.push({ kind, ms, thresholdMs: maxSpanMs, label, id });
    if (excludeOverSpan) {
      if (kind === "step") excluded.steps += 1;
      if (kind === "tool") excluded.toolPairs += 1;
      // Old reports wrote `tool:pwsh` / `step`; keep that shape for the
      // `--exclude-over-span` compatibility mode.
      excludedSpans.push({
        kind: legacyName && legacyName !== kind ? `${kind}:${legacyName}` : kind,
        ms,
        reason: `longer than the ${Math.round(maxSpanMs / 1000)}s --max-span window (excluded on request)`,
      });
      return false;
    }
    return counted() !== false;
  };

  for (const event of events) {
    if (!event || typeof event !== "object") continue;
    const data = event.data ?? {};
    const at = typeof event.time === "number" ? event.time : null;
    if (at !== null) {
      if (firstAt === null || at < firstAt) firstAt = at;
      if (lastAt === null || at > lastAt) lastAt = at;
      // A turn's own last event: `data.turn` when the event names it, otherwise
      // the turn that was running. `session/end-seed` marks a resume boundary,
      // not activity of the turn it follows, so it never extends a turn.
      if (typeof data.turn === "number") {
        currentTurn = data.turn;
        touchTurn(currentTurn, at);
      } else if (event.type !== "session/end-seed") {
        touchTurn(currentTurn, at);
      }
    }

    // Turns come first: they own the clock a reader starts from.
    if (event.type === "turn/start") {
      turns += 1;
      const turnKey = typeof data.turn === "number" ? data.turn : turns;
      currentTurn = turnKey;
      turnOpen.set(turnKey, { start: at, turn: turnKey });
      touchTurn(turnKey, at);
      continue;
    }
    if (event.type === "turn/end") {
      const turnKey = typeof data.turn === "number" ? data.turn : [...turnOpen.keys()].pop();
      const open = turnOpen.get(turnKey);
      if (open) {
        if (open.start !== null && at !== null) turnSpans.push([open.start, at]);
        turnOpen.delete(turnKey);
      } else {
        unpaired.messages += 0;
      }
      continue;
    }

    if (event.type === "step/start") {
      steps += 1;
      const turnKey = typeof data.turn === "number" ? data.turn : currentTurn;
      const key = `${turnKey ?? "?"}:${data.step ?? "?"}`;
      stepOpen.set(key, { key, start: at, turn: turnKey, step: data.step ?? null });
      continue;
    }

    if (event.type === "assistant/message") {
      const usage = data.usage;
      if (usage) {
        out += usage.outputTokens ?? 0;
        input += usage.inputTokens ?? 0;
        cache += usage.cacheReadTokens ?? 0;
      }
      // The key is `provider/model` from the message source, the way the report
      // has always printed it; `model/selection` alone carries no per-step link.
      const source = data.message?.source ?? {};
      const modelKey =
        typeof source.provider === "string" && typeof source.model === "string"
          ? `${source.provider}/${source.model}`
          : typeof data.model === "string"
            ? data.model
            : null;
      if (modelKey) models.set(modelKey, (models.get(modelKey) ?? 0) + 1);
      const turnKey = typeof data.turn === "number" ? data.turn : currentTurn;
      const stepNo = typeof data.step === "number" ? data.step : null;
      const key = `${turnKey ?? "?"}:${stepNo ?? "?"}`;
      // A message pairs with the step it names. Falling back to "any open step of
      // the turn" joined step 1 with step 2 (MET-R04); an explicit mismatch is
      // diagnosed and left unpaired instead of being merged.
      let open = stepNo !== null ? stepOpen.get(key) ?? null : null;
      if (!open && stepNo === null) {
        const candidates = [...stepOpen.values()].filter((o) => o.turn === turnKey);
        if (candidates.length === 1) open = candidates[0];
      }
      if (!open && stepNo !== null) {
        const mismatch = [...stepOpen.values()].find((o) => o.turn === turnKey && o.step !== null);
        if (mismatch) {
          unpaired.stepMismatch += 1;
          if (pairViolations.length < 40) {
            pairViolations.push({ expected: `${turnKey}:${mismatch.step}`, got: key, at });
          }
        }
      }
      if (open) stepOpen.delete(open.key);
      const bt = blockTiming(event);
      const absorb = ({ blocks = true } = {}) => {
        if (!bt) return;
        if (blocks) {
          reasoningMs += bt.reasoning ?? 0;
          textMs += bt.text ?? 0;
          toolArgsMs += bt.toolArgs ?? 0;
        }
        reasoningChars += bt.chars?.reasoning ?? 0;
        answerChars += bt.chars?.text ?? 0;
        toolArgsChars += bt.chars?.toolArgs ?? 0;
        charsFromContentBlocks += bt.charsFromContent ?? 0;
        if (charsByStep.length < 500) {
          charsByStep.push({ turn: turnKey, step: data.step ?? null, chars: bt.chars ?? null });
        }
      };
      if (!open) {
        unpaired.messages += 1;
        // An unmatched message still carries usage and characters: they are the
        // provider's own report and must not vanish with the broken pair.
        // Its block intervals are NOT confirmed by a step, so they are counted
        // as unconfirmed diagnostics instead of model block metrics.
        const blockIntervals = Object.values(bt?.intervals ?? {}).flat().filter((i) => Array.isArray(i));
        unconfirmed.blockMs += mergeIntervals(blockIntervals).reduce((sum, [a, b]) => sum + (b - a), 0);
        unconfirmed.messages += 1;
        absorb({ blocks: false });
        continue;
      }
      const span = at !== null && open.start !== null ? at - open.start : null;
      const record = () => {
        if (span !== null) {
          modelMs.push(span);
          // The step owns its whole interval: from step/start to the end of the
          // stream. Overlap with a tool call is real (a background job may report
          // while the model is still streaming), so the union counts it once.
          spans.push([open.start, at, "model"]);
          workIntervals.push([open.start, at, "model"]);
          // The three periods add up to the step's model span exactly:
          // TTFT + streaming + finalization. `modelWorkMs` is the part of
          // streaming the log actually attributes to blocks; the rest is
          // provider silence and is reported as such.
          const blocks = Object.values(bt?.intervals ?? {}).flat().filter((i) => Array.isArray(i));
          if (bt && typeof bt.ttft === "number" && blocks.length) {
            const first = bt.ttft;
            const last = typeof bt.end === "number" ? bt.end : Math.max(...blocks.map((i) => i[1]));
            const ttft = Math.max(0, first - open.start);
            const stream = Math.max(0, last - first);
            const finalize = Math.max(0, at - last);
            ttftMs.push(ttft);
            streamMs.push(stream);
            finalizeMs.push(finalize);
            const work = Math.max(0, blocks.reduce((sum, [s, e]) => sum + Math.max(0, e - s), 0));
            modelWorkMs.push(work);
            // One sample per step that has a measured stream: decode speed is
            // computed over exactly these steps, never over a mixed denominator.
            streamSamples.push({ outputTokens: usage?.outputTokens ?? 0, streamMs: stream, workMs: work });
            if (ttft + stream + finalize > span + 1) {
              // Stream times that do not fit the step are log damage, not time.
              invalidSpans.push({ kind: "block-overrun", ms: ttft + stream + finalize, label: key });
            }
          }
        }
        absorb();
      };
      if (span === null) {
        unpaired.messages += 1;
        record();
      } else {
        classify(span, "step", `turn ${open.turn} step ${open.step}`, record, "step");
      }
      continue;
    }

    if (event.type === "tool/call") {
      const id = data.callId ?? data.id ?? `#${seq++}`;
      callOpen.set(id, {
        start: at,
        name: typeof data.name === "string" ? data.name : "unknown",
        turn: typeof data.turn === "number" ? data.turn : currentTurn,
        step: data.step ?? null,
        wait: WAIT_TOOLS.has(data.name),
        callId: id,
      });
      continue;
    }

    if (event.type === "tool/result") {
      // The call id has lived in three places across log versions: a flat
      // `toolCallId`, `message.toolCallId`, and `message.source.callId` (0.2.x).
      const id = data.callId ?? data.toolCallId ?? data.message?.toolCallId ?? data.message?.source?.callId;
      const open = id !== undefined ? callOpen.get(id) : undefined;
      if (!open) {
        unpaired.results += 1;
        continue;
      }
      callOpen.delete(id);
      if (open.start === null || at === null) {
        unpaired.results += 1;
        continue;
      }
      const ms = at - open.start;
      const count = () => {
        addTool(open.name, ms);
        spans.push([open.start, at, open.wait ? "wait" : "tool"]);
        workIntervals.push([open.start, at, open.wait ? "wait" : "tool"]);
        if (open.wait) {
          waits += ms;
          waitsByTool.set(open.name, (waitsByTool.get(open.name) ?? 0) + ms);
        }
      };
      const where = `step ${open.step ?? "?"} (${open.name})`;
      classify(ms, "tool", where, count, open.name, open.callId);
      continue;
    }

    if (event.type === "job/registered") {
      const id = data.jobId;
      if (id === undefined) continue;
      const started = typeof data.startedAt === "number" ? data.startedAt : at;
      // No raw label: `job.label` used to carry the command line (MET-R09). The
      // job id and kind are diagnostic identifiers, the numbers stay verbatim.
      jobOpen.set(id, { start: started, at, kind: data.kind ?? "job", jobId: id });
      continue;
    }

    if (event.type === "job/settled") {
      const id = data.jobId;
      const open = id !== undefined ? jobOpen.get(id) : undefined;
      if (!open) {
        unpaired.settlements += 1;
        continue;
      }
      jobOpen.delete(id);
      if (open.start === null || at === null) {
        unpaired.settlements += 1;
        continue;
      }
      const ms = at - open.start;
      classify(ms, "job", `job ${open.kind}`, () => addTool(`job:${open.kind}`, ms), undefined, open.jobId);
      continue;
    }

    if (event.type === "session/end-seed") {
      // A resume boundary: what follows belongs to the new epoch and must not
      // extend the turn that was open when the session stopped (MET-R03).
      seedEndAt = at;
      for (const [turnKey, open] of turnOpen) {
        // The time boundary is kept, but the closure is artificial: no
        // `turn/end` ever arrived, so the turn must stay visible as unfinished
        // instead of the session reading `complete` (MET-R03, round 2).
        const openMs = open.start !== null && at !== null ? Math.max(0, at - open.start) : null;
        if (openMs !== null) turnSpans.push([open.start, at]);
        unfinished.turns += 1;
        unfinished.ms += openMs ?? 0;
        unfinished.open.push({ kind: "turn", key: turnKey, startMs: open.start, endMs: at, openMs, closedBy: "session/end-seed" });
        turnOpen.delete(turnKey);
      }
      currentTurn = null;
      continue;
    }
  }

  // Close what the log left open. Each open span ends at the last event that
  // could still belong to it — an upper bound, reported and kept out of totals.
  const closeAt = (at, fallback) => (at ?? lastAt ?? fallback);
  for (const [turnKey, open] of turnOpen) {
    const end = closeAt(turnLast.get(turnKey), open.start);
    if (open.start !== null && end !== null && end >= open.start) turnSpans.push([open.start, end]);
    const openMs = open.start !== null && end !== null ? Math.max(0, end - open.start) : null;
    unfinished.turns += 1;
    unfinished.ms += openMs ?? 0;
    unfinished.open.push({ kind: "turn", key: turnKey, startMs: open.start, endMs: end, openMs });
  }
  for (const open of stepOpen.values()) {
    const end = closeAt(turnLast.get(open.turn), open.start);
    const openMs = open.start !== null && end !== null ? Math.max(0, end - open.start) : null;
    unfinished.steps += 1;
    unfinished.ms += openMs ?? 0;
    unfinished.open.push({ kind: "step", key: open.key, startMs: open.start, endMs: end, openMs });
  }
  for (const [id, open] of callOpen) {
    const openMs = open.start !== null && lastAt !== null ? Math.max(0, lastAt - open.start) : null;
    unfinished.tools += 1;
    unfinished.ms += openMs ?? 0;
    unfinished.open.push({ kind: "tool", key: String(id), name: open.name, startMs: open.start, endMs: lastAt, openMs });
  }
  for (const [id, open] of jobOpen) {
    const openMs = open.start !== null && lastAt !== null ? Math.max(0, lastAt - open.start) : null;
    unfinished.jobs += 1;
    unfinished.ms += openMs ?? 0;
    unfinished.open.push({ kind: "job", key: String(id), name: open.kind, startMs: open.start, endMs: lastAt, openMs });
  }
  unfinished.open.sort((a, b) => (b.openMs ?? 0) - (a.openMs ?? 0));

  return {
    steps,
    turns,
    // Honest one-word summary: a log whose pairs or turns never closed is not a
    // complete measurement, and the report must say so before summarising it.
    status:
      unfinished.turns + unfinished.steps + unfinished.tools + unfinished.jobs > 0
        ? "unfinished"
        : turns === 0
          ? "empty"
          : "complete",
    modelMs,
    ttftMs,
    streamMs,
    finalizeMs,
    modelWorkMs,
    streamSamples,
    reasoningMs,
    textMs,
    toolArgsMs,
    reasoningChars,
    answerChars,
    toolArgsChars,
    charsByStep,
    charsFromContentBlocks,
    out,
    input,
    cache,
    waitsMs: waits,
    waitsByTool,
    toolMsBy,
    models,
    excluded,
    excludedSpans,
    longSpans,
    invalidSpans,
    pairViolations,
    unpaired,
    unconfirmed,
    unfinished,
    workIntervals,
    spans,
    turnSpans,
    seedEndAt,
    firstAt,
    lastAt,
  };
}

/** Merge `[start, end]` pairs into disjoint, sorted intervals. */
export function mergeIntervals(intervals) {
  const sorted = intervals.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  const out = [];
  for (const [a, b] of sorted) {
    const last = out[out.length - 1];
    if (!last || a > last[1]) out.push([a, b]);
    else if (b > last[1]) last[1] = b;
  }
  return out;
}

/** Length of the union of intervals: overlapping parallel work counts once. */
export function unionMs(intervals) {
  return mergeIntervals(intervals).reduce((sum, [from, to]) => sum + (to - from), 0);
}

/**
 * The parts of `spans` that fall outside every `blocker` interval, keeping the
 * kind. Used to split a tool span that started inside a turn and ended outside
 * it, so "inside the turn" and "overhang" never overlap (MET-R02).
 */
export function subtractSegments(spans, blockers) {
  const blocked = mergeIntervals(blockers);
  const out = [];
  for (const [start, end, kind] of spans) {
    if (!(end > start)) continue;
    let cursor = start;
    for (const [b0, b1] of blocked) {
      if (b1 <= cursor) continue;
      if (b0 >= end) break;
      if (b0 > cursor) out.push([cursor, Math.min(b0, end), kind]);
      cursor = Math.max(cursor, b1);
      if (cursor >= end) break;
    }
    if (cursor < end) out.push([cursor, end, kind]);
  }
  return out;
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
  const streamAll = [];
  const finalizeAll = [];
  const workAll = [];
  let streamTokens = 0;
  const tools = new Map();
  const models = new Map();
  const excluded = { steps: 0, toolPairs: 0 };
  const excludedSpans = [];
  const workIntervals = [];
  const spans = [];
  const longSpans = [];
  const invalidSpans = [];
  const unpaired = { results: 0, messages: 0, settlements: 0, stepMismatch: 0 };
  const unconfirmed = { blockMs: 0, messages: 0 };
  const unfinished = { steps: 0, tools: 0, jobs: 0, turns: 0, ms: 0, open: [] };
  let steps = 0, turns = 0, reasoning = 0, text = 0, toolArgs = 0, out = 0, input = 0, cache = 0, waits = 0;
  let reasoningChars = 0, answerChars = 0, toolArgsChars = 0, charsFromContent = 0;
  let sumTurnSpans = 0, span = 0;
  let insideTurnMs = 0, overhangMs = 0;
  const overhangByKind = { model: 0, tool: 0, wait: 0 };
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
    longSpans.push(...(s.longSpans ?? []));
    invalidSpans.push(...(s.invalidSpans ?? []));
    for (const k of Object.keys(unpaired)) unpaired[k] += s.unpaired?.[k] ?? 0;
    unconfirmed.blockMs += s.unconfirmed?.blockMs ?? 0;
    unconfirmed.messages += s.unconfirmed?.messages ?? 0;
    if (s.unfinished) {
      for (const k of ["steps", "tools", "jobs", "turns", "ms"]) unfinished[k] += s.unfinished[k] ?? 0;
      unfinished.open.push(...(s.unfinished.open ?? []));
    }
    workIntervals.push(...(s.workIntervals ?? []));
    spans.push(...(s.spans ?? []));
    for (const [a, b] of s.turnSpans ?? []) sumTurnSpans += b - a;
    // Time balance: gross = insideTurn + turnOnly; covered = insideTurn + overhang.
    // The intersection of the turn union and the span union is computed from the
    // three union lengths, so a tool span that starts inside a turn and ends
    // after it is split exactly instead of inflating covered silently (MET-R02).
    const turnUnion = mergeIntervals(s.turnSpans ?? []);
    const spanUnion = mergeIntervals((s.spans ?? []).map(([a, b]) => [a, b]));
    const bothUnion = mergeIntervals([...turnUnion, ...spanUnion]);
    const unionLength = (u) => u.reduce((sum, [a, b]) => sum + (b - a), 0);
    insideTurnMs += unionLength(turnUnion) + unionLength(spanUnion) - unionLength(bothUnion);
    const outside = subtractSegments(s.spans ?? [], turnUnion);
    const outsideCov = coverage(outside);
    overhangMs += outsideCov.covered;
    for (const k of Object.keys(overhangByKind)) overhangByKind[k] += outsideCov.byKind[k] ?? 0;
    if (typeof s.firstAt === "number" && typeof s.lastAt === "number") span += Math.max(0, s.lastAt - s.firstAt);
    modelAll.push(...s.modelMs);
    ttftAll.push(...s.ttftMs);
    streamAll.push(...(s.streamMs ?? []));
    finalizeAll.push(...(s.finalizeMs ?? []));
    workAll.push(...(s.modelWorkMs ?? []));
    for (const sample of s.streamSamples ?? []) streamTokens += sample.outputTokens ?? 0;
    for (const [k, v] of s.toolMsBy) tools.set(k, (tools.get(k) ?? 0) + v);
    for (const [k, v] of s.models) models.set(k, (models.get(k) ?? 0) + v);
  }
  const model = stats(modelAll);
  const ttft = stats(ttftAll);
  const stream = stats(streamAll);
  const finalize = stats(finalizeAll);
  const work = stats(workAll);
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
  const inside = Math.min(insideTurnMs, cov.covered);
  const gap = gross - cov.covered;
  const attribution = {
    grossMs: round(gross),
    insideTurnMs: round(inside),
    turnOnlyMs: round(gross - inside),
    coveredMs: round(cov.covered),
    overhangMs: round(cov.covered - inside),
    // Signed on purpose: work that starts inside a turn and ends after it makes
    // covered larger than gross, so the difference is negative.
    grossCoveredGapMs: round(gap),
    identity: "gross = insideTurn + turnOnly; covered = insideTurn + overhang; gross - covered = grossCoveredGapMs",
  };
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
    status:
      unfinished.turns + unfinished.steps + unfinished.tools + unfinished.jobs > 0
        ? "unfinished"
        : turns === 0
          ? "empty"
          : "complete",
    turns,
    steps,
    stepsPerTurn: turns ? +(steps / turns).toFixed(2) : null,
    grossMs: round(gross),
    coveredMs: round(cov.covered),
    waitOnlyMs: round(cov.waitOnly),
    activeMs: round(active),
    // LEGACY (kept for old reports and --compare): max(0, gross - covered).
    // When work outlives its turn this is 0 by construction and hides the
    // negative gap; read `attribution.grossCoveredGapMs` instead (MET-R02).
    unattributedMs: round(Math.max(0, gross - cov.covered)),
    attribution,
    // Time balance (MET-R02): the turn union and the covered union always have
    // an exact intersection; the two identities below are printed so a reader
    // can check that no minute is counted twice or lost.
    insideTurnMs: round(inside),
    overhangMs: round(Math.max(0, cov.covered - inside)),
    overhangByKind: {
      model: round(overhangByKind.model),
      tool: round(overhangByKind.tool),
      wait: round(overhangByKind.wait),
    },
    turnOnlyMs: round(Math.max(0, gross - inside)),
    balance: {
      grossMs: round(gross),
      insideTurnMs: round(inside),
      turnOnlyMs: round(Math.max(0, gross - inside)),
      coveredMs: round(cov.covered),
      overhangMs: round(Math.max(0, cov.covered - inside)),
      grossCoveredGapMs: round(gap),
      identity: "gross = insideTurn + turnOnly; covered = insideTurn + overhang; gross - covered = grossCoveredGapMs",
    },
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
    excludedSpanTotal: excludedSpans.length,
    excludedSpansListed: Math.min(40, excludedSpans.length),
    excludedSpansTruncated: excludedSpans.length > 40,
    longSpans: longSpans.map((s) => ({ kind: s.kind, ms: round(s.ms), thresholdMs: s.thresholdMs, label: s.label, id: s.id ?? null })).slice(0, 40),
    longSpansTotal: longSpans.length,
    longSpansListed: Math.min(40, longSpans.length),
    longSpansTruncated: longSpans.length > 40,
    invalidSpans: invalidSpans.slice(0, 40),
    invalidSpansTotal: invalidSpans.length,
    invalidSpansListed: Math.min(40, invalidSpans.length),
    invalidSpansTruncated: invalidSpans.length > 40,
    unpaired,
    unconfirmed: {
      blockMs: round(unconfirmed.blockMs),
      messages: unconfirmed.messages,
      note: "block wall time of assistant messages whose step/start is missing or mismatched; usage and characters are still counted",
    },
    unfinished: (() => {
      const open = unfinished.open.sort((a, b) => (b.openMs ?? 0) - (a.openMs ?? 0));
      return {
        ...unfinished,
        open: open.slice(0, 40),
        openTotal: open.length,
        openListed: Math.min(40, open.length),
        openTruncated: open.length > 40,
      };
    })(),
    tokens: { input, cacheRead: cache, output: out, cacheHitRatio: input + cache > 0 ? +((cache / (input + cache)).toFixed(3)) : null },
    outTokensPerStep: steps ? round(out / steps) : null,
    // Stream/finalization split (MET-R01): the three periods add up to the model
    // span, and provider silence is the remainder of streaming not attributed to
    // a block.
    streamMs: { n: stream.n, sum: round(stream.sum), mean: round(stream.mean), median: round(stream.median), p90: round(stream.p90) },
    finalizeMs: { n: finalize.n, sum: round(finalize.sum), mean: round(finalize.mean), median: round(finalize.median), p90: round(finalize.p90) },
    modelWorkMs: { n: work.n, sum: round(work.sum), mean: round(work.mean), median: round(work.median), p90: round(work.p90) },
    // Decode speed over exactly the steps that carry a measured stream: the
    // denominator is their streamed time, the numerator their output tokens.
    decodeTokensPerSec: stream.n && stream.sum > 0 ? round(streamTokens / (stream.sum / 1000)) : null,
    decodeSample: { steps: stream.n, outputTokens: streamTokens, streamMs: round(stream.sum) },
    models: Object.fromEntries(models),
    tools: toolRows.filter((t) => !t.name.startsWith("job:")),
    jobs: toolRows.filter((t) => t.name.startsWith("job:")),
  };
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
  // One session per DIRECTORY, not per file: a session that was recompressed
  // holds both `session.v4.jsonl` and `session.v4.jsonl.zstd`, and reading each
  // file as its own session counted that session's whole time twice.
  const byDir = new Map();
  for (const f of files) {
    const dir = path.dirname(f.file);
    if (!byDir.has(dir)) byDir.set(dir, []);
    byDir.get(dir).push(f);
  }
  // --limit applies to SESSIONS, so it must cut directories, not files: slicing
  // the file list first let one recompressed session consume two of the N slots
  // and silently dropped another session (MET-R07).
  let dirs = [...byDir.keys()];
  if (limit) dirs = dirs.slice(-limit);
  const sessions = [];
  for (const dir of dirs) {
    try {
      sessions.push(analyseSession(loadSession(dir).events));
    } catch (error) {
      process.stderr.write(`skip ${path.basename(dir)}: ${error.message}\n`);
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
  line("unattributed", secs(agg.unattributedMs) + "  (legacy: max(0, gross - covered))");
  line("gross-covered gap", secs(agg.attribution?.grossCoveredGapMs) + "  (signed; negative = work outlived its turn)");
  if ((agg.unconfirmed?.blockMs ?? 0) > 0) {
    line("unconfirmed blocks", secs(agg.unconfirmed.blockMs) + "  (messages without a matching step; not in block metrics)");
  }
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
