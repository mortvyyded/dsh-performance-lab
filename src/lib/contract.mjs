/**
 * The metric contract: every number `dsh-meter` prints, with its unit, source,
 * time window, aggregation, availability and whether it is measured or derived.
 *
 * `kind: "measured"`   read directly from log events;
 * `kind: "derived"`    arithmetic over measured values (ratios, unions, medians);
 * `kind: "estimated"`  a conversion that is not the provider's own count
 *                      (characters to tokens), always labelled as such.
 *
 * Availability is `always`, `when-present` (the event type may be absent) or
 * `unavailable` (the Harness does not record it at all).
 */
export const SCHEMA_VERSION = 1;

export const METRICS = [
  { name: "grossMs", unit: "ms", source: "turn/start -> turn/end", window: "sum of turn spans", aggregation: "sum per session, sum over sessions", availability: "when-present", kind: "derived" },
  { name: "coveredMs", unit: "ms", source: "union of model and tool spans across the session, including overhang outside turns", window: "per session, then summed", aggregation: "interval union (parallel counts once)", availability: "always", kind: "derived" },
  { name: "activeMs", unit: "ms", source: "covered - waitOnly", window: "per session", aggregation: "sum", availability: "always", kind: "derived" },
  { name: "waitOnlyMs", unit: "ms", source: "ask_user_question / wait_agent spans that overlap nothing else", window: "per session", aggregation: "sum", availability: "always", kind: "derived" },
  { name: "unattributedMs", unit: "ms", source: "LEGACY: max(0, gross - covered); when work outlives its turn the signed difference is negative and this field is 0 by construction — read grossCoveredGapMs", window: "per session", aggregation: "sum", availability: "always", kind: "derived" },
  // Time balance additions (MET-R02): the turn union and the covered union always
  // share an exact intersection; overhang is covered time that happened outside
  // every turn span (a tool call that outlived its turn), never dropped.
  { name: "insideTurnMs", unit: "ms", source: "union(turn spans) ∩ union(model and tool spans)", window: "per session, then summed", aggregation: "intersection of interval unions", availability: "always", kind: "derived" },
  { name: "overhangMs", unit: "ms", source: "covered time outside every turn span, split by kind", window: "per session, then summed", aggregation: "sum; covered = insideTurn + overhang", availability: "always", kind: "derived" },
  { name: "turnOnlyMs", unit: "ms", source: "turn spans with no measured span inside", window: "per session, then summed", aggregation: "sum; gross = insideTurn + turnOnly", availability: "always", kind: "derived" },
  { name: "grossCoveredGapMs", unit: "ms", source: "gross - covered, SIGNED (negative when a tool step started inside the turn and ended after it)", window: "per session, then summed", aggregation: "sum of signed gaps", availability: "always", kind: "derived" },
  { name: "unconfirmedBlockMs", unit: "ms", source: "block-start -> block-end wall time of assistant messages whose turn:step has no matching step/start", window: "per message", aggregation: "sum; excludes usage and characters (those are still counted)", availability: "when-present", kind: "diagnostic" },
  { name: "syntheticSeedTurns", unit: "count", source: "open turns closed by session/end-seed; the time span is kept, the closure is artificial and reported as unfinished", window: "per session", aggregation: "sum", availability: "when-present", kind: "diagnostic" },
  { name: "modelMs", unit: "ms", source: "assistant/message - step/start by turn:step", window: "per step", aggregation: "sum; median/p90 over steps", availability: "always", kind: "measured" },
  { name: "reasoningMs", unit: "ms", source: "reasoning block-start -> block-end inside the streamed message", window: "per step", aggregation: "sum", availability: "when-present", kind: "measured" },
  { name: "textMs", unit: "ms", source: "text block-start -> block-end", window: "per step", aggregation: "sum", availability: "when-present", kind: "measured" },
  { name: "toolArgsMs", unit: "ms", source: "tool-call block-start -> block-end (argument streaming)", window: "per step", aggregation: "sum", availability: "when-present", kind: "measured" },
  { name: "toolSumMs", unit: "ms", source: "tool/call -> tool/result by callId, plus job/registered -> job/settled", window: "per call", aggregation: "sum (overlaps counted twice, see duplicationMs)", availability: "always", kind: "measured" },
  { name: "toolUnionMs", unit: "ms", source: "same intervals as toolSumMs", window: "per session", aggregation: "interval union", availability: "always", kind: "derived" },
  { name: "studioToolSumMs", unit: "ms", source: "studio_* / roblox_* call -> result", window: "per Studio call", aggregation: "sum (duplicates counted)", availability: "when-present", kind: "measured" },
  { name: "studioE2eMs", unit: "ms", source: "first Studio call start -> last Studio result", window: "one Studio procedure inside one session", aggregation: "single interval, never added to gross", availability: "when-present", kind: "derived" },
  { name: "thinkingBetweenCallsMs", unit: "ms", source: "gaps between consecutive Studio calls, deduplicated, capped at 120 s", window: "per session", aggregation: "sum of capped gaps; longer gaps become idleMs", availability: "when-present", kind: "derived" },
  { name: "ttftMs", unit: "ms", source: "first streamed block-start - step/start", window: "per step", aggregation: "median / p90", availability: "when-present", kind: "measured" },
  // Model time split (MET-R01): stream + finalize + provider silence = model span.
  { name: "streamMs", unit: "ms", source: "last streamed block-end - first streamed block-start", window: "per step", aggregation: "sum; median/p90 over steps", availability: "when-present", kind: "measured" },
  { name: "finalizeMs", unit: "ms", source: "assistant/message time - last block-end", window: "per step", aggregation: "sum; median/p90 over steps", availability: "when-present", kind: "measured" },
  { name: "modelWorkMs", unit: "ms", source: "union of block intervals inside the streamed message", window: "per step", aggregation: "sum; median/p90 over steps", availability: "when-present", kind: "measured" },
  { name: "decodeTokensPerSec", unit: "tokens/s", source: "output tokens of the steps with a measured stream divided by their stream time", window: "per session", aggregation: "rate over one agreed sample of steps", availability: "when-present", kind: "derived" },
  { name: "uncachedInputTokens", unit: "tokens", source: "usage.inputTokens", window: "per request", aggregation: "sum", availability: "always", kind: "measured" },
  { name: "cachedInputTokens", unit: "tokens", source: "usage.cacheReadTokens", window: "per request", aggregation: "sum", availability: "always", kind: "measured" },
  { name: "outputTokens", unit: "tokens", source: "usage.outputTokens", window: "per request", aggregation: "sum", availability: "always", kind: "measured" },
  { name: "startingContextTokens", unit: "tokens", source: "first usage of the session", window: "first request", aggregation: "uncached + cached", availability: "always", kind: "derived" },
  { name: "reasoningTokens", unit: "tokens", source: "not recorded by the Harness", window: "—", aggregation: "—", availability: "unavailable", kind: "estimated" },
  { name: "surfaceTools", unit: "count", source: "request/header.header.tools", window: "the header of the session", aggregation: "count", availability: "always", kind: "measured" },
  { name: "surfaceChars", unit: "characters", source: "JSON.stringify(tools).length", window: "the header of the session", aggregation: "array serialisation length", availability: "always", kind: "measured" },
  { name: "surfaceTokens", unit: "tokens", source: "surfaceChars / 4", window: "the header of the session", aggregation: "character conversion, labelled estimated", availability: "always", kind: "estimated" },
  { name: "catalogChars", unit: "characters", source: "system/message block '### On-demand tools from MCP server <name>'", window: "first request", aggregation: "block length per server", availability: "when-present", kind: "measured" },
  { name: "dynamicTools", unit: "count", source: "developer/message containing tool-addition", window: "whole session", aggregation: "count of additions", availability: "always", kind: "measured" },
  { name: "compactions", unit: "count", source: "compaction/summary", window: "whole session", aggregation: "count", availability: "when-present", kind: "measured" },
  { name: "acpFolds", unit: "count", source: "ACP marker in a compress/run_code result", window: "whole session", aggregation: "count of successful folds", availability: "always", kind: "measured" },
  { name: "excludedSpans", unit: "count and ms", source: "only with --exclude-over-span: spans outside the valid window (negative or longer than --max-span)", window: "per session", aggregation: "full count; detailed list capped at 40 and reported as truncated", availability: "always", kind: "measured" },
  { name: "pairViolations", unit: "count", source: "assistant/message naming a step that is not the open one", window: "per session", aggregation: "count; first mismatch reported", availability: "where present", kind: "measured" },
  { name: "role", unit: "label", source: "session.delegationDepth", window: "the session", aggregation: "parent | delegated", availability: "always", kind: "measured" },
  // P2: characters. Reported next to, never instead of, tokens.
  { name: "reasoningChars", unit: "characters", source: "streamed `texts` deltas of reasoning blocks; a final content block is used only when no delta exists", window: "per step", aggregation: "sum; also per step and per session", availability: "when-present", kind: "measured" },
  { name: "answerChars", unit: "characters", source: "streamed `texts` deltas of text blocks (same dedup rule)", window: "per step", aggregation: "sum", availability: "when-present", kind: "measured" },
  { name: "toolArgsChars", unit: "characters", source: "streamed `args` deltas of tool-call blocks (same dedup rule)", window: "per step", aggregation: "sum", availability: "when-present", kind: "measured" },
  { name: "charsFromContent", unit: "count", source: "blocks whose length came from the final content block because the stream carried no deltas", window: "per session", aggregation: "count of blocks", availability: "when-present", kind: "measured" },
  // P3: gap decomposition. Uncapped; the cap belongs to the deprecated heuristic only.
  { name: "gapBetweenCallsMs", unit: "ms", source: "positive gaps between consecutive Studio calls, running-end cursor, overlapping covered calls are never counted as a gap", window: "per session", aggregation: "sum, uncapped", availability: "when-present", kind: "measured" },
  { name: "modelMsBetweenCalls", unit: "ms", source: "part of gapBetweenCallsMs overlapped by a model step outside reasoning blocks", window: "per session", aggregation: "sum of intersections", availability: "when-present", kind: "derived" },
  { name: "reasoningMsBetweenCalls", unit: "ms", source: "part of gapBetweenCallsMs overlapped by reasoning block intervals", window: "per session", aggregation: "sum of intersections", availability: "when-present", kind: "derived" },
  { name: "otherToolMsBetweenCalls", unit: "ms", source: "part of gapBetweenCallsMs overlapped by non-Studio tool calls", window: "per session", aggregation: "sum of intersections", availability: "when-present", kind: "derived" },
  { name: "waitMsBetweenCalls", unit: "ms", source: "part of gapBetweenCallsMs overlapped by ask_user_question / wait_agent", window: "per session", aggregation: "sum of intersections", availability: "when-present", kind: "derived" },
  { name: "unattributedMsBetweenCalls", unit: "ms", source: "gapBetweenCallsMs minus every overlap above", window: "per session", aggregation: "sum", availability: "when-present", kind: "derived" },
  { name: "thinkingBetweenCallsMs", unit: "ms", source: "deprecated: sum of gaps shorter than --gap-cap (120 s default); kept for old runs, use gapBetweenCallsMs + its decomposition instead", window: "per session", aggregation: "sum under the cap", availability: "when-present", kind: "derived" },
  { name: "idleBetweenCallsMs", unit: "ms", source: "deprecated: gaps longer than --gap-cap; the cap is an explicit heuristic, the original gap lengths are preserved", window: "per session", aggregation: "sum over the cap", availability: "when-present", kind: "derived" },
  // P1: PTC.
  { name: "executor", unit: "label", source: "presence of tool/ptc-* events: ptc | native | ptc-unreported (run_code without dispatch events)", window: "the session", aggregation: "—", availability: "when-present", kind: "measured" },
  { name: "ptcRunCodeCalls", unit: "count", source: "tool/call with name run_code", window: "whole session", aggregation: "count (containers, never leaf operations)", availability: "when-present", kind: "measured" },
  { name: "ptcNestedCalls", unit: "count", source: "tool/ptc-dispatch pairs, one per inner call", window: "whole session", aggregation: "count", availability: "when-present", kind: "measured" },
  { name: "ptcLeafCalls", unit: "count", source: "nodes of the PTC tree without children", window: "whole session", aggregation: "count", availability: "when-present", kind: "derived" },
  { name: "ptcMaxDepth", unit: "depth", source: "parentCallId chain inside the container", window: "whole session", aggregation: "max and histogram", availability: "when-present", kind: "derived" },
  { name: "ptcParallelPairs", unit: "count", source: "overlapping children of one PTC parent", window: "whole session", aggregation: "count of pairs", availability: "when-present", kind: "derived" },
  { name: "ptcContainerMs", unit: "ms", source: "run_code tool/call -> tool/result", window: "per container", aggregation: "sum and union; never added to leaf time", availability: "when-present", kind: "measured" },
  { name: "ptcLeafSumMs", unit: "ms", source: "dispatch-start -> dispatch per leaf", window: "per leaf", aggregation: "sum (parallel counted twice)", availability: "when-present", kind: "measured" },
  { name: "ptcLeafUnionMs", unit: "ms", source: "same intervals as ptcLeafSumMs", window: "per session", aggregation: "interval union (parallel counted once)", availability: "when-present", kind: "derived" },
  // P4: metadata and compactions.
  { name: "provider / model / reasoningEffort", unit: "label", source: "request/header.config, model/selection, subagent/descriptor", window: "the session", aggregation: "—", availability: "when-present", kind: "measured" },
  { name: "agentPreset", unit: "label", source: "agent-preset/selected (flat or data) > session header (flat or data.header.config)", window: "the session", aggregation: "—", availability: "when-present", kind: "measured" },
  { name: "workspace", unit: "path", source: "explicit session workspace > cwd > decoded workspace bucket directory", window: "the session", aggregation: "—", availability: "when-present", kind: "measured" },
  { name: "parentSessionId", unit: "session id", source: "subagent/catalog.childId in the parent's log", window: "the delegated session", aggregation: "one link, unavailable when no parent log mentions it", availability: "when-present", kind: "derived" },
  { name: "compactionCount", unit: "count", source: "compaction/start; automatic vs manual from sourceCommandId presence", window: "whole session", aggregation: "count by trigger", availability: "when-present", kind: "measured" },
  { name: "compactionUsage", unit: "tokens", source: "compaction/summary.usage (the summariser's own request)", window: "per compaction", aggregation: "sum; counted separately from assistant/message usage", availability: "when-present", kind: "measured" },
  { name: "compactionDurationMs", unit: "ms", source: "compaction/start -> compaction/summary", window: "per compaction", aggregation: "sum", availability: "when-present", kind: "derived" },
  { name: "compactionShadowedTokens", unit: "tokens", source: "compaction/summary and compaction/prune shadowedTokenCount", window: "per compaction", aggregation: "sum", availability: "when-present", kind: "measured" },
];

export const METRIC_NAMES = new Set(METRICS.map((m) => m.name));

/** Markdown table of the contract, used by the README and by `--contract`. */
export function contractTable() {
  const rows = ["| metric | unit | source | window | aggregation | availability | kind |", "|---|---|---|---|---|---|---|"];
  for (const m of METRICS) {
    rows.push(`| \`${m.name}\` | ${m.unit} | ${m.source} | ${m.window} | ${m.aggregation} | ${m.availability} | ${m.kind} |`);
  }
  return rows.join("\n");
}
