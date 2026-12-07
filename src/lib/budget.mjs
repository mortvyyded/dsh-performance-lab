/**
 * How much of a session's context window has been spent, and what the harness did
 * about it: native compactions, ACP folds, and the prompt size per turn.
 *
 * This is the narrow part of a larger internal budget script, kept because three
 * numbers here are not derivable anywhere else: the prompt size per turn, whether
 * a fold actually happened (as opposed to being attempted), and the cached share
 * of the prompt. The thresholds and verdicts of the original are gone: a public
 * tool has no business deciding when somebody's session should stop.
 */

/**
 * A successful fold is identified by the moment it was folded and the message
 * ranges it named, so the same fold reported by two results (a wrapper and the
 * client that called it) is counted once.
 */
const FOLD_OK =
  /\[Compressed [^\n]*?\d+ block\(s\)[^\n]*?\]\s*folded at (\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})/;
const FOLD_NOOP = /\[Compression no-op/i;
const FOLD_REFUSED = /\[Compression (?:refused|rejected|declined|skipped)/i;
const FOLD_FAILED = /\[Compression FAILED/i;

function foldKey(text, match) {
  const window = text.slice(match.index, match.index + 200);
  const ranges = (window.match(/\bm\d+[-\u2013\u2014]m\d+/g) ?? []).join(',');
  return `${match[1]}|${ranges}`;
}

/** Text of a tool result, whichever shape the log used. */
function resultText(data) {
  const content = data?.content ?? data?.message?.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block) => (typeof block === "string" ? block : block?.text ?? ""))
    .join("\n");
}

export function summarize(events) {
  const warnings = [];
  let turns = 0;
  let calls = 0;
  let nativeCompactions = 0;
  const acp = { ok: 0, noop: 0, refused: 0, failed: 0 };
  const foldKeys = new Set();
  let cachedTokens = 0;
  let uncachedTokens = 0;
  let usageRequests = 0;
  let foldSeen = false;
  let promptFirst = null;
  let promptLast = null;
  let promptPeak = null;

  /** @type {Map<number, number>} turn в†’ the largest prompt a request in that turn carried. */
  const promptByTurn = new Map();
  let turn = 0;

  for (const event of events) {
    if (event.type === "turn/start") {
      turns += 1;
      turn += 1;
      continue;
    }
    if (event.type === "tool/call") {
      calls += 1;
      continue;
    }
    if (event.type === "compaction/summary") {
      nativeCompactions += 1;
      continue;
    }
    if (event.type === "tool/result") {
      const text = resultText(event.data);
      if (!text) continue;
      if (FOLD_FAILED.test(text)) { acp.failed += 1; continue; }
      if (FOLD_NOOP.test(text)) { acp.noop += 1; continue; }
      if (FOLD_REFUSED.test(text)) { acp.refused += 1; continue; }
      const fold = FOLD_OK.exec(text);
      if (!fold) continue;
      foldSeen = true;
      const key = foldKey(text, fold);
      if (foldKeys.has(key)) continue;
      foldKeys.add(key);
      acp.ok += 1;
      continue;
    }
    if (event.type !== "assistant/message") continue;
    const usage = event.data?.usage;
    if (!usage || typeof usage.outputTokens !== "number") continue;
    usageRequests += 1;
    const cached = usage.cacheReadTokens ?? 0;
    const uncached = usage.inputTokens ?? 0;
    cachedTokens += cached;
    uncachedTokens += uncached;
    // Every request carries the prompt the provider read for it: the first one is
    // what the turn started from, later ones follow tool results. The per-turn row
    // keeps the largest of them, which is how the internal script read the growth.
    const prompt = cached + uncached;
    if (prompt <= 0) continue;
    if (promptFirst === null) promptFirst = prompt;
    promptLast = prompt;
    if (promptPeak === null || prompt > promptPeak) promptPeak = prompt;
    const seen = promptByTurn.get(turn) ?? 0;
    if (prompt > seen) promptByTurn.set(turn, prompt);
  }

  if (usageRequests === 0) warnings.push("no assistant usage found: prompt sizes are unavailable");
  if (acp.ok > 0) {
    warnings.push(
      "prompt sizes after a fold are post-compression numbers reported by the provider; they are not comparable with pre-fold sizes",
    );
  }
  if (promptByTurn.size !== turns && turns > 0) {
    warnings.push(`${turns} turn(s) but ${promptByTurn.size} turn(s) with usage`);
  }

  return {
    turns,
    calls,
    nativeCompactions,
    acpCompressions: acp.ok,
    acpCompressionNoops: acp.noop,
    acpCompressionRefused: acp.refused,
    acpCompressionFailed: acp.failed,
    promptFirst,
    promptLast,
    promptPeak,
    promptByTurn: [...promptByTurn.entries()].map(([index, tokens]) => ({ turn: index, promptTokens: tokens })),
    cachedTokens,
    uncachedTokens,
    usageRequests,
    promptUsageSource: foldSeen ? "post-acp" : "provider",
    warnings,
    verdict: null,
  };
}
