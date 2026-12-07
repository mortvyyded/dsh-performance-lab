# v0.1.0 — release material

Everything in this file is copy for the release, not a promise about the software. It was
written before the tag exists and is deliberately free of numbers that the CI run has not
produced yet.

## Repository description (one line)

> Measure where the time and the context went in a DeepSeek Harness session — clocks,
> tokens, tool surface, container accounting — from the session log alone. No dependencies.

## Recommended GitHub topics

`deepseek-harness` `dsh` `observability` `benchmark` `session-log` `metrics` `llm-agents`
`nodejs` `cli` `developer-tools`

## GitHub release text (English)

**`dsh-meter` 0.1.0 — an experimental measurement kit for DeepSeek Harness sessions**

This is the first public release of `dsh-meter` together with the research it came out of.
It is one dependency-free Node CLI that reads a Harness session log (`session.v4.jsonl`,
plain or `.zstd`) and reports what the clock and the context actually did:

- **clocks** — gross turn time, the union of model and tool time, time attributed to nobody,
  and where a duplicated sum comes from;
- **context** — the starting prompt in tokens, its growth per turn, compactions and folds,
  the tool surface that was offered and the tools that were never called;
- **executors** — native versus a `run_code` container, including nested calls, leaf time and
  container overhead that must never be added to leaf time;
- **effort and metadata** — provider, model, reasoning effort, preset, parent session;
- **characters** — reasoning/answer/tool-argument characters, because reasoning *tokens* are
  not logged by any adapter and the tool refuses to invent them.

Every metric is declared in a machine-readable contract (`schema/metrics.contract.json`)
with a unit, a window, an aggregation rule, an availability and a kind — `measured`,
`derived` or `estimated`. A test fails when the code and the contract drift apart. Reports
can be printed, written as Markdown, or emitted as JSON that validates against
`schema/report.schema.json`.

**What is in the release**

- the CLI (`session`, `group`, `ab`, `studio`, `surface`, `context`, `ptc`, `contract`);
- fourteen synthetic session fixtures with hand-computed expectations and a generator that
  can be re-run and checked;
- 65 automated checks that need no Harness installation, no network and no keys;
- five research notes with sample sizes, conditions and an explicit status per claim;
- four benchmark task definitions and four protocols — all marked **NOT RUN**;
- four guides on measuring without fooling yourself;
- four diffs against a third-party computer-use plugin (MIT), each with its test, the exact
  base version, base and result hashes, and a reverse path.

**Install** (there is no npm release yet; this is a checkout):

```bash
git clone https://github.com/<owner>/dsh-performance-lab.git
cd dsh-performance-lab
node --version          # 22.15 or newer
node bin/dsh-meter.mjs session fixtures/01-basic
npm test
```

**Known limitations**

- One log format, one product line: written against DeepSeek Harness 0.2.3-alpha.2. A future
  schema change shows up as `unavailable` or a validation failure, not a silent wrong number.
- The Windows-specific patch tests and the four diffs are checked in a Windows-only CI job;
  the meter itself is tested on Windows, Linux and macOS.
- Reasoning tokens, cost in money and per-request transport time are not available from the
  log; the tool says so instead of estimating.
- The research numbers come from one machine, one model, one harness build and small samples
  (n = 2–3 per arm); they are reported as signals with their limits attached.
- No functional acceptance of the patches on a live Harness session is claimed.

**Licences.** Code, tests, fixtures and the original code in the patch set: MIT. Research
notes, guides and prose: CC BY 4.0. Third-party components keep their own licences; the
patch diffs are offered under the upstream MIT terms with its copyright notice preserved.

This is an independent, unofficial project, not affiliated with or endorsed by DeepSeek.

## Short community announcement (English)

> `dsh-meter` 0.1.0 — a small, dependency-free CLI that reads a DeepSeek Harness session log
> and answers "where did the time and the context go?". Clocks split into model, tools and
> unattributed time; the prompt's growth and compactions; the tool surface and what was never
> called; container accounting that refuses to double-count. Metrics are declared with units
> and windows in a JSON contract, and the research notes state their sample sizes and their
> negative results. MIT for code, CC BY 4.0 for the write-ups. Experimental.

## Что не писать в объявлении

- Не обещать ускорение разработки на 20 %: измерено сокращение стартового промпта на 20.3 %,
  и это не то же самое.
- Не складывать проценты независимых оптимизаций.
- Не называть Native или PTC универсально лучше: n = 2, без рандомизации, плечи неравны.
- Не выдавать T1–T4 за проведённые эксперименты — они помечены NOT RUN.
- Не обещать работу на всех версиях Harness и не заявлять production-ready.
