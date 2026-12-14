/**
 * Golden-value regression on the synthetic fixtures.
 *
 * Every expectation in `fixtures/manifest.json` was computed by hand from the
 * intervals declared in `scripts/generate-fixtures.mjs` — never by running the
 * meter. A failure here therefore means either the meter or the hand arithmetic
 * changed, and the two must be reconciled by a human before the number is
 * trusted.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyseSession, aggregate } from "../src/measure.mjs";
import { loadSession } from "../src/lib/logread.mjs";
import { studioOf } from "../src/lib/studio.mjs";
import { ptcOf } from "../src/lib/ptc.mjs";
import { metaOf } from "../src/lib/meta.mjs";
import { contextOf } from "../src/lib/context.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURES = path.join(ROOT, "fixtures");
const manifest = JSON.parse(fs.readFileSync(path.join(FIXTURES, "manifest.json"), "utf8"));

/** Everything a manifest expectation may name, computed once per scenario. */
function measured(dir) {
  const session = loadSession(path.join(FIXTURES, dir));
  const analysis = analyseSession(session.events);
  const agg = aggregate([analysis]);
  const ptc = ptcOf(session.events);
  const meta = metaOf(session, session.events, { executor: ptc.executor });
  const studio = studioOf(session.events);
  const context = contextOf(session.events);
  const jobRow = [...analysis.toolMsBy.entries()].find(([name]) => name.startsWith("job:"));
  return {
    role: session.role,
    depth: session.depth,
    modelKey: session.modelKey,
    badLines: session.badLines,
    duplicates: session.duplicates,
    grossMs: agg.grossMs,
    coveredMs: agg.coveredMs,
    activeMs: agg.activeMs,
    waitOnlyMs: agg.waitOnlyMs,
    unattributedMs: agg.unattributedMs,
    modelMsSum: agg.modelMs,
    toolSumMs: agg.toolMs,
    duplicationMs: agg.duplicationMs,
    jobRowMs: jobRow ? jobRow[1] : 0,
    outputTokens: agg.tokens.output,
    startingContextTokens: context.startingContextTokens,
    surfaceTools: context.surface.tools,
    ttftMedian: agg.ttftMs.median,
    catalogs: context.instructions.catalogBlocks,
    agentsMdBlocks: context.instructions.agentsMdBlocks,
    reasoningChars: agg.chars.reasoningChars,
    answerChars: agg.chars.answerChars,
    childIds: session.events.filter((e) => e.type === "subagent/catalog").map((e) => e.data?.childId).filter(Boolean),
    subagentLabel: meta.fields.subagentLabel.value,
    executor: ptc.executor,
    ptcRunCodeCalls: ptc.runCodeCalls,
    ptcNestedCalls: ptc.nestedToolCalls,
    ptcLeafCalls: ptc.leafToolCalls,
    ptcLeafSumMs: ptc.leafToolSumMs,
    ptcLeafUnionMs: ptc.leafUnionMs,
    ptcMaxDepth: ptc.maxDepth,
    ptcContainerMs: ptc.containerMs,
    studioE2eMs: studio.e2eMs,
    studioCalls: studio.calls,
    studioToolSumMs: studio.toolSumMs,
    gapBetweenCallsMs: studio.gapBetweenCallsMs,
    gapCount: studio.gapCount,
    reasoningMsBetweenCalls: studio.reasoningMsBetweenCalls,
    modelMsBetweenCalls: studio.modelMsBetweenCalls,
    unattributedMsBetweenCalls: studio.unattributedMsBetweenCalls,
    compactionCount: meta.compaction.count,
    compactionAutomatic: meta.compaction.automatic,
    compactionManual: meta.compaction.manual,
    compactionUsageInput: meta.compaction.usage.inputTokens,
    compactionShadowedTokens: meta.compaction.shadowedTokens,
    compactionDurationMs: meta.compaction.durationMs,
    excludedToolPairs: analysis.excluded.toolPairs,
    excludedSpanKind: analysis.excludedSpans[0]?.kind,
    excludedSpanMs: analysis.excludedSpans[0]?.ms,
    longSpanCount: analysis.longSpans.length,
    longSpanKind: analysis.longSpans[0]?.kind,
    longSpanMs: analysis.longSpans[0]?.ms,
    // Full counters next to the capped lists, so a truncated list is provable.
    longSpansTotal: agg.longSpansTotal,
    longSpansListed: agg.longSpansListed,
    longSpansTruncated: agg.longSpansTruncated,
    invalidSpansTotal: agg.invalidSpansTotal,
    invalidSpansListed: agg.invalidSpansListed,
    invalidSpansTruncated: agg.invalidSpansTruncated,
    unfinishedOpenTotal: agg.unfinished.openTotal,
    unfinishedOpenListed: agg.unfinished.openListed,
    unfinishedTools: analysis.unfinished.tools,
    unfinishedSteps: analysis.unfinished.steps,
    unfinishedTurns: analysis.unfinished.turns,
    syntheticSeedTurns: analysis.unfinished.open.filter((o) => o.closedBy === "session/end-seed").length,
    steps: analysis.steps,
    unpairedMessages: analysis.unpaired.messages,
    pairViolations: analysis.unpaired.stepMismatch,
    reasoningMs: agg.reasoningMs,
    unconfirmedBlockMs: agg.unconfirmed.blockMs,
    // Time balance: gross = insideTurn + turnOnly; covered = insideTurn + overhang.
    insideTurnMs: agg.insideTurnMs,
    turnOnlyMs: agg.turnOnlyMs,
    overhangMs: agg.overhangMs,
    overhangToolMs: agg.overhangByKind.tool,
    streamMsMedian: agg.streamMs.median,
    finalizeMsMedian: agg.finalizeMs.median,
    modelWorkMsMedian: agg.modelWorkMs.median,
    decodeTokensPerSec: agg.decodeTokensPerSec,
    // Not a metric: the usage carries no reasoning token field in any fixture,
    // which is exactly why `reasoningTokens` stays unavailable in the contract.
    reasoningTokensUnavailable: true,
  };
}

