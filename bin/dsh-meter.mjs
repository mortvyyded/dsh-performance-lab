#!/usr/bin/env node
/**
 * dsh-meter — one entry point for every DSH measurement.
 *
 * Subcommands:
 *   session <dir|prefix>        one run: clocks, model, tools, Studio, context
 *   group [dirs...]             several runs: per-session rows, medians, min/max
 *   ab --a <spec> --b <spec>    two arms side by side, with deltas
 *   studio <dir|prefix>         Roblox Studio round trips only
 *   surface <dir|prefix>        tool surface: counts, chars, groups, catalogs
 *   context <dir|prefix>        start-of-session context, compactions, prompt growth
 *   contract                    the metric contract table
 *
 * Common options: --json <file>, --md <file>, --root <sessions root>,
 *                 --max-span <minutes>, --limit N, --since YYYY-MM-DD, --after ISO.
 *
 * The measuring kernel is `src/measure.mjs` and is not rewritten here.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { analyseSession, aggregate, setMaxSpanMs, setExcludeOverSpan, findSessionFiles, defaultSessionsDir } from "../src/measure.mjs";
import { loadSession, listSessionDirs, resolveSessionDir, assertNodeVersion } from "../src/lib/logread.mjs";
import { contractTable } from "../src/lib/contract.mjs";
import { surfaceOf } from "../src/lib/surface.mjs";
import { studioOf, setGapCapMs, DEFAULT_GAP_CAP_MS } from "../src/lib/studio.mjs";
import { contextOf } from "../src/lib/context.mjs";
import { ptcOf } from "../src/lib/ptc.mjs";
import { metaOf, linkChildren } from "../src/lib/meta.mjs";
import { envelope, table, kv, writeOutputs, secs, int, pct, round, spread, abTable } from "../src/lib/report.mjs";

const USAGE = `usage: dsh-meter.mjs <command> [options]

commands
  session <dir|prefix>        one session
  group [dirs...]             several sessions
  ab --a <spec> --b <spec>    two arms
  studio <dir|prefix>         Roblox Studio round trips only
  surface <dir|prefix>        tool surface only
  context <dir|prefix>        start context and compactions
  ptc <dir|prefix>            PTC container: nesting, leaves, parallel calls
  contract                    metric contract table

options
  --json <file>   write the JSON envelope
  --md <file>     write the Markdown report
  --root <dir>    sessions root (default ~/.dsh/sessions)
  --max-span <m>  longest believable step/tool span, minutes (default 10)
  --exclude-over-span  legacy: drop spans longer than --max-span from the sums
                  (off by default; without it a long span is listed and counted)
  --gap-cap <s>   cap for the deprecated thinkingBetweenCalls heuristics (default 120 s);
                  the uncapped gap decomposition never uses it
  --limit N       newest N sessions for group
  --since DATE    sessions modified since YYYY-MM-DD (group)
  --after ISO     sessions modified after an ISO timestamp (group)
  --quality <f>   JSON map {sessionDirPrefix: score} for ab, external quality
`;

function parseArgs(argv) {
  const options = { json: null, md: null, root: null, maxSpan: null, excludeOverSpan: false, limit: null, since: null, after: null, quality: null, gapCap: null, a: [], b: [], dirs: [], command: null, positionals: [] };
  const take = (i, flag) => {
    const value = argv[i];
    if (value === undefined || value.startsWith("--")) throw new Error(`${flag} needs a value`);
    return value;
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) {
      if (!options.command) options.command = arg;
      else options.positionals.push(arg);
      continue;
    }
    switch (arg) {
      case "--json": options.json = take(++i, arg); break;
      case "--md": options.md = take(++i, arg); break;
      case "--root": options.root = take(++i, arg); break;
      case "--max-span": options.maxSpan = Number(take(++i, arg)); break;
      case "--exclude-over-span": options.excludeOverSpan = true; break;
      case "--gap-cap": options.gapCap = Number(take(++i, arg)); break;
      case "--limit": options.limit = Number(take(++i, arg)); break;
      case "--since": options.since = take(++i, arg); break;
      case "--after": options.after = take(++i, arg); break;
      case "--quality": options.quality = take(++i, arg); break;
      case "--a": options.a.push(...take(++i, arg).split(",").filter(Boolean)); break;
      case "--b": options.b.push(...take(++i, arg).split(",").filter(Boolean)); break;
      case "--help": case "-h": options.command = "help"; break;
      default: throw new Error(`unknown option ${arg}`);
    }
  }
  return options;
}

function applyMaxSpan(options) {
  if (options.maxSpan === null) return;
  if (!Number.isFinite(options.maxSpan) || options.maxSpan <= 0) throw new Error("--max-span takes minutes, e.g. --max-span 30");
  setMaxSpanMs(options.maxSpan * 60_000);
}

/**
 * The gap cap only feeds the deprecated `thinkingBetweenCallsMs` heuristic: the
 * uncapped `gapBetweenCallsMs` and its decomposition never depend on it.
 */
function applyGapCap(options) {
  if (options.gapCap === null) return;
  if (!Number.isFinite(options.gapCap) || options.gapCap < 0) throw new Error("--gap-cap takes seconds, e.g. --gap-cap 120");
  setGapCapMs(options.gapCap * 1000);
}

