# The metric contract

A number is only useful if the next person computes it the same way. This file states
what each metric means, where it comes from and whether it is measured, derived or
estimated. The machine-readable copy is [`schema/metrics.contract.json`](../schema/metrics.contract.json);
`node bin/dsh-meter.mjs contract` prints the same table, and a test fails when code and
file disagree.

`kind` has exactly three values:

- **measured** — a timestamp or a counter that the log contains.
- **derived** — arithmetic over measured values, with the rule stated below.
- **estimated** — involves an assumption that can be wrong. Never quote an estimate as
  a measurement.

`availability` is `always` (every session), `when-present` (only if the log has it) or
`unavailable` (declared, never filled — so a consumer can tell "zero" from "unknown").

## Time

| metric | definition |
|---|---|
| `grossMs` | sum of `turn/start → turn/end`. Time between turns is not part of any turn and is not counted. |
| `coveredMs` | union of all model and tool spans in the session, inside and outside turns, computed per session, then summed. Parallel calls count once. Time outside every turn is the overhang. |
| `activeMs` | `coveredMs` minus time spent waiting on a human (`ask_user_question`, `wait_agent`). |
| `waitOnlyMs` | the part of `coveredMs` that is only waiting on a human. |
| `unattributedMs` | **LEGACY**: `max(0, grossMs − coveredMs)`. Kept so old reports and `--compare` stay readable. When a tool step starts inside a turn and ends after it, `coveredMs > grossMs` and this field is `0` by construction — it does not mean "everything attributed". Read `attribution.grossCoveredGapMs` instead. |
| `attribution.grossCoveredGapMs` | `grossMs − coveredMs`, **signed**. Negative exactly in the overhang case above; the report prints it next to the legacy field. |
| `insideTurnMs` | `union(turn spans) ∩ union(model and tool spans)`; `grossMs = insideTurnMs + turnOnlyMs`, `coveredMs = insideTurnMs + overhangMs`. |
| `overhangMs` | covered time outside every turn span (split by kind in `overhangByKind`), never dropped. |
| `turnOnlyMs` | turn spans with no measured span inside them. |
| `unconfirmedBlockMs` | wall time of `block-start → block-end` in assistant messages whose `turn:step` has no matching `step/start`. It is reported, **not** added to `reasoningMs`/`textMs`/`toolArgsMs`: those describe completed steps only. Usage and characters of such a message are still counted. |
| `syntheticSeedTurns` | count of turns closed by `session/end-seed`. The span `[turn/start, end-seed]` is kept in `grossMs`, but the closure is artificial and the turn stays in `unfinished.open` with `closedBy: "session/end-seed"` so the session reads `unfinished`, not `complete`. |
| `modelMs` | sum of `step/start → assistant/message`. |
| `reasoningMs`, `textMs`, `toolArgsMs` | parts of `modelMs` attributed to the block kinds of the same step. |
| `toolSumMs` | sum of `tool/call → tool/result` spans. Overlaps are counted once per call; a `job:*` row is visibility only and is never added again. |
| `toolUnionMs` | union of the same spans. This is the wall-clock view of tool time. |
| `duplicationMs` | `max(0, modelMs + toolSumMs − coveredMs)`: how much of the sum is overlapping. |
| `ttftMs` | first `block-start` of a step minus `step/start`, reported as median and p90. |
| `excludedSpans` | LEGACY mode only (`--exclude-over-span`): spans longer than `--max-span`, excluded from every sum. With the default policy a long span is **kept** in every sum and listed in `longSpans` (with `longSpansTotal`/`longSpansListed`/`longSpansTruncated`); `--max-span` is a detector, not a filter. |

A turn that never ends is closed at the last event time, and the session is flagged.
This is a fallback, not a measurement.

## Tokens

| metric | definition |
|---|---|
| `uncachedInputTokens` | `usage.inputTokens`. **Does not include the cache.** |
| `cachedInputTokens` | `usage.cacheReadTokens`. |
| `outputTokens` | `usage.outputTokens`. |
| `startingContextTokens` | first request the provider answered: `inputTokens + cacheReadTokens`. Not `usage.totalTokens`, which also counts that request's answer. |
| `reasoningTokens` | `unavailable`: no adapter logs it. Declared anyway so reports can say "unknown" instead of "0". |
| `surfaceTokens` | `estimated`: `surfaceChars / 4`. |

