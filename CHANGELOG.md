# Changelog

All notable changes to this project. The metric contract has its own version
(`schemaVersion`); changing a definition is a contract bump and must be called out here.

## [Unreleased]

Nothing yet.

## [0.1.2] — 2026-12-14

First public release candidate: the packaging, metadata and documentation fixes that 0.1.1
needed, plus repairs to the validity of the numbers the meter already printed. `schemaVersion`
stays 1 and every new report field is additive; the expected fixture values that changed are
exactly the ones where the old value encoded a defect.

### Measurement validity

- `--max-span` is a detector now, not a filter: a longer span stays in the sums and is listed in
  `longSpans` with `longSpansTotal`/`Listed`/`Truncated`; `--exclude-over-span` keeps the old,
  bit-identical exclusion for comparing historical reports.
- `modelMs` is split into `ttftMs`, `streamMs`, `finalizeMs`, `modelWorkMs`, `modelStepMs`
  (median/p90) and `decodeTokensPerSec`, so provider silence inside a step is visible instead of
  reading as generation time.
- Open work is reported: `unpaired`, `unfinished` (with an upper-bound `openMs` that is not added
  to any sum) and `status: complete|unfinished|empty`.
- Turn accounting is explicit: `grossMs` is the sum of turn intervals, `session/end-seed` is a
  resume boundary, and `insideTurnMs` + `turnOnlyMs` / `overhangMs` close both identities.
  `attribution.grossCoveredGapMs` is signed; `unattributedMs` stays as a labelled legacy field.
- A tool result is paired only with a call from the same step; violations land in
  `pairViolations`, and block time of an unconfirmed step goes to `unconfirmedBlockMs` instead of
  being attributed to a completed one.
- Sessions are grouped by directory: a plain file and its `.zstd` twin count once, dedupe uses
  `type|time|seq|data`, and the `files`/`duplicates` counters plus multi-frame Zstandard support
  make the read auditable.
- Workspace, preset and role carry their source (`workspaceSource`, `presetSource`, `roleSource`)
  and a disagreement is reported (`presetConflict`); project instruction files are counted;
  `promptByTurn` prints every turn, with `unavailable` where usage is missing; medians and
  counters print their units.
- Long, invalid and unfinished lists report their totals next to the truncated list, and job
  labels no longer embed raw command lines.
- The `coveredMs` definition now says what the code does — the union includes overhang outside
  turns — in `docs/metric-contract.md`, the contract module and `schema/metrics.contract.json`.
- New repository notes: `docs/meter-validity.md` (defect classes and the meaning of each field)
  and `docs/meter-verification.md` (fixtures, archived-log replays and their limits). Both ship
  with the repository, not with the package.

### Packaging and verification

- The keyboard patch ships two static checks only. Its live Notepad round-trip was removed from
  the automated suite: it borrowed an arbitrary window, could overwrite a user's document, and
  closed the process with `taskkill /F`. The manual acceptance procedure stays in the patch
  README, outside the automated set.
- CI now re-applies patch 04 to the exact official 0.6.11 tarball: verifies the tarball and base
  hashes, applies the diff, runs `node --check`, reverses it and checks that the base hash is
  restored. The job neither installs nor runs the plugin and needs no desktop.
- README (both languages) states that the unscoped `dsh-meter` name on npm belongs to an
  unrelated package; the supported path is the local tarball, and a release would need a scoped
  name.

### Fixed

- The CLI entry point starts with `#!/usr/bin/env node`. Without that line the command shim
  `npm install` creates could not start the file: `node_modules/.bin/dsh-meter.cmd` exited
  with status 2 and printed nothing, and in Git Bash `./dsh-meter` was read as a shell script
  (`line 1: /bin: Is a directory`). `node bin/dsh-meter.mjs` hid the defect because it
  supplies the interpreter itself, and so did the CI package check, which ran the file the
  same way.
- `repository.url` and `bugs.url` named `github.com/dsh-performance-lab/...`, an organisation
  that does not exist — the repository is `mortvyyded/dsh-performance-lab` (checked
  2026-12-08). `homepage` was missing and is now the README anchor.
- The tarball shipped CC BY 4.0 texts without [`LICENSE-DOCS`](LICENSE-DOCS), the licence
  they are published under. It is now listed in `files`.