/** One session with every sub-report attached. */
function inspect(spec, options, parentSessionId = null) {
  const session = loadSession(spec, { root: options.root ?? defaultSessionsDir() });
  const analysis = analyseSession(session.events);
  const metrics = aggregate([analysis]);
  const ptc = ptcOf(session.events);
  return {
    analysis,
    name: session.name,
    dir: session.dir,
    role: session.role,
    depth: session.depth,
    modelKey: session.modelKey,
    agentPreset: session.agentPreset,
    presetSource: session.presetSource,
    presetConflict: session.presetConflict,
    workspace: session.workspace,
    workspaceSource: session.workspaceSource,
    roleSource: session.roleSource,
    seedEndAt: session.seedEndAt,
    status: analysis.status,
    startedAt: session.startedAt,
    endedAt: session.endedAt,
    events: session.events.length,
    // Child ids only, so a group run can link parents without keeping every log in memory.
    childIds: session.events.filter((e) => e.type === "subagent/catalog").map((e) => e.data?.childId).filter((id) => typeof id === "string"),
    calls: session.events.filter((e) => e.type === "tool/call").length,
    files: session.files.length,
    badLines: session.badLines,
    duplicates: session.duplicates,
    warnings: session.warnings,
    metrics,
    studio: studioOf(session.events),
    ptc,
    meta: metaOf(session, session.events, { executor: ptc.executor, parentSessionId }),
    surface: surfaceOf(session.events),
    context: contextOf(session.events),
    eventsRaw: session.events,
  };
}

/** One compact row per session, for `group` and `ab`. */
function row(session) {
  const m = session.metrics;
  const s = session.studio;
  const p = session.ptc ?? {};
  const meta = session.meta ?? {};
  return {
    session: session.name,
    role: session.role,
    model: session.modelKey,
    grossMs: m.grossMs,
    coveredMs: m.coveredMs,
    activeMs: m.activeMs,
    waitOnlyMs: m.waitOnlyMs,
    unattributedMs: m.unattributedMs,
    modelMs: m.modelMs,
    reasoningMs: m.reasoningMs,
    toolSumMs: m.toolMs,
    steps: m.steps,
    calls: session.calls,
    outputTokens: m.tokens.output,
    uncachedInput: m.tokens.input,
    cachedInput: m.tokens.cacheRead,
    startingContext: session.context.startingContextTokens,
    // P2: characters, never tokens.
    reasoningChars: m.chars?.reasoningChars ?? 0,
    answerChars: m.chars?.answerChars ?? 0,
    toolArgsChars: m.chars?.toolArgsChars ?? 0,
    // P3: gap decomposition, uncapped; thinkingBetweenCallsMs stays for old runs.
    gapBetweenCallsMs: s.gapBetweenCallsMs ?? null,
    modelMsBetweenCalls: s.modelMsBetweenCalls ?? 0,
    reasoningMsBetweenCalls: s.reasoningMsBetweenCalls ?? 0,
    otherToolMsBetweenCalls: s.otherToolMsBetweenCalls ?? 0,
    waitMsBetweenCalls: s.waitMsBetweenCalls ?? 0,
    unattributedMsBetweenCalls: s.unattributedMsBetweenCalls ?? 0,
    thinkingBetweenCallsMs: s.thinkingBetweenCallsMs,
    // P1: executor and PTC container vs leaves.
    executor: p.executor ?? "unavailable",
    runCodeCalls: p.runCodeCalls ?? 0,
    ptcNestedCalls: p.nestedToolCalls ?? 0,
    ptcLeafCalls: p.leafToolCalls ?? 0,
    ptcContainerMs: p.containerMs ?? 0,
    ptcLeafUnionMs: p.leafUnionMs ?? 0,
    ptcParallelPairs: p.parallelPairs ?? 0,
    ptcErrors: p.errors ?? 0,
    // P4: metadata and compactions.
    // The preset the session actually ran, from `agent-preset/selected` first.
    agentPreset: session.agentPreset ?? meta.agentPreset ?? null,
    presetSource: session.presetSource ?? null,
    presetConflict: session.presetConflict ? `${session.presetConflict.header} | ${session.presetConflict.selected}` : null,
    // Workspace identity, and where it came from (request header or session header).
    workspace: session.workspace ?? null,
    workspaceSource: session.workspaceSource ?? null,
    roleSource: session.roleSource ?? null,
    status: m.status ?? null,
    // Full counters first, then what the detailed list can show (MET-R08).
    longSpans: m.longSpansTotal ?? m.longSpans?.length ?? 0,
    longSpansListed: m.longSpansListed ?? m.longSpans?.length ?? 0,
    longSpansTruncated: m.longSpansTruncated ?? false,
    unfinishedSteps: m.unfinished?.steps ?? 0,
    unfinishedTurns: m.unfinished?.turns ?? 0,
    unfinishedOpen: m.unfinished?.openTotal ?? m.unfinished?.open?.length ?? 0,
    unpairedResults: m.unpaired?.results ?? 0,
    unpairedMessages: m.unpaired?.messages ?? 0,
    pairViolations: m.unpaired?.stepMismatch ?? 0,
    unpairedSettlements: m.unpaired?.settlements ?? 0,
    invalidSpans: m.invalidSpansTotal ?? m.invalidSpans?.length ?? 0,
    // Time balance and the model split.
    insideTurnMs: m.insideTurnMs ?? null,
    turnOnlyMs: m.turnOnlyMs ?? null,
    overhangMs: m.overhangMs ?? 0,
    grossCoveredGapMs: m.attribution?.grossCoveredGapMs ?? null,
    unconfirmedBlockMs: m.unconfirmed?.blockMs ?? 0,
    unconfirmedMessages: m.unconfirmed?.messages ?? 0,
    syntheticSeedTurns: (m.unfinished?.open ?? []).filter((o) => o.closedBy === "session/end-seed").length,
    streamMedianMs: m.streamMs?.median ?? null,
    finalizeMedianMs: m.finalizeMs?.median ?? null,
    modelWorkMedianMs: m.modelWorkMs?.median ?? null,
    decodeTokensPerSec: m.decodeTokensPerSec ?? null,
    files: session.files,
    provider: meta.provider ?? null,
    reasoningEffort: meta.reasoningEffort ?? null,
    parentSessionId: meta.parentSessionId ?? null,
    compactions: meta.compaction?.count ?? 0,
    compactionsAutomatic: meta.compaction?.automatic ?? 0,
    compactionInputTokens: meta.compaction?.usage?.inputTokens ?? 0,
    compactionOutputTokens: meta.compaction?.usage?.outputTokens ?? 0,
    compactionShadowedTokens: meta.compaction?.shadowedTokens ?? 0,
    compactionMs: meta.compaction?.durationMs ?? 0,
    studioCalls: s.calls,
    studioToolSumMs: s.toolSumMs,
    studioE2eMs: s.e2eMs,
    surfaceTools: session.surface.tools,
    surfaceChars: session.surface.chars,
    // Kept for old runs; with the default policy this is 0 and long spans are
    // listed in `longSpans` instead of silently disappearing.
    excluded: m.excluded.steps + m.excluded.toolPairs,
  };
}

