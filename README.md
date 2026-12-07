# dsh-meter

One command that answers "where did the time and the context go?" for a DeepSeek
Harness session, from the session log alone.

`dsh-meter` reads `session.v*.jsonl` (plain or `.zstd`) and reports the same
measurements the owner of this project uses for its own optimisation work: how much
wall-clock time was spent inside model steps, inside tools, and inside neither; how
large the prompt was at the start and how it grew; which tools were on the surface
and which were never called; whether a delegation actually ran, in which executor,
and how much of a `run_code` container was real work.

It has no dependencies, no network calls, and no opinion about your project: the
session log is the only input.

```
node bin/dsh-meter.mjs session ~/.dsh/sessions/<session-dir>
node bin/dsh-meter.mjs group  ~/.dsh/sessions --since 2026-12-01
node bin/dsh-meter.mjs ab     --a session-A --b session-B --root ~/.dsh/sessions
node bin/dsh-meter.mjs surface <session-dir>          # tool surface and its size
node bin/dsh-meter.mjs context <session-dir>          # prompt growth, compactions
node bin/dsh-meter.mjs studio  <session-dir>          # Roblox Studio round trips, gaps
node bin/dsh-meter.mjs ptc     <session-dir>          # run_code container accounting
node bin/dsh-meter.mjs contract                       # the metric contract itself
```

## Why one tool

The measurements that made the project's own optimisation cycle possible started as
27 throwaway scripts, each with its own idea of what "time in tools" meant: one
double-counted parallel calls, one reported a 127 524-second tool step because it
cut long spans, one counted a job row twice. They agreed on nothing, so their numbers
could not be compared — and a number that cannot be compared cannot be acted on.

`dsh-meter` makes the definitions explicit and testable. Every metric carries a
source, a window, an aggregation rule and a kind (`measured`, `derived`,
`estimated`). The contract is a JSON file, the CLI prints it, and a test fails if code
and contract drift apart.

## What it measures, in one table

| question | command | key numbers |
|---|---|---|
| where did the session spend wall-clock time? | `session` | `grossMs`, `coveredMs`, `modelMs`, `toolSumMs`, `unattributedMs` |
| is anything counted twice? | `session` | `duplicationMs`, `toolUnionMs` |
| how big was the prompt, and how did it grow? | `context` | `startingContextTokens`, `promptByTurn`, `promptPeak` |
| which tools were offered, which were used? | `surface` | `surfaceTools`, `surfaceChars`, `neverCalled`, groups |
| did a delegation change anything? | `ab` | per-side medians, model calls per turn, quality column |
| did the Roblox Studio round trip dominate? | `studio` | `e2eMs`, `toolSumMs`, `gapBetweenCallsMs`, `reasoningMsBetweenCalls` |
| was the `run_code` container honest? | `ptc` | `containerMs`, `leafToolSumMs`, `leafUnionMs`, `leafParallelPairs` |

`session`, `group` and `ab` aggregate; `surface`, `context`, `studio` and `ptc` look
inside one session. Every command accepts `--json <file>` for a report whose shape is
published in [`schema/report.schema.json`](schema/report.schema.json).

## Installing

There is nothing to install. The tool is a few ES modules and a CLI:

```bash
git clone <this repository>
cd dsh-meter
node --version   # 22.15 or newer: .zstd sessions need zlib.zstdDecompressSync
node bin/dsh-meter.mjs contract
```

`npm test` runs the fixture suite (56 checks) against synthetic logs in `fixtures/`
whose expected values are arithmetic done by hand, not by the meter.

## Honest limits

- **Reasoning tokens are unavailable.** The usage block of a provider response carries
  input, output and cache counts; no adapter logs a reasoning token count. Reasoning
  time and reasoning characters are measured. Reasoning tokens are not estimated here,
  because a wrong estimate is worse than a stated gap.
- **`surfaceTokens` is an estimate** (characters / 4) and is marked `estimated` wherever
  it appears. The measured number is `surfaceChars`.
- **A step is not a tool call.** In the reference sessions 63 model steps contained
  118 tool calls. Any "seconds per call" figure that divides by steps is wrong, and the
  tool does not produce one.
- **An empty `unattributedMs` is not "no overhead".** It is time inside a turn that no
  measured event covers: transport, queueing, a client that never reported.

## Research built on it

`research/` contains the studies this tool grew out of — tool-surface reduction,
reasoning effort, executors, Roblox Studio batching — each with its sample size, its
conditions and an explicit status: measured, functionally confirmed, computed,
negative, or untested. `benchmarks/` holds the reusable recipes and the synthetic task
set. `guides/` explains how to measure without fooling yourself.

## Status

Version 0.1.0, published for reading and reuse. The metric contract is versioned
(`schemaVersion: 1`) and changing a definition is a version bump, not an edit.

## License

Two licences, one per kind of material:

| material | licence | file |
|---|---|---|
| code: `bin/`, `src/`, `tests/`, `fixtures/`, `scripts/`, `schema/`, original code in `patches/` | MIT | [LICENSE](LICENSE) |
| written studies and guides: `research/`, `guides/`, prose of `README*` and `docs/` | CC BY 4.0 | [LICENSE-docs](LICENSE-docs) |
| third-party components (patched packages, MCP servers, models) | their own licences | [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) |

Copyright (c) 2026 mortvyyded. The patches in `patches/` are modifications of
MIT-licensed third-party code, published as diffs with their tests; the upstream
copyright notices are preserved in `THIRD_PARTY_NOTICES.md` and in each patch
README. Nothing in this repository is licensed on behalf of a third party.

The licence split is the recommended arrangement. It is applied here and stays
subject to the owner's final confirmation before the first public release.

Русская версия: [README.ru.md](README.ru.md).
