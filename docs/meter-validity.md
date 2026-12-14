# Measurement validity

This note documents what the numbers mean and which confirmed defect classes were fixed in the
meter before the 0.1.2 release candidate. It is about the validity of numbers that were already
being printed, not about new features.

## The model in one place

A DeepSeek Harness session log is a list of events. The meter turns a few event pairs into
intervals and reports both sums and unions:

| quantity | definition |
|---|---|
| `grossMs` | `turn/start → turn/end` spans, summed. Time between turns belongs to no turn and is not in this number. |
| `coveredMs` | union of every model and tool span in the session, inside and outside turns. Parallel calls count once. |
| `insideTurnMs` | `turns ∩ (model ∪ tool)`. |
| `turnOnlyMs` | turns with no measured span inside them. `grossMs = insideTurnMs + turnOnlyMs`. |
| `overhangMs` | covered time outside every turn. `coveredMs = insideTurnMs + overhangMs`. |
| `unattributedMs` | **legacy**: `max(0, grossMs − coveredMs)`. Kept for old reports; when work overhangs a turn, `coveredMs > grossMs` and the field is `0` by construction. Read `attribution.grossCoveredGapMs` (signed) instead. |
| `duplicationMs` | `max(0, modelMs + toolSumMs − coveredMs)` — how much of the summed intervals overlap. |
| `status` | `complete`, `unfinished` or `empty`, derived from open turns, jobs and tool calls. |

`unpaired` counts `tool/call` without `tool/result`, steps without an assistant message and jobs
without a settlement. Tool calls and their results are paired by `callId`. `unfinished` lists open
items with an upper-bound `openMs`; that estimate is reported, never added to the sums.
`pairViolations` concerns model steps: it records a `step/start` and an `assistant/message` whose
explicit step numbers disagree.

## Confirmed defect classes and their fixes

The classes below were found by replaying archived logs, then by two independent review rounds
that re-derived them on minimal fixtures. Each row has a regression test or fixture in the public
tree.

### Silent loss and mixed meanings

| id | symptom | fix |
|---|---|---|
| M1 | a job longer than `--max-span` disappeared from `jobs` and from every sum, with no warning | `--max-span` is a **detector**: a long span is kept in all sums and listed in `longSpans` (`kind`, `ms`, `threshold`, `label`, plus `longSpansTotal`/`Listed`/`Truncated`). The old exclusion is available only through `--exclude-over-span`. |
| M2 | `modelMs` was one interval `step/start → assistant/message`, so provider silence read as model time; `reasoningMs` was a hidden subset | the step interval stays `modelMs` (it is real elapsed time) but is split into `ttftMs`, `streamMs`, `finalizeMs`, `modelWorkMs`, plus `modelStepMs` (median/p90) and `decodeTokensPerSec`; `reasoning` is shown as a share of measured block time. |
| M3 | a tool call without a result and a turn without an end produced no interval and no warning | `unpaired`, `unfinished` and `status` are reported in JSON, Markdown and the console. |
| M4 | `session/end-seed` and spliced sessions produced a gross span of about 21 hours | `grossMs` is the sum of turn intervals; `session/end-seed` is a resume boundary and does not extend a turn; open tails go to `unfinished`. |
| M5 | block times and TTFT of an excluded step leaked into derived metrics | blocks are absorbed only when the span itself is recorded. |

### Grouping, identity and reporting

| id | symptom | fix |
|---|---|---|
| N1 | a plain file and its `.zstd` twin were counted as two sessions; a session had no workspace | `collect()` groups files by session directory; each session carries `workspace` and `workspaceSource` (`session`, `cwd` or `unavailable`). |
| N2 | the preset came from a sticky header, not from the last `agent-preset/selected` event | priority: flat/last `agent-preset/selected`, then the flat header, then nested config; `presetSource` and `presetConflict` make a disagreement visible. |
| N3 | project instruction files were not accounted for | `instructions.agentsMdBlocks/Chars`, `projectRulesChars`, `instructionReminderChars`, `catalogBlocks`. |
| N4 | turns without usage data were silently skipped in the Markdown table | every turn in `1..turns` is printed; a missing one is `unavailable`. |
| N5 | medians and counters were printed as `0.0s` | units are explicit: milliseconds become seconds, counters stay integers; medians are interpolated. |
| N6 | JSONL and Zstandard copies were read twice, with a fragile dedupe key | dedupe key `type|time|seq|data`, per session directory; `files` and `duplicates` counters; multi-frame `.zstd` support. |
| N7 | `role` and `delegationDepth` were not read from a flat Session V4 header | flat `session` event is supported, nested headers still work, `roleSource` records where the value came from. |

