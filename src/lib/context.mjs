/**
 * Start-of-session context and compaction behaviour of one session.
 *
 * `startingContextTokens` is the first request the provider answered (`inputTokens`
 * + `cacheReadTokens`), which is the only measured definition: the size of the
 * system prompt plus the tool schemas plus the conversation at that moment.
 * Prompt growth, compactions and ACP folds come from `budget.mjs`, which already
 * owns those rules — this module only adapts its shape.
 */
import { summarize } from "./budget.mjs";
import { instructionTexts, surfaceOf, systemTexts } from "./surface.mjs";

/** The first provider request of the session, by the usage the response reports. */
export function firstUsage(events) {
  for (const event of events) {
    if (event.type !== "assistant/message") continue;
    const usage = event.data?.usage;
    if (!usage || typeof usage.outputTokens !== "number") continue;
    const input = usage.inputTokens ?? 0;
    const cached = usage.cacheReadTokens ?? 0;
    return {
      at: event.time ?? null,
      uncachedInputTokens: input,
      cachedInputTokens: cached,
      // The prompt the provider read: uncached + cached. `usage.totalTokens` is a
      // different number — it also counts the answer of that same request — so it
      // is kept beside it instead of replacing it.
      totalTokens: input + cached,
      loggedTotalTokens: typeof usage.totalTokens === "number" ? usage.totalTokens : null,
      outputTokens: usage.outputTokens ?? 0,
    };
  }
  return null;
}

export function contextOf(events) {
  const first = firstUsage(events);
  const surface = surfaceOf(events);
  const texts = systemTexts(events);
  const allTexts = instructionTexts(events);
  const instructions = {
    systemTextChars: texts.join("").length,
    textBlocks: texts.length,
    // Workspace instructions arrive as a `<system-reminder>` user message, so the
    // rule blocks are counted over both message kinds.
    projectRulesBlocks: allTexts.filter((t) => t.includes("Project rules")).length,
    projectRulesChars: allTexts.filter((t) => t.includes("Project rules")).reduce((sum, t) => sum + t.length, 0),
    agentsMdBlocks: allTexts.filter((t) => t.includes("Instructions from: AGENTS.md")).length,
    agentsMdChars: allTexts.filter((t) => t.includes("Instructions from: AGENTS.md")).reduce((sum, t) => sum + t.length, 0),
    instructionReminderChars: allTexts
      .filter((t) => t.includes("workspace instructions may be relevant"))
      .reduce((sum, t) => sum + t.length, 0),
    catalogBlocks: texts.filter((t) => t.startsWith("### On-demand tools from MCP server ")).length,
  };

  let budget = null;
  let budgetError = null;
  try {
    const m = summarize(events);
    budget = {
      turns: m.turns,
      calls: m.calls,
      nativeCompactions: m.nativeCompactions,
      acpCompressions: m.acpCompressions,
      acpCompressionNoops: m.acpCompressionNoops,
      acpCompressionRefused: m.acpCompressionRefused,
      acpCompressionFailed: m.acpCompressionFailed,
        promptFirst: m.promptFirst,
      promptLast: m.promptLast,
      promptPeak: m.promptPeak,
      promptByTurn: m.promptByTurn,
      cachedTokens: m.cachedTokens,
      uncachedTokens: m.uncachedTokens,
      usageRequests: m.usageRequests,
      warnings: m.warnings,
      verdict: m.verdict,
    };
  } catch (error) {
    budgetError = error.message;
  }

  return {
    startingContextTokens: first ? first.totalTokens : null,
    firstRequest: first,
    surface: { tools: surface.tools, chars: surface.chars, tokensEstimated: surface.surfaceTokensEstimated },
    instructions,
    budget,
    budgetError,
    unavailable: [
      { metric: "reasoningTokens", reason: "usage carries input/output/cache only; reasoning token counts are not logged" },
      { metric: "exactStartContextComposition", reason: "the request body is not logged; only tools and the system message are visible" },
    ],
  };
}