function flattenMetrics(m) {
  return [
    ["sessions", m.sessions],
    ["turns", m.turns],
    ["steps", m.steps],
    ["gross (turn spans)", secs(m.grossMs)],
    ["covered (union)", secs(m.coveredMs)],
    ["wait only", secs(m.waitOnlyMs)],
    ["active", secs(m.activeMs)],
    ["unattributed (legacy: max(0, gross-covered))", secs(m.unattributedMs)],
    ["gross-covered gap (signed)", secs(m.attribution?.grossCoveredGapMs)],
    ["model", secs(m.modelMs)],
    ["reasoning blocks", secs(m.reasoningMs)],
    ["answer blocks", secs(m.textMs)],
    ["tool args blocks", secs(m.toolArgsMs)],
    ["tool time (sum)", secs(m.toolMs)],
    ["duplication (sum - covered)", secs(m.duplicationMs)],
    ["TTFT median", secs(m.ttftMs.median)],
    ["stream median", secs(m.streamMs?.median)],
    ["finalize median", secs(m.finalizeMs?.median)],
    ["model work median", secs(m.modelWorkMs?.median)],
    ["decode tok/s (stream sample)", m.decodeTokensPerSec === null ? "unavailable" : `${m.decodeTokensPerSec}`],
    ["output tokens", int(m.tokens.output)],
    ["uncached input", int(m.tokens.input)],
    ["cached input", int(m.tokens.cacheRead)],
    ["cache hit", pct(m.tokens.cacheHitRatio)],
    ["inside turns", secs(m.insideTurnMs)],
    ["turn only", secs(m.turnOnlyMs)],
    ["overhang (outside turns)", secs(m.overhangMs)],
    ["unconfirmed block time (mismatched messages)", secs(m.unconfirmed?.blockMs ?? 0)],
    ["synthetic turn closures (end-seed)", (m.unfinished?.open ?? []).filter((o) => o.closedBy === "session/end-seed").length],
    // Totals stay exact; the detailed list is capped and says so explicitly.
    ["long spans (kept)", m.longSpansTotal ?? m.longSpans?.length ?? 0],
    ["long spans listed", `${m.longSpansListed ?? 0} of ${m.longSpansTotal ?? 0}`],
    ["invalid spans", m.invalidSpansTotal ?? m.invalidSpans?.length ?? 0],
    ["invalid spans listed", `${m.invalidSpansListed ?? 0} of ${m.invalidSpansTotal ?? 0}`],
    ["unpaired results / messages / settlements", `${m.unpaired?.results ?? 0} / ${m.unpaired?.messages ?? 0} / ${m.unpaired?.settlements ?? 0}`],
    ["step id mismatches", `${m.unpaired?.stepMismatch ?? 0}`],
    ["unfinished steps / tools / turns", `${m.unfinished?.steps ?? 0} / ${m.unfinished?.tools ?? 0} / ${m.unfinished?.turns ?? 0}`],
    ["unfinished open listed", `${m.unfinished?.openListed ?? 0} of ${m.unfinished?.openTotal ?? 0}`],
    ["excluded steps / pairs (legacy)", `${m.excluded.steps} / ${m.excluded.toolPairs}`],
  ];
}

/**
 * Prompt size per turn. Every turn is a row: a turn with no usage is printed as
 * `unavailable`, so a missing prompt size is visible instead of silently absent.
 */