- README, README.ru, CHANGELOG and THIRD_PARTY_NOTICES linked to files the package does not
  contain (`docs/`, `research/`, `guides/`, `patches/`, `scripts/`). Those links are now
  absolute URLs, and the privacy section no longer sends a package reader to a scanner that
  exists only in a checkout.
- README's Quick start separates the two ways in — a checkout, which carries `fixtures/` and
  `tests/`, and the package, which carries neither — and states that no npm release exists
  yet instead of leaving the reader to infer it.

### Added

- Synthetic fixtures 13–20 and regression tests for the long-span, unfinished, overhang, seed,
  step-mismatch and sequence-identity classes; the generator rebuilds them, and `--check` fails
  when the tree and the generator disagree.
- `tests/package.test.mjs`: fails on a missing entry-point shebang, on a `files` entry that
  does not exist, on a relative markdown link that leaves the package, and on a
  `repository.url` that is not this repository. The CI package step now also runs the
  installed shim, not only `node node_modules/...`, which is what would have caught the
  shebang.
- [`docs/verification/wcu-0.6.8-live-retest.md`](https://github.com/mortvyyded/dsh-performance-lab/blob/main/docs/verification/wcu-0.6.8-live-retest.md):
  what was tested, the eight-scenario matrix (7 PASS + 1 PARTIAL — identification, four refusal causes,
  recovery, and one mixed invalidation/delivery case), frame and region measurements, and the
  boundaries of the check (`screen-region` capture tested, `PrintWindow` not; a captured frame wider
  than 1280 px falls back to the whole-frame comparison).
- [`docs/verification/wcu-0.6.8-issue-124-comment.md`](https://github.com/mortvyyded/dsh-performance-lab/blob/main/docs/verification/wcu-0.6.8-issue-124-comment.md):
  the retest report as it was **published** in
  [issue #124](https://github.com/Yu-tao-Li/dsh-computer-use-win/issues/124#issuecomment-7522565260)
  (2026-12-08), reproduced verbatim with its link, author and timestamps. This repository does not post
  or edit comments upstream.

### Changed

- Patch 03 (strict Visual Stale) is now recorded as **`UPSTREAM_FIXED` — MCP VERIFIED, E2E PARTIAL**
  after an independent live retest of 0.6.8 in Roblox Studio, instead of "retest pending". Upstream
  ships its own area-digest check; that check was exercised and does its job at the MCP level; the click
  it accepted in the changed-viewport scenario did not switch the ribbon tab, so end-to-end delivery is
  only partially confirmed. The 0.6.7 diff stays as the historical record and is marked as not
  applicable to 0.6.8. The retest, its numbers and its limits are in
  [`docs/verification/wcu-0.6.8-live-retest.md`](https://github.com/mortvyyded/dsh-performance-lab/blob/main/docs/verification/wcu-0.6.8-live-retest.md), and its
  published account is the
  [comment in issue #124](https://github.com/Yu-tao-Li/dsh-computer-use-win/issues/124#issuecomment-7522565260).
- The verification record is published here for the first time, so this entry states what it says
  rather than what changed: scenario 3 is **PARTIAL** (invalidation verified, delivery not), the matrix
  is **7 PASS + 1 PARTIAL**, every scenario is described by what it actually tests, the SHA-256 values
  of the five 0.6.8 files it names were taken from the published tarball, and the measured 1280 px limit
  of `windowPixels` is kept apart from the unconfirmed hypothesis about the plugin's internal analysis
  buffer.
- Patch statuses for 01 (`keyboard`/`verifyValue` — still `PARTIALLY_FIXED`) and 02 are unchanged.
  Patch 04 is additionally published rebased onto `dsh-computer-use-win` 0.6.11: a diff plus its
  base and patched hashes, verified to apply cleanly to the official tarball; the package itself is
  still not redistributed.

## [0.1.1] — 2026-12-08

Fixes one packaging defect found while verifying the public release from an
anonymous clone. Nothing else changed.

### Fixed

- The entry point compares real paths instead of the raw `argv[1]`. Installed through
  a link — `npm install <folder>`, a git dependency, a junction — the CLI exited 0 and
  printed nothing, because `import.meta.url` names the real path and `argv[1]` names the
  link. Documented checkout usage was unaffected; `npm install` from a path was not.
  Covered by a test that runs the CLI through a junction.

## [0.1.0] — 2026-12-08

First public release of the tool, its fixture suite and the research it came from.

### Added

- `dsh-meter` CLI: `session`, `group`, `ab`, `studio`, `surface`, `context`, `ptc`,
  `contract`.
- Metric contract as data (`schema/metrics.contract.json`) plus a printable table, with a
  test that fails when code and contract drift.
- Published JSON report schema (`schema/report.schema.json`) — one envelope for every
  command, session directories always by name.
- Fourteen synthetic fixtures with hand-computed expectations, a generator that can be
  re-run and `--check`ed, and a test that refuses machine paths, real names or editor
  mentions in any fixture.
- 67 checks: fixtures, CLI behaviour, schema validation, log reading, relative links.
- `scripts/check-export.mjs` — privacy scanner for the export directory.
- Research notes 01–05 and four guides on measuring without self-deception.
- Patches for a third-party computer-use plugin, published as diffs with tests.

### Upstream

- The Visual Stale finding (patch 03, `dsh-computer-use-win` 0.6.7) was reported as
  [issue #124](https://github.com/Yu-tao-Li/dsh-computer-use-win/issues/124) and the
  maintainer shipped their own fix in
  [v0.6.8](https://github.com/Yu-tao-Li/dsh-computer-use-win/releases/tag/v0.6.8),
  crediting `@mortvyyded`. Status: **UPSTREAM FIX AVAILABLE IN 0.6.8 — ROBLOX STUDIO RETEST
  PENDING**. The 0.6.8 implementation is the maintainer's, not this repository's code; the
  0.6.7 patch stays as a historical record and is not applied to 0.6.8.

### Changed from the internal predecessor

- Coverage is computed per session and summed; merging sessions was a silent error.
- `toolSumMs` no longer adds the `job:*` row twice; `toolUnionMs` reports the wall-clock
  view beside it.
- Container accounting: nested calls are counted, leaves are separated from the container
  span, and `leafUnionMs` shows parallel work once.
- The "thinking between calls" heuristic is replaced by a named gap decomposition with a
  reconciliation check. The old field remains, deprecated.
- The prompt-cache convention is stated: `inputTokens` excludes the cache, the prompt the
  provider read is `inputTokens + cacheReadTokens`.
- Percentages of independent optimisations are not summed anywhere; the research notes
  report the combined state where it was measured.

## Verification before the first release

- 67 automated checks pass on Node 22.15 and 24.x in the repository's CI (Windows, Linux,
  macOS; seven jobs): unit and fixture tests, the selftest, schema validation,
  rendered-output payloads, compaction-budget parsing, the CLI and relative Markdown links.
- All eight subcommands, `--json`, `--md` and a foreign working directory were exercised on
  the synthetic fixtures.
- `npm pack` produces 19 files (48.1 kB packed); the tarball installs into an empty directory
  and the installed CLI runs on the fixtures.
- The standalone meter and the internal one produce identical timing and token metrics on
  six historical sessions; the four remaining differences are presentation only and are
  listed in `docs/meter.md`.
- Four patches were verified against the pristine `dsh-computer-use-win@0.6.7` tarball from
  the npm registry (sha256 `2C4DA54C…C09DD`, registry integrity recomputed and equal): they
  apply in the documented order 03 → 02 → 01 (04 independent), every intermediate result
  matches its recorded hash, the reverse order restores all five files byte for byte, and a
  second application or a foreign base is refused. Details in `patches/README.md`.
- The synthetic patch tests pass (visual-fallback 9/9, visual-controls 9/9). The keyboard
  suite's live Notepad case is environment-dependent: `verifyValue` is best-effort and its
  absence is not a success. That case is reported as unverified, not as passed. (0.1.2 removes
  it from the automated suite; see the 0.1.2 section.)
- `check-export` and `privacy-history` both report clean across the working tree, every
  commit reachable from `main`, and the files the npm package would publish.

### Corrected after the audit

- `dsh-meter session <path>` reports `no session directory at <path>` when the path does not
  exist. It used to discard the argument and complain about a missing `~/.dsh/sessions`,
  sending the reader to a directory they never asked about. Found by CI on a machine where
  that default root does not exist; covered by a regression test.
- `research/03`: the Native arm's median for task B is 9.0 (runs 10 and 8), not the 8.0 an
  earlier internal summary printed. Both the original "half a point worse" and the later
  "8.0" were wrong; the honest statement is 1.5 rubric points apart at n = 2.
- `research/02`: added the three Off/Low pilot probes that actually ran, labelled as
  unbalanced single runs.