for (const scenario of manifest.scenarios) {
  test(`fixture ${scenario.dir}: ${scenario.purpose}`, () => {
    const values = measured(scenario.dir);
    for (const [key, expected] of Object.entries(scenario.expect)) {
      assert.ok(key in values, `fixture ${scenario.dir} expects "${key}", which the meter does not produce`);
      assert.deepEqual(values[key], expected, `${scenario.dir}: ${key}`);
    }
  });
}

test("fixtures match the generator: plain files byte for byte, the compressed one decompressed", async () => {
  const { execFileSync } = await import("node:child_process");
  // --check rewrites nothing and exits non-zero on drift. The .zstd fixture is
  // compared decompressed on purpose: zstd output depends on the zlib build Node
  // was linked with, so byte equality there would fail on a different Node minor.
  execFileSync(process.execPath, [path.join(ROOT, "scripts", "generate-fixtures.mjs"), "--check"], { stdio: "pipe" });
});

test("no fixture mentions a real user, host or private project", () => {
  // Tool names such as studio_exec and roblox_call are legitimate public data and stay verbatim.
  // What a fixture must never carry is a user path, a person, the game this tool grew out of,
  // or a real session/log identifier.
  const forbidden = [/C:\\\\Users/i, /mr_di/i, /Gunsmith/i, /my-test\.rbxl/i, /session-[0-9a-f]{8}-[0-9a-f]{4}/i];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (!entry.name.endsWith(".zstd")) {
        const text = fs.readFileSync(full, "utf8");
        for (const pattern of forbidden) {
          assert.equal(pattern.test(text), false, `${full} matches ${pattern}`);
        }
      }
    }
  };
  walk(FIXTURES);
});