### Second review round

An independent review (Node 22.16) reproduced ten further defects on minimal fixtures; each is
fixed and has a regression test:

| id | symptom | fix |
|---|---|---|
| R01 | `streamMs`, `finalizeMs`, `modelWorkMs` were computed but never reached JSON, Markdown or the contract | exported and documented, including `decodeTokensPerSec`. |
| R02 | a tool call inside a turn whose result arrived after `turn/end` broke the gross/covered balance | `insideTurnMs`, `turnOnlyMs`, `overhangMs` split the intervals; identities are asserted in tests. |
| R03 | after `session/end-seed`, an event extended the previous turn | seed closes open turns as `[start, seed]` and removes them from accounting. |
| R04 | `step/start step=1` was paired with `assistant step=2` | model steps pair only on matching explicit step ids, tool calls pair on `callId`; violations are collected in `pairViolations`. |
| R05 | identical `type/time/data` with different `seq` were deduplicated | dedupe key includes `seq`; verbatim copies still collapse. |
| R06 | workspace was derived from the session name; nested and flat presets were ignored | `workspaceOf` priority: explicit workspace, then `cwd`, then the bucket directory; preset and role from flat or nested headers. |
| R07 | `--limit` cut files before grouping | directories are grouped first, then limited. |
| R08 | 45 long, invalid or unfinished items became 40 in the report without a note | full counters plus `listed`/`truncated` and an explicit truncation note. |
| R09 | raw command lines appeared in `longSpans` through `job.label` | label is `job <kind>`; id and numeric fields are kept. |
| R10 | two absolute Windows links in a document broke the link test on other machines | portable relative links. |

### Third review round (edge cases)

| id | case | change |
|---|---|---|
| R02b | work that overhangs a turn masked a negative gap as `0` | `attribution.grossCoveredGapMs` is signed; the legacy field is labelled as legacy. |
| R03b | a seed closed an unfinished turn as complete | the interval is kept, the turn stays in `unfinished.open` with `closedBy: "session/end-seed"`, status is `unfinished`. |
| R04b | an assistant message from another step gave block time to a "completed" step | block time goes to `unconfirmedBlockMs`; usage and characters are still counted. |
| R05b | two flat `agent-preset/selected` events without `seq` collapsed into one | the dedupe key covers every top-level envelope field. |

## Compatibility

- Logs from the 0.2.x line (nested `data.header`, plain JSONL) and from 0.3.0-rc.1 (flat `session`
  header, multi-frame `.zstd`, `session/end-seed`) are read by the same code.
- `--exclude-over-span` reproduces the pre-fix numbers bit for bit, which is what makes the repair
  auditable and old reports comparable.
- The report schema stays at `schemaVersion` 1: every new field is additive. `unattributedMs`,
  `excludedSpans` and `excluded.*` keep their old meaning.

## Limits that remain, deliberately

1. `modelMs` still includes provider silence — that is real elapsed time. The split, not a
   substituted value, is what distinguishes generation from waiting.
2. Reasoning tokens are not written to the log: the meter counts block characters, not tokens.
3. Unfinished intervals are an upper bound (`openMs`) and never enter the sums.
4. `--gap-cap` affects only the legacy `thinkingBetweenCalls` heuristic; the gap decomposition is
   not capped.

How these claims were checked, including archived-log replays and what they do not prove, is in
[meter-verification.md](meter-verification.md).