function promptRows(b) {
  const byTurn = new Map((b?.promptByTurn ?? []).map((p) => [p.turn, p.promptTokens]));
  const total = Math.max(b?.turns ?? 0, byTurn.size);
  return Array.from({ length: total }, (_, i) => [i + 1, byTurn.get(i + 1) ?? "unavailable"]);
}

function sessionMd(session) {
  const m = session.metrics;
  const s = session.studio;
  const c = session.context;
  const ptc = session.ptc;
  const meta = session.meta;
  const lines = [
    `# ${session.name}`,
    "",
    `role ${session.role} · depth ${session.depth} · model ${session.modelKey} · preset ${session.agentPreset ?? "unavailable"}${session.presetSource ? ` (from ${session.presetSource})` : ""}`,
    `workspace ${session.workspace ?? "unavailable"}${session.workspaceSource ? ` (from ${session.workspaceSource})` : ""} · status ${m.status ?? "unknown"}`,
    `events ${session.events} in ${session.files} file(s) · duplicates dropped ${session.duplicates} · unparsed lines ${session.badLines}`,
    "",
    "## Clocks",
    kv(flattenMetrics(m)),
    "",
    "## Measurement integrity",
    kv([
      ["status", m.status ?? "unknown"],
      [
        "long spans kept",
        (m.longSpans ?? []).length === 0
          ? "none"
          : `${m.longSpansTotal ?? m.longSpans.length} total, ${m.longSpansListed ?? m.longSpans.length} listed${m.longSpansTruncated ? " (list truncated)" : ""}: ` +
            m.longSpans.map((x) => `${x.kind} ${x.label} ${secs(x.ms)} (over ${secs(x.thresholdMs)})`).join(" · "),
      ],
      [
        "invalid spans",
        (m.invalidSpans ?? []).length === 0
          ? "none"
          : m.invalidSpans.map((x) => `${x.kind} ${x.label ?? ""} ${x.ms === null ? "no clock" : secs(x.ms)}`).join(" · "),
      ],
      ["unpaired results / messages / settlements", `${m.unpaired?.results ?? 0} / ${m.unpaired?.messages ?? 0} / ${m.unpaired?.settlements ?? 0}`],
      ["step id mismatches", `${m.unpaired?.stepMismatch ?? 0}${(m.pairViolations ?? []).length > 0 ? ` (first: expected ${m.pairViolations[0].expected}, got ${m.pairViolations[0].got})` : ""}`],
      [
        "unconfirmed block time",
        `${secs(m.unconfirmed?.blockMs ?? 0)} from ${m.unconfirmed?.messages ?? 0} message(s) without a matching step; usage and characters are still counted`,
      ],
      ["gross-covered gap", `${secs(m.attribution?.grossCoveredGapMs)} (signed; legacy unattributed = ${secs(m.unattributedMs)})`],
      [
        "unfinished",
        `steps ${m.unfinished?.steps ?? 0} · tools ${m.unfinished?.tools ?? 0} · jobs ${m.unfinished?.jobs ?? 0} · turns ${m.unfinished?.turns ?? 0} (${secs(m.unfinished?.ms ?? 0)} open; synthetic seed closures ${(m.unfinished?.open ?? []).filter((o) => o.closedBy === "session/end-seed").length})`,
      ],
      ["open items", (m.unfinished?.open ?? []).length === 0 ? "none" : m.unfinished.open.map((x) => `${x.label} age ${secs(x.ms)}`).join(" · ")],
    ]),
    "",
    "## Roblox Studio",
    kv([
      ["calls", int(s.calls)],
      ["tool sum", secs(s.toolSumMs)],
      ["tool union", secs(s.toolUnionMs)],
      ["end-to-end", secs(s.e2eMs)],
      ["gaps between calls", secs(s.gapBetweenCallsMs)],
      ["  model", secs(s.modelMsBetweenCalls)],
      ["  reasoning blocks", secs(s.reasoningMsBetweenCalls)],
      ["  other tools", secs(s.otherToolMsBetweenCalls)],
      ["  waits", secs(s.waitMsBetweenCalls)],
      ["  unattributed", secs(s.unattributedMsBetweenCalls)],
      ["thinking between calls (deprecated)", `${secs(s.thinkingBetweenCallsMs)} (${s.thinkingGaps} gaps under the ${s.gapCapMs / 1000}s cap)`],
      ["idle between calls (deprecated)", `${secs(s.idleBetweenCallsMs)} (${s.idleGaps} gaps over the cap)`],
      ["repeated call kinds", int(s.repeatedCallKinds)],
      ["unfinished calls", int(s.openCalls)],
    ]),
    "",
    "## Executor and PTC",
    kv([
      ["executor", ptc.executor + " (" + ptc.executorSource + ")"],
      ["model tool calls", int(ptc.modelToolCalls)],
      ["run_code containers", int(ptc.runCodeCalls)],
      ["nested tool calls", int(ptc.nestedToolCalls)],
      ["leaf operations", int(ptc.leafToolCalls)],
      ["max depth", int(ptc.maxDepth)],
      ["depth histogram", ptc.depths.map((d) => `${d.depth}:${d.count}`).join(" ") || "none"],
      ["parallel sibling pairs", int(ptc.parallelPairs)],
      ["errors / unfinished", `${ptc.errors} / ${ptc.unfinished}`],
      ["container time", secs(ptc.containerMs) + " (never added to leaf time)"],
      ["leaf sum", secs(ptc.leafToolSumMs)],
      ["leaf union", secs(ptc.leafUnionMs)],
      ["args / result chars", `${int(ptc.argsChars)} / ${int(ptc.resultChars)}`],
    ]),
    "",
    "## Metadata",
    kv([
      ["provider / model / effort", `${meta.provider ?? "unavailable"} / ${meta.model ?? "unavailable"} / ${meta.reasoningEffort ?? "unavailable"}`],
      ["agent preset", meta.agentPreset ?? "unavailable"],
      ["parent session", meta.parentSessionId ?? "unavailable"],
      ["compactions", `${meta.compaction.count} (${meta.compaction.automatic} automatic, ${meta.compaction.manual} manual)`],
      ["compaction time", secs(meta.compaction.durationMs)],
      ["compaction usage", `${int(meta.compaction.usage.inputTokens)} in / ${int(meta.compaction.usage.cacheReadTokens)} cached / ${int(meta.compaction.usage.outputTokens)} out`],
      ["compaction shadowed tokens", int(meta.compaction.shadowedTokens)],
      ["unavailable fields", meta.unavailable.join(", ") || "none"],
    ]),
    "",
    "## Characters (not tokens)",
    kv([
      ["reasoning chars", int(m.chars?.reasoningChars ?? 0)],
      ["answer chars", int(m.chars?.answerChars ?? 0)],
      ["tool-args chars", int(m.chars?.toolArgsChars ?? 0)],
      ["chars taken from final blocks", int(m.chars?.charsFromContent ?? 0)],
      ["chars per output token (all blocks)", m.chars?.charsPerOutputToken ?? "unavailable"],
      ["answer chars per output token", m.chars?.answerCharsPerOutputToken ?? "unavailable"],
    ]),
    "",
    "## Context",
    kv([
      ["starting context", `${int(c.startingContextTokens)} tokens`],
      ["surface", `${int(c.surface.tools)} tools / ${int(c.surface.chars)} chars (≈${int(c.surface.tokensEstimated)} tokens, estimated)`],
      ["compactions (native)", int(c.budget?.nativeCompactions)],
      ["acp folds", int(c.budget?.acpCompressions)],
      ["prompt peak", int(c.budget?.promptPeak)],
      ["project rules blocks", int(c.instructions.projectRulesBlocks)],
      ["project rules chars", int(c.instructions.projectRulesChars)],
      ["AGENTS.md blocks", int(c.instructions.agentsMdBlocks)],
      ["AGENTS.md chars", int(c.instructions.agentsMdChars)],
    ]),
    "",
    "### Prompt by turn",
    "",
    table(["turn", "prompt tokens"], promptRows(c.budget)),
  ];
  if (s.detail.length) {
    lines.push("", "## Studio calls", "", table(["step", "tool", "ms", "args ch", "result ch"], s.detail.map((d) => [d.step ?? "unavailable", d.name, d.ms, d.argsChars, d.resultChars])));
  }
  if (session.warnings.length) lines.push("", "## Log warnings", ...session.warnings.map((w) => `- ${w}`));
  if (m.excludedSpans.length) lines.push("", "## Excluded spans", ...m.excludedSpans.map((x) => `- ${x.kind}: ${secs(x.ms)} (${x.reason ?? "outside the valid window"})`));
  return lines.join("\n");
}

