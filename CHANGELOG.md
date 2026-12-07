# Changelog

All notable changes to this project. The metric contract has its own version
(`schemaVersion`); changing a definition is a contract bump and must be called out here.

## [0.1.0] — 2026-12-07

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
- 56 checks: fixtures, CLI behaviour, schema validation, log reading.
- `scripts/check-export.mjs` — privacy scanner for the export directory.
- Research notes 01–05 and four guides on measuring without self-deception.
- Patches for a third-party computer-use plugin, published as diffs with tests.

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

## Verification before the first release (not yet published)

- All eight subcommands, `--json`, `--md` and a foreign working directory were exercised on
  the synthetic fixtures.
- `npm pack --dry-run` lists 17 files (42.9 kB packed); the tarball installs into an empty
  directory and the installed CLI runs on the fixtures.
- The standalone meter and the internal one produce identical timing and token metrics on
  six historical sessions; the four remaining differences are presentation only and are
  listed in `docs/meter.md`.
- The four patches in `patches/` reverse and re-apply on the installed 0.6.7 tree and
  reproduce it byte for byte (see `patches/README.md`); a pristine tarball was not tested.
- `check-export` and `privacy-history` both report clean on the single-commit history.