## The tool surface

| metric | definition |
|---|---|
| `surfaceTools` | number of tool schemas in the last `request/header`. |
| `surfaceChars` | `JSON.stringify(tools).length` for that header. This is the measured size. |
| `catalogChars` | characters of on-demand catalogue text (`### On-demand tools from MCP server …`). |
| `dynamicTools` | tools added at runtime by a `tool-addition` event. They are not in the header, so a header diff alone would miss them. |
| `groups` | tools grouped by prefix (`mcp__wincu__`, `studio_`, …), with count, characters and calls. |

## Characters

`reasoningChars`, `answerChars`, `toolArgsChars` count streamed text deltas, per block
kind. A block with deltas is never counted again from its final content. A block without
deltas falls back to the final content length, and the report records that the fallback
was used. Characters are not tokens; `charsPerOutputToken` is reported so a reader can
check the conversion instead of assuming 4.

## Prompt growth and compaction

`promptFirst`, `promptLast`, `promptPeak`, `promptByTurn` come from usage of the first
request of each turn. `nativeCompactions` counts `compaction/summary` events;
`acpCompression*` counts fold results by marker (success, no-op, refused, failed);
`shadowedTokens` sums `shadowedTokenCount`.

Compaction usage is reported separately and is **not** part of the turn that triggered
it: the summariser is its own request. Adding it to the session's output tokens would
double count nothing and hide the summariser's cost.

## Roblox Studio round trips (`studio`)

A tool name matching `^(studio_|roblox_)` is a Roblox Studio call. `e2eMs` is the span from
the first editor call to the last editor result — a sub-interval of `coveredMs`, not of
`grossMs`. The gaps between Studio calls decompose into:

| metric | definition |
|---|---|
| `reasoningMsBetweenCalls` | reasoning blocks of the model steps that fall inside the gaps |
| `modelMsBetweenCalls` | the rest of those model steps |
| `otherToolMsBetweenCalls` | non-Studio tool work inside the gaps |
| `waitMsBetweenCalls` | waiting on a human inside the gaps |
| `unattributedMsBetweenCalls` | the remainder |
| `gapsReconcile` | `gap − (the four parts)`. Must be zero. |
| `thinkingBetweenCallsMs`, `idleBetweenCallsMs` | deprecated. The first was misnamed (it included argument streaming) and used a 120-second cap; the second could not distinguish a human from a model. Kept only so old reports still parse. |

## Executor and containers (`ptc`)

`executor` is `ptc` when the log contains `tool/ptc-dispatch*` pairs, `native` when it
does not, and `ptc-unreported` when a container ran without dispatch events.

| metric | definition |
|---|---|
| `ptcContainerMs` | time of `run_code` calls |
| `ptcLeafToolSumMs` | sum of leaves; parallel leaves are counted once each |
| `ptcLeafUnionMs` | union of leaves: the wall-clock view |
| `ptcParallelPairs` | pairs of leaves that overlap in time |
| `orphanDispatches`, `unfinishedNodes` | dispatch pairs without a container, or nodes without a result |

## Aggregation rules that are easy to get wrong

1. Coverage is per session. Summed, never merged.
2. `toolSumMs` and `toolUnionMs` answer different questions; the report shows both.
3. A step is not a tool call. Never divide time by steps and call it per-call time.
4. A parent session and its delegation are separate sessions with separate usage. They
   are listed side by side and never added silently.
5. Percentages of independent optimisations do not add up. The contract has no metric
   that would encourage it.

## Versioning

`schemaVersion` is `1`. Changing a definition — not adding a metric — is a version bump,
and the changelog must say which numbers become incomparable with older reports.

## Prompt accounting in `context`

`promptFirst`, `promptLast`, `promptPeak` and `promptByTurn` are computed per provider
request from the response usage (`cacheReadTokens + inputTokens`), not per turn: a turn
can contain several requests, and `promptByTurn` keeps the largest one. Folds are counted
once per fold — the key is the `folded at` timestamp together with the `mNNNNN–mNNNNN`
ranges named in the same result — so a fold reported both by a wrapper and by the client
that called it does not become two folds.

These fields are budget bookkeeping, not part of the measurement contract: a change to
them does not bump `schemaVersion`.
