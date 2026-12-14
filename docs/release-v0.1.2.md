# v0.1.2 — release candidate

Prepared 2026-12-14. This file is the release candidate's audit, not a publication:
no tag, no GitHub release and no `npm publish` has been done for 0.1.2. NPM stays
paused until the package name question below is answered by a maintainer.

## 1. Identity

| field | value |
|---|---|
| package | `dsh-meter@0.1.2` |
| repository | `dsh-performance-lab` |
| licence | MIT for code; CC BY 4.0 for prose (`LICENSE`, `LICENSE-DOCS`) |
| engines | `node >=22.13` |
| runtime dependencies | none |
| release date | 2026-12-14 |

`dsh-meter` is already taken in the public registry by an unrelated package, so
**do not publish under this name**. The intended name for a public release is
`@mortvyyded/dsh-meter`; the rename has not been made in `package.json` because it
must be decided together with the publication itself.

## 2. What changed since 0.1.1

### Measurement

- A session's elapsed time is the union of its passive spans, capped by the log
  window. A span that runs past the last record is measured to the last record,
  not to "infinity".
- Model time (`modelMs`) is reported separately from the span; tool time counts
  only tool calls that both started and finished. The two never overlap in the
  total.
- Unmatched, unfinished and orphaned records are first-class outcomes:
  `unfinishedTools`, `unpaired`, `rejected` and per-session `status` replace the
  silent zero. `totals` is always the sum of the per-session buckets.
- Turn identities come from the record payload (`turnId`/`seed`); pairing uses
  turn id plus step, and a repeated `(turn, step)` pair is counted once with a
  duplicate counter instead of being summed twice.
- Every report names its `sources` and carries `labels`, so a report can be read
  without the command line that produced it. `coveredMs` is documented as
  "observed within the log window", not "session length".

### Parser

- New `src/lib/logfs.mjs`: adaptive read (tail for large logs, whole file for
  small ones), EOL normalisation, BOM and escaped-NUL handling.
- `src/lib/logread.mjs`: JSONL records split across read buffers are reassembled;
  records with unknown `type`/payload are counted as no data rather than crashing
  the run; repeated `seq` values are detected per source.

### Fixtures and tests

- Fixtures 13–20 cover long spans, invalid records, unfinished calls, stream
  splits, overhang, seeded resumes, step mismatch and duplicate sequence ids.
  The synthetic generator was bounded so `fixtures/manifest.json` stays stable.
- There are 106 unit tests plus the self-test; `tests/package.test.mjs` checks
  that the packed tarball keeps its documented link set.

### Desktop patch

- `patches/dsh-computer-use-win/0.6.11/04-mcp-tool-on-demand` rebases patch 04
  onto the official 0.6.11 release. See `patches/README.md` for the base and
  patched hashes. Version 0.6.9 stays a local-only experiment and is not part of
  this branch.

### Documentation

- `docs/meter-validity.md` explains what the numbers mean, the defect classes
  that were fixed (M1–M5, N1–N7, R01–R10) and the limits of the method.
- `docs/meter-verification.md` records the fixture checks and the archive
  observations, explicitly labelled as observations rather than benchmarks.

## 3. Package

Built with `npm pack` from the publication branch; the tarball contains only
runtime files, licences and the two readmes.

| metric | value |
|---|---|
| files | 21 |
| packed | 73 378 bytes |
| unpacked | 259 477 bytes |
| shasum (sha1) | `a2063efc24b8672a60a7e12bc0514e29d7692e1a` |
| integrity (sha512) | `sha512-mQzsP/G+g0+yfGf6n+F79n0zmorgQmrmAJXpW8zRkwHHIOUM3fP6CoPjyOOGHnu6Ofgg+YsNC7gvgb2JmA3PzQ==` |
| sha256 | `e110cfee4e5e9a9f95bbac4832c109c5ba7bea5315e4edf2795b8793545e8315` |

Composition: `LICENSE`, `LICENSE-DOCS`, `README.md`, `README.ru.md`, `CHANGELOG.md`,
`THIRD_PARTY_NOTICES.md`, `package.json`, two schema files, `bin/dsh-meter.mjs`,
`src/measure.mjs` and ten files under `src/lib/`.

Verify a tarball before installing:

```sh
sha1sum dsh-meter-0.1.2.tgz        # a2063efc24b8672a60a7e12bc0514e29d7692e1a
npm install ./dsh-meter-0.1.2.tgz
dsh-meter --help
```

## 4. Code delta

Against `origin/main` (3da05c8), the publication branch adds 3 commits over 44
files: +3 405 / −430 lines. The bulk of it is `src/measure.mjs` (+654/−195), the
new `src/lib/logfs.mjs`, the fixtures and the tests.

## 5. What this release does not claim

- The numbers describe registered DSH logs; they are not a benchmark and must
  not be compared across machines or versions without the same fixtures.
- The desktop patch is Windows-only and applies to one exact upstream version.
- Archived session observations quoted in the docs are single cases; they show
  that a defect existed, not how often it occurs.

Checks for this candidate: unit tests, self-test, fixture check, mojibake check,
export scan, link check and the packed-package install test are recorded in the
review manifest; GitHub CI for the branch is **NOT RUN** (nothing was pushed).
