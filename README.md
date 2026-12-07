# dsh-meter

[![CI](https://github.com/mortvyyded/dsh-performance-lab/actions/workflows/ci.yml/badge.svg)](https://github.com/mortvyyded/dsh-performance-lab/actions/workflows/ci.yml)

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

## What it prints

This is the untrimmed head of `node bin/dsh-meter.mjs session fixtures/01-basic` — a
fourteen-event synthetic session in the style of the Harness log, not a real one:

```text
# 01-basic

role parent · depth 0 · model example-provider/example-model/high · preset unavailable
events 14 in 1 file(s) · duplicates dropped 0 · unparsed lines 0

## Clocks
| metric | value |
|---|---|
| turns | 1 |
| steps | 2 |
| gross (turn spans) | 6.00s |
| covered (union) | 4.50s |
| wait only | 0.00s |
| active | 4.50s |
| unattributed | 1.50s |
| model | 2.90s |
| tool time (sum) | 1.60s |
| duplication (sum - covered) | 0.00s |
| TTFT median | 0.05s |
| cache hit | 94.0% |
```

Sections follow for Roblox Studio round trips, executor and container accounting,
metadata, characters and context. `unavailable` is printed where a metric cannot be
computed, never `0`; `estimated` is printed where a number is arithmetic on characters.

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

## Quick start

There is nothing to install and no package to fetch: the tool is a few ES modules and a
CLI. Until the repository is published, clone it from wherever you got this copy.

```bash
git clone <repository-url> dsh-performance-lab
cd dsh-performance-lab
node --version            # 22.15 or newer: .zstd sessions need zlib.zstdDecompressSync
node bin/dsh-meter.mjs contract          # the metric contract, as a table
node bin/dsh-meter.mjs session fixtures/01-basic
npm test                  # 65 checks on synthetic logs, no network, no DSH install
```

`npm test` runs the fixture suite against `fixtures/`, whose expected values are arithmetic
done by hand, not by the meter, plus the CLI, schema and log-reader tests. The package can
also be built and installed locally from a checkout (`npm pack` then
`npm install ./dsh-meter-0.1.0.tgz` in an empty directory); there is no published npm
release yet, so `npm install -g dsh-meter` does not work today and is not documented as a
supported path.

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
set (all of them **NOT RUN**). `guides/` explains how to measure without fooling yourself.
`patches/` holds four diffs against a third-party computer-use plugin, each with the test
that argues for it and the hash of the file it expects.

## Status

Version 0.1.0 — the first experimental public release. It is a measurement tool for one
log format on one product line, not a production-ready solution for every Harness version:
the log schema is the contract, and a schema change is a version bump here, not a silent
edit. The metric contract is versioned (`schemaVersion: 1`).

## Verified against

| what | value |
|---|---|
| log format | `session.v4.jsonl` (plain and `.zstd`), as written by DeepSeek Harness 0.2.3-alpha.2, desktop build, nightly channel, win-x64 |
| Node used for the measurements reported in `research/` | v26.13.0 |
| Node needed for the `.zstd` fixture | 22.15 or newer (`zlib.zstdDecompressSync`) |
| operating system exercised by the author | Windows |
| CI matrix | Windows, Linux and macOS on Node 22.15 and 24 |

The CI matrix is configured but had not run in a public repository at the time of this
release, so Linux and macOS are **untested** here, not supported-but-unverified. A log
format change in a future Harness version will show up as `unavailable` metrics or a
schema failure, not as a silently wrong number: the reader counts unparsed lines and
prints them.

## Privacy: a session log is your work

A session log contains your prompts, the model's output, tool arguments and tool results,
and often absolute paths. This tool reads that file and prints timings and character
counts, but a `--json` or `--md` report still carries session directory names and any
project name that appears in a tool argument.

- Nothing here sends a log anywhere; there are no network calls in the tool.
- The fixtures in `fixtures/` are synthetic and are the only logs in this repository.
- Before you attach a real report to an issue, open it and read it. `scripts/check-export.mjs`
  is the scanner this project runs on itself; run it on your own export too.

## An unofficial project

`dsh-performance-lab` is an independent project. It is not affiliated with, endorsed by, or
supported by DeepSeek. "DeepSeek Harness" and "DSH" name the product whose logs the tool
reads; the measurements, the mistakes in them and the conclusions are the author's own.

## License

Two licences, one per kind of material:

| material | licence | file |
|---|---|---|
| code: `bin/`, `src/`, `tests/`, `fixtures/`, `scripts/`, `schema/`, original code in `patches/` | MIT | [LICENSE](LICENSE) |
| written studies and guides: `research/`, `guides/`, prose of `README*` and `docs/` | CC BY 4.0 | [LICENSE-DOCS](LICENSE-DOCS) |
| third-party components (patched packages, MCP servers, models) | their own licences | [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) |

Copyright (c) 2026 mortvyyded. The patches in `patches/` are modifications of
MIT-licensed third-party code, published as diffs with their tests; the upstream
copyright notices are preserved in `THIRD_PARTY_NOTICES.md` and in each patch
README. Nothing in this repository is licensed on behalf of a third party.

The licence split is the recommended arrangement. It is applied here and stays
subject to the owner's final confirmation before the first public release.

`LICENSE` is deliberately kept to the plain MIT text so that GitHub and licence
scanners recognise it; the table above, not a trailing paragraph in that file, is
what defines the boundary between the two licences.

Русская версия: [README.ru.md](README.ru.md).