function ptcMd(session) {
  const p = session.ptc;
  return [
    `# ptc — ${session.name}`,
    "",
    kv([
      ["executor", `${p.executor} (${p.executorSource})`],
      ["model tool calls", int(p.modelToolCalls)],
      ["run_code containers", int(p.runCodeCalls)],
      ["nested tool calls", int(p.nestedToolCalls)],
      ["leaf operations", int(p.leafToolCalls)],
      ["max depth", int(p.maxDepth)],
      ["depth histogram", p.depths.map((d) => `${d.depth}:${d.count}`).join(" ") || "none"],
      ["parallel sibling pairs", int(p.parallelPairs)],
      ["errors / unfinished", `${p.errors} / ${p.unfinished}`],
      ["container time", secs(p.containerMs)],
      ["container union", secs(p.containerUnionMs)],
      ["leaf sum", secs(p.leafToolSumMs)],
      ["leaf union", secs(p.leafUnionMs)],
      ["args / result chars", `${int(p.argsChars)} / ${int(p.resultChars)}`],
      ["additivity", p.additivity],
    ]),
    "",
    "## By tool",
    "",
    table(["tool", "calls"], Object.entries(p.byName).map(([name, n]) => [name, n])),
  ].join("\n");
}

function groupMd(rows, agg) {
  // Last path segment of the workspace: the full cwd is unreadably long in a
  // table, and the segment is what tells one workspace from another.
  const ws = (p) => {
    if (!p) return "unavailable";
    const parts = String(p).split(/[\\/]+/u).filter(Boolean);
    return parts[parts.length - 1] ?? p;
  };
  const cols = ["session", "workspace", "role", "preset", "executor", "gross", "model", "tool sum", "gap unattrib", "long", "unfinished", "out tok"];
  const body = rows.map((r) => [
    r.session,
    ws(r.workspace),
    r.role,
    r.agentPreset ?? "unavailable",
    r.executor,
    secs(r.grossMs),
    secs(r.modelMs),
    secs(r.toolSumMs),
    secs(r.unattributedMsBetweenCalls),
    r.longSpans,
    r.unfinishedSteps + r.unfinishedTurns,
    r.outputTokens,
  ]);
  // Median/min/max formatted in the metric's own unit: milliseconds are clocks,
  // characters and tokens are counts and must not be printed as "0.0s".
  const stat = (key, label, unit = "ms") => {
    const s = spread(rows.map((r) => r[key]));
    const fmt = unit === "ms" ? secs : int;
    return [label, s.n, fmt(s.median), fmt(s.min), fmt(s.max)];
  };
  return [
    `# group`,
    "",
    `sessions ${agg.sessions} · steps ${agg.steps} · gross ${secs(agg.grossMs)} · output ${int(agg.tokens.output)} tokens`,
    "",
    table(cols, body),
    "",
    "## Medians",
    "",
    table(["metric", "n", "median", "min", "max"], [
      stat("grossMs", "gross"),
      stat("coveredMs", "covered"),
      stat("modelMs", "model"),
      stat("reasoningMs", "reasoning"),
      stat("toolSumMs", "tool sum"),
      stat("studioToolSumMs", "studio tool sum"),
      stat("studioE2eMs", "studio e2e"),
      stat("ptcContainerMs", "ptc container"),
      stat("ptcLeafUnionMs", "ptc leaf union"),
      stat("gapBetweenCallsMs", "gaps between calls"),
      stat("unattributedMsBetweenCalls", "gaps unattributed"),
      stat("reasoningChars", "reasoning chars", "count"),
      stat("compactionInputTokens", "compaction input", "count"),
      stat("compactions", "compactions", "count"),
      ["surface tools", ...(() => { const s = spread(rows.map((r) => r.surfaceTools)); return [s.n, int(s.median), int(s.min), int(s.max)]; })()],
      ["surface chars", ...(() => { const s = spread(rows.map((r) => r.surfaceChars)); return [s.n, int(s.median), int(s.min), int(s.max)]; })()],
    ]),
  ].join("\n");
}

