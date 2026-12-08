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
- 67 automated checks that need no Harness installation, no network and no keys;
- five research notes with sample sizes, conditions and an explicit status per claim;
- four benchmark task definitions and four protocols — all marked **NOT RUN**;
- four guides on measuring without fooling yourself;
- four diffs against a third-party computer-use plugin (MIT), each with its test, the exact
  base version, base and result hashes, and a reverse path.

**Upstream.** One of those diffs described a bug that the plugin's maintainer has since fixed
in their own release: the Visual Stale problem on 0.6.7 was reported as
[issue #124](https://github.com/Yu-tao-Li/dsh-computer-use-win/issues/124), and
[v0.6.8](https://github.com/Yu-tao-Li/dsh-computer-use-win/releases/tag/v0.6.8) ships the
maintainer's fix, crediting `@mortvyyded`. 0.6.8 keeps the fast path on the full-image hash
and compares the exact pixels of the target element with a 6 px margin when that hash
changes; the safety checks are preserved. The maintainer reports it working in their own test
environment — an independent retest in Roblox Studio has not been done here, so the status
stays **UPSTREAM FIX AVAILABLE IN 0.6.8 — ROBLOX STUDIO RETEST PENDING**. This is not our code
shipped upstream, and the 0.6.7 diffs are not applied to 0.6.8.

> **Superseded 2026-12-08.** The retest has since been carried out: see
> [the retest record](verification/wcu-0.6.8-live-retest.md). The status of patch 03 is now
> **`UPSTREAM_FIXED` — MCP VERIFIED, E2E PARTIAL**: invalidation was verified against 0.6.8, delivery
> only partially (a click the gate accepted in one scenario did not switch the tab). This page is kept
> as the text that was prepared for the v0.1.0 announcement and is not rewritten retroactively.

**Install** (there is no npm release yet; this is a checkout):

```bash
git clone https://github.com/mortvyyded/dsh-performance-lab.git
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
> negative results. One finding from the bundled patch set is already fixed upstream, in
> dsh-computer-use-win 0.6.8. MIT for code, CC BY 4.0 for the write-ups. Experimental.
>
> https://github.com/mortvyyded/dsh-performance-lab — release v0.1.0.

## Что не писать в объявлении

- Не обещать ускорение разработки на 20 %: измерено сокращение стартового промпта на 20.3 %,
  и это не то же самое.
- Не складывать проценты независимых оптимизаций.
- Не называть Native или PTC универсально лучше: n = 2, без рандомизации, плечи неравны.
- Не выдавать T1–T4 за проведённые эксперименты — они помечены NOT RUN.
- Не утверждать, что upstream взял наш код: в 0.6.8 авторское исправление, не наш diff.
  (На 2026-12-08 независимая проверка в Roblox Studio проведена — см.
  [протокол](verification/wcu-0.6.8-live-retest.md); это подтверждает исправление, а не авторство.)
- Не обещать работу на всех версиях Harness и не заявлять production-ready.
