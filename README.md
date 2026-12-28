> [!IMPORTANT]
> ### 📦 Project archived — Maintenance suspended
>
> Active development and maintenance of this project have been suspended
> indefinitely.
>
> This repository remains publicly available as an archive of performance
> research, measurement tools, optimization experiments, and experimental
> patches for the DeepSeek Harness ecosystem.
>
> **Known compatibility limitations**
>
> - `dsh-meter v0.1.2` has known compatibility issues with
>   `DSH 0.4.0-rc.1` affecting certain timing measurements, context
>   accounting, and dynamic tool tracking.
> - All third-party patches are version-specific. Compatibility with
>   newer releases is neither tested nor guaranteed.
> - Some issues investigated in this repository have since been resolved
>   by their respective upstream maintainers.
>
> No further updates, compatibility fixes, or patch maintenance are
> currently planned.
>
> The source code, research findings, documentation, and experimental
> patches remain available for reference, independent development,
> and reuse under their respective licenses.
>
> **Thank you to everyone who contributed, provided feedback, or found
> this project useful.**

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

With Node.js 22.15 or later. There are two ways in, and they do not hold the same files:
the package is the CLI and the texts that licence it, the repository is all of that plus
the synthetic fixtures, the tests, the research and the historical patches.

### From the repository

A checkout carries the bundled synthetic log, so neither a DeepSeek Harness installation
nor personal logs are needed:

```bash
git clone --depth 1 https://github.com/mortvyyded/dsh-performance-lab.git
cd dsh-performance-lab
node --version            # 22.15 or newer: .zstd sessions need zlib.zstdDecompressSync
node bin/dsh-meter.mjs contract          # the metric contract, as a table
node bin/dsh-meter.mjs session fixtures/01-basic
npm test                  # run the test suite offline
```

`npm test` runs the fixture suite against `fixtures/`, whose expected values are arithmetic
done by hand, not by the meter, plus the CLI, schema and log-reader tests.

### As a package

The unscoped name `dsh-meter` is already taken on npm by an unrelated package, so
`npm install -g dsh-meter` installs that other package — not this tool. This project has no
published release yet, and this README does not document the registry name as an install path.
A future release would need a scoped name. Until then, the tarball is what a release will
publish, and it can be built and installed locally:

```bash
npm pack                                  # dsh-meter-<version>.tgz
npm install --global ./dsh-meter-<version>.tgz
dsh-meter contract                        # the installed command, not node <path>
dsh-meter session ~/.dsh/sessions/<session-dir>
```

The tarball holds `bin/`, `src/`, `schema/`, `package.json` and the texts that licence
them — no `fixtures/`, no `tests/`, no research material, no patches. Every example for
an installed package therefore takes a session directory of your own; the synthetic logs
exist only in a checkout. `bin/dsh-meter.mjs` stays the single entry point and also runs
straight from a checkout with `node`.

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

Version 0.1.2 — an experimental release, prepared for the first npm publication: the CLI
entry point now carries the shebang the installed command needs, and the package metadata
and the README links no longer point outside the package (see the
[changelog](CHANGELOG.md)). It is a measurement tool for one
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

CI runs on pull requests and on pushes to `main`. Eight jobs: six meter configurations
(Windows, Linux and macOS × Node 22.15 and 24) and two Windows-only patch checks — the 0.6.7
diff chain with its static tests, and the 0.6.11 rebase (apply, compile, reverse, base hash).
A log format change in a future Harness
version will show up as `unavailable` metrics or a schema failure, not as a silently wrong
number: the reader counts unparsed lines and prints them. Nothing here claims compatibility
with every Harness version — the contract is the `session.v4` log format this tool was built
against.

## Privacy: a session log is your work

A session log contains your prompts, the model's output, tool arguments and tool results,
and often absolute paths. This tool reads that file and prints timings and character
counts, but a `--json` or `--md` report still carries session directory names and any
project name that appears in a tool argument.

- Nothing here sends a log anywhere; there are no network calls in the tool.
- The only logs in this repository are the synthetic fixtures in `fixtures/`.
- Before you attach a real report to an issue, open it and read it. The scanner this project
  runs on itself, [`scripts/check-export.mjs`](https://github.com/mortvyyded/dsh-performance-lab/blob/main/scripts/check-export.mjs),
  lives in the repository and not in the npm package; run it from a checkout on your own export too.

## Upstream contributions

One finding from `patches/` left this repository. The Visual Stale problem in
`dsh-computer-use-win` 0.6.7 — a cached element id invalidated by animation anywhere in the
window — was reported as issue
[#124](https://github.com/Yu-tao-Li/dsh-computer-use-win/issues/124), and the maintainer
shipped a fix of their own in
[v0.6.8](https://github.com/Yu-tao-Li/dsh-computer-use-win/releases/tag/v0.6.8), crediting
`@mortvyyded` in the release notes.

What is true about the shipped fix:

- the problem was investigated here on 0.6.7, with the measurements in
  [`patches/…/03-visual-stale-area-digest`](https://github.com/mortvyyded/dsh-performance-lab/blob/main/patches/dsh-computer-use-win/0.6.7/03-visual-stale-area-digest/README.md);
- the maintainer implemented their own fix in 0.6.8;
- 0.6.8 keeps the fast path on the full-image hash, and when that hash changes it compares
  the exact pixels of the target element with a 6 px margin;
- the safety checks the freshness gate enforces are preserved;
- the fix was **retested here on 2026-12-08** in Roblox Studio against 0.6.8 exactly as published,
  with no local patches. Status: **`UPSTREAM_FIXED` — MCP VERIFIED, E2E PARTIAL**. At the MCP level a
  repainted target element is refused, a frame that changed elsewhere does not invalidate an id, and
  geometry changes, occlusion by a raised window and an expired id are refused; end-to-end, the click
  that the gate accepted in the changed-viewport scenario did not switch the ribbon tab, so delivery is
  only partially confirmed — see the [retest record](https://github.com/mortvyyded/dsh-performance-lab/blob/main/docs/verification/wcu-0.6.8-live-retest.md);
- that retest covers the `screen-region` capture path only. `PrintWindow`, other applications and
  other display scales were not exercised. The same click also showed that an accepted id does not mean
  the application acted — while in another scenario a fresh id did switch the tab; the retest does not
  explain the difference and does not generalise from it.

This is not a claim that 0.6.8 contains this repository's code or an identical
implementation. The shipped fix is the maintainer's; the patch in
`patches/dsh-computer-use-win/0.6.7/` stays as the historical 0.6.7 record and does not apply
to 0.6.8 — its context is gone and the check it adds is already upstream.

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