function abPayload(aRows, bRows, options) {
  const metrics = [
    ["gross", "grossMs"], ["covered", "coveredMs"], ["model", "modelMs"], ["reasoning", "reasoningMs"],
    ["tool sum", "toolSumMs"], ["studio tool sum", "studioToolSumMs"], ["studio e2e", "studioE2eMs"],
    ["output tokens", "outputTokens"], ["uncached input", "uncachedInput"], ["cached input", "cachedInput"],
    ["starting context", "startingContext"], ["surface tools", "surfaceTools"], ["surface chars", "surfaceChars"],
    ["gaps between calls", "gapBetweenCallsMs"], ["gap unattributed", "unattributedMsBetweenCalls"],
    ["model in gaps", "modelMsBetweenCalls"], ["reasoning in gaps", "reasoningMsBetweenCalls"],
    ["reasoning chars", "reasoningChars"], ["answer chars", "answerChars"],
    ["ptc container", "ptcContainerMs"], ["ptc leaf union", "ptcLeafUnionMs"],
    ["ptc nested calls", "ptcNestedCalls"], ["run_code calls", "runCodeCalls"],
    ["compactions", "compactions"], ["compaction input", "compactionInputTokens"],
  ];
  const rows = metrics.map(([label, key]) => {
    const a = spread(aRows.map((r) => r[key]));
    const b = spread(bRows.map((r) => r[key]));
    const delta = a.median !== null && b.median !== null ? b.median - a.median : null;
    const deltaPct = delta !== null && a.median ? delta / a.median : null;
    const isMs = key.endsWith("Ms");
    const fmt = (v) => (v === null ? "unavailable" : isMs ? secs(v) : int(v));
    return { metric: label, a: fmt(a.median), b: fmt(b.median), delta: delta === null ? "unavailable" : isMs ? (delta >= 0 ? "+" : "") + secs(delta) : (delta >= 0 ? "+" : "") + int(delta), deltaPct: pct(deltaPct), aSpread: a, bSpread: b };
  });

  const warnings = [];
  const models = new Set([...aRows, ...bRows].map((r) => r.model));
  if (models.size > 1) warnings.push(`arms use different model/effort keys: ${[...models].join(", ")}`);
  const surfaces = new Set([...aRows, ...bRows].map((r) => r.surfaceTools));
  if (surfaces.size > 1) warnings.push(`arms offer different tool surfaces: ${[...surfaces].join(", ")} tools`);
  const executors = new Set([...aRows, ...bRows].map((r) => r.executor));
  if (executors.size > 1) warnings.push(`arms use different executors: ${[...executors].join(", ")} (observed from tool/ptc-* events, not from a preset name)`);
  if (aRows.length < 3 || bRows.length < 3) warnings.push("fewer than three observations per arm: no significance claim is possible");

  return { rows, warnings };
}

function abMd(aRows, bRows, payload, options) {
  const lines = [
    "# ab",
    "",
    `A: ${aRows.map((r) => r.session).join(", ")} (n=${aRows.length})`,
    `B: ${bRows.map((r) => r.session).join(", ")} (n=${bRows.length})`,
    "",
    abTable(payload.rows),
    "",
    "Medians are the aggregation; quality is an external score from the rubric and is never derived from time or tokens.",
  ];
  if (options.quality) {
    const quality = JSON.parse(fs.readFileSync(options.quality, "utf8").replace(/^\uFEFF/, ""));
    const pick = (r) => Object.entries(quality).find(([prefix]) => r.session.startsWith(prefix))?.[1] ?? "unavailable";
    lines.push("", table(["session", "arm", "quality (external)"], [...aRows.map((r) => [r.session, "A", pick(r)]), ...bRows.map((r) => [r.session, "B", pick(r)])]));
  }
  if (payload.warnings.length) lines.push("", "## Warnings", ...payload.warnings.map((w) => `- ${w}`));
  return lines.join("\n");
}

function surfaceMd(session) {
  const s = session.surface;
  return [
    `# surface — ${session.name}`,
    "",
    kv([
      ["tools", int(s.tools)],
      ["chars (serialised array)", int(s.chars)],
      ["tokens (estimated, chars/4)", int(s.surfaceTokensEstimated)],
      ["loaders", s.loaders.join(", ") || "none"],
      ["catalogs", s.catalogs.map((c) => `${c.server}: ${c.chars} chars / ${c.listed} listed`).join("; ") || "none"],
      ["dynamic additions", `${s.additions.count}${s.additions.names.length ? ": " + s.additions.names.join(", ") : ""}`],
    ]),
    "",
    "## Groups",
    "",
    table(["group", "tools", "chars", "calls"], s.groups.map((g) => [g.group, g.tools, g.chars, g.calls])),
    "",
    "## Largest schemas",
    "",
    table(["tool", "chars", "calls"], s.topBySize.map((t) => [t.name, t.chars, t.calls ?? 0])),
    "",
    "## Most called",
    "",
    table(["tool", "calls", "chars"], s.topByCalls.map((t) => [t.name, t.calls ?? 0, t.chars])),
  ].join("\n");
}

function contextMd(session) {
  const c = session.context;
  const b = c.budget;
  return [
    `# context — ${session.name}`,
    "",
    kv([
      ["starting context", `${int(c.startingContextTokens)} tokens`],
      ["first request uncached", int(c.firstRequest?.uncachedInputTokens)],
      ["first request cached", int(c.firstRequest?.cachedInputTokens)],
      ["tool surface", `${int(c.surface.tools)} tools / ${int(c.surface.chars)} chars`],
      ["system message chars", int(c.instructions.systemTextChars)],
      ["project rules blocks", int(c.instructions.projectRulesBlocks)],
      ["AGENTS.md instruction blocks", int(c.instructions.agentsMdBlocks)],
      ["native compactions", int(b?.nativeCompactions)],
      ["acp folds", int(b?.acpCompressions)],
      ["prompt first", int(b?.promptFirst)],
      ["prompt peak", int(b?.promptPeak)],
      ["prompt last", int(b?.promptLast)],
      ["requests with usage", int(b?.usageRequests)],
    ]),
    "",
    "## Prompt by turn",
    "",
    table(["turn", "prompt tokens"], promptRows(b)),
    "",
    "## Unavailable in this Harness",
    "",
    table(["metric", "why"], c.unavailable.map((u) => [u.metric, u.reason])),
    c.budgetError ? `\n**budget module error:** ${c.budgetError}` : "",
  ].join("\n");
}

function main(argv) {
  assertNodeVersion();
  const options = parseArgs(argv);
  const command = options.command;
  if (!command || command === "help") {
    process.stdout.write(USAGE);
    return command ? 0 : 2;
  }
  if (command === "contract") {
    process.stdout.write(contractTable() + "\n");
    if (options.md) writeOutputs({ schemaVersion: 1, command }, contractTable(), { md: options.md });
    return 0;
  }
  applyMaxSpan(options);
  applyGapCap(options);
  setExcludeOverSpan(options.excludeOverSpan === true);

  if (command === "session" || command === "studio" || command === "surface" || command === "context" || command === "ptc") {
    const spec = options.positionals[0];
    if (!spec) throw new Error(`${command} needs a session directory or name prefix`);
    const session = inspect(spec, options);
    const render = command === "studio" ? (s) => studioMd(s) : command === "surface" ? surfaceMd : command === "context" ? contextMd : command === "ptc" ? ptcMd : sessionMd;
    const md = render(session);
    process.stdout.write(md + "\n");
    const payload = envelope({
      command,
      scope: { session: session.name, dir: session.dir },
      sessions: command === "session"
        ? [{ ...row(session), metrics: session.metrics, studio: session.studio, ptc: session.ptc, meta: session.meta, context: session.context, surface: session.surface, warnings: session.warnings }]
        : [{ session: session.name, [command]: session[command === "context" ? "context" : command] }],
    });
    writeOutputs(payload, md, options);
    return 0;
  }

  if (command === "group" || command === "ab") {
    let specs = options.positionals;
    if (command === "ab") specs = [];
    const gather = (list) => list.map((spec) => inspect(spec, options));
    let sessions;
    if (command === "ab") {
      if (options.a.length === 0 || options.b.length === 0) throw new Error("ab needs --a and --b");
      const aSessions = gather(options.a);
      const bSessions = gather(options.b);
      const aRows = aSessions.map(row);
      const bRows = bSessions.map(row);
      const payload = abPayload(aRows, bRows, options);
      const md = abMd(aRows, bRows, payload, options);
      process.stdout.write(md + "\n");
      writeOutputs(envelope({ command, scope: { a: options.a, b: options.b }, sessions: [...aRows, ...bRows], extra: { arms: { a: aRows, b: bRows }, comparison: payload } }), md, options);
      return 0;
    }

    let dirs = specs.length ? specs : null;
    if (!dirs) {
      const root = options.root ?? defaultSessionsDir();
      let files = findSessionFiles(root);
      if (options.since) {
        const from = Date.parse(options.since + "T00:00:00Z");
        if (Number.isNaN(from)) throw new Error("bad --since date: " + options.since);
        files = files.filter((f) => f.mtime >= from);
      }
      if (options.after) {
        const from = Date.parse(options.after);
        if (Number.isNaN(from)) throw new Error("bad --after timestamp: " + options.after);
        files = files.filter((f) => f.mtime >= from);
      }
      // Group first, then apply --limit to SESSIONS: a recompressed session has
      // two files and used to consume two of the N slots (MET-R07).
      const byDir = new Map();
      for (const f of files) {
        const dir = path.dirname(f.file);
        if (!byDir.has(dir)) byDir.set(dir, []);
        byDir.get(dir).push(f);
      }
      dirs = [...byDir.keys()];
      if (options.limit) dirs = dirs.slice(-options.limit);
    }
    sessions = dirs.map((dir) => inspect(dir, options));
    // Parent links come from the parent's own `subagent/catalog`; a child no log
    // mentions stays `unavailable` instead of being guessed from its name.
    const links = linkChildren(sessions);
    for (const session of sessions) {
      const base = session.name.replace(/^session-/, "");
      const parent = links.get(base) ?? links.get(session.name) ?? null;
      if (parent) {
        session.meta.parentSessionId = parent;
        session.meta.fields.parentSessionId = { value: parent, source: "derived" };
        session.meta.fields.parentLinkSource = { value: "subagent/catalog.childId of the parent session", source: "derived" };
        session.meta.unavailable = session.meta.unavailable.filter((name) => name !== "parentSessionId" && name !== "parentLinkSource");
      }
    }
    const rows = sessions.map(row);
    const agg = aggregate(sessions.map((s) => s.analysis));
    const md = groupMd(rows, agg);
    process.stdout.write(md + "\n");
    writeOutputs(envelope({ command, scope: { dirs, limit: options.limit, since: options.since, after: options.after }, sessions: rows, aggregate: agg }), md, options);
    return 0;
  }

  throw new Error(`unknown command ${command}`);
}

function studioMd(session) {
  const s = session.studio;
  return [
    `# studio — ${session.name}`,
    "",
    kv([
      ["calls", int(s.calls)],
      ["tool sum", secs(s.toolSumMs)],
      ["tool union", secs(s.toolUnionMs)],
      ["end-to-end", secs(s.e2eMs)],
      ["gaps between calls", secs(s.gapBetweenCallsMs)],
      ["  model", secs(s.modelMsBetweenCalls)],
      ["  reasoning blocks", secs(s.reasoningMsBetweenCalls)],
      ["  other tools", secs(s.otherToolMsBetweenCalls)],
      ["  waits", secs(s.waitMsBetweenCalls)],
      ["  unattributed", secs(s.unattributedMsBetweenCalls)],
      ["thinking between calls (deprecated)", `${secs(s.thinkingBetweenCallsMs)} (${s.thinkingGaps} gaps under the ${s.gapCapMs / 1000}s cap)`],
      ["idle between calls (deprecated)", `${secs(s.idleBetweenCallsMs)} (${s.idleGaps} gaps over the cap)`],
      ["nested calls", int(s.nestedCalls)],
      ["args chars", int(s.argsChars)],
      ["result chars", int(s.resultChars)],
      ["repeated call kinds", int(s.repeatedCallKinds)],
      ["unfinished calls", int(s.openCalls)],
    ]),
    "",
    "## By tool",
    "",
    table(["tool", "calls"], Object.entries(s.byName).map(([name, n]) => [name, n])),
    "",
    "## Sequence",
    "",
    table(["step", "tool", "ms", "args ch", "result ch"], s.detail.map((d) => [d.step ?? "unavailable", d.name, d.ms, d.argsChars, d.resultChars])),
  ].join("\n");
}

const isEntryPoint = (() => {
  if (!process.argv[1]) return false;
  const self = () => {
    try {
      return pathToFileURL(fs.realpathSync(fileURLToPath(import.meta.url))).href;
    } catch {
      return import.meta.url;
    }
  };
  const invoked = () => {
    try {
      return pathToFileURL(fs.realpathSync(path.resolve(process.argv[1]))).href;
    } catch {
      return pathToFileURL(path.resolve(process.argv[1])).href;
    }
  };
  return self() === invoked();
})();

if (isEntryPoint) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`dsh-meter: ${error.message}\n`);
    process.exitCode = 2;
  }
}
