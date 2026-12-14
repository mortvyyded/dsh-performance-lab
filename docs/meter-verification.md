# How the meter was verified

The meter is verified on three levels: synthetic fixtures with expected values, a self-test that
runs the real CLI over those fixtures, and replays of archived session logs with two builds of the
tool. This note records the method and the replay numbers, and says plainly what they do not prove.

## 1. Deterministic fixtures and tests

Every defect class in [meter-validity.md](meter-validity.md) has a fixture with an expected result
and a regression test. The fixtures are generated, not copied from real sessions:
`node scripts/generate-fixtures.mjs` writes `fixtures/`, and `node scripts/generate-fixtures.mjs
--check` fails when the tree and the generator disagree.

```sh
npm test                                  # 106 unit tests + tests/selftest.mjs
node scripts/generate-fixtures.mjs --check
```

The fixtures cover long and invalid spans, unfinished work, streamed steps, overhang outside a
turn, seed resume, step mismatch, sequence identity, and a plain/Zstandard pair of the same
session. They are synthetic on purpose: a real log can be replayed but cannot be asserted on.

## 2. Replay of archived logs

The repair was compared against the previous build on the **same archived logs**, once with the
old build and once with the new one. This is a replay, not a benchmark: the sessions were captured
earlier, the work in them was not controlled, and the numbers describe those logs only. They are
useful because both builds read identical bytes, so every difference is a difference in accounting.

### 2.1 One long session with an incident in it

| quantity | previous build | current build | difference |
|---|---|---|---|
| covered (union) | 25 032.6 s | 26 923.6 s | +1 891.0 s (+7.6 %) |
| active | 21 866.2 s | 22 598.9 s | +732.7 s |
| wait only | 3 166.5 s | 4 324.7 s | +1 158.2 s |
| model time | 12 500.5 s | 13 233.3 s | +732.8 s |
| tool sum | 12 579.3 s | 13 737.6 s | +1 158.2 s |
| unattributed | 2 298.7 s | 407.7 s | −1 891.0 s (−82 %) |
| long spans | not shown | 6, largest 1 158.2 s | listed |
| status | not printed | `complete`, 0 unpaired, 0 unfinished | added |

The difference is fully accounted for by two spans that the previous build dropped without a
warning: one 732.8 s provider idle inside a step, and one 1 158.2 s wait on a human question. The
old `--max-span` default excluded both from every sum. With the legacy switch
(`--exclude-over-span`) the current build reproduces the old numbers exactly: two excluded spans
and `toolSumMs = 12 579 332`.

### 2.2 A session restarted in the middle of a step

| quantity | previous build | current build |
|---|---|---|
| covered / active / model / tool | 4 526.2 / 4 360.9 / 3 366.7 / 1 161.9 s | unchanged |
| unattributed | 100.2 s | 100.2 s |
| session span | 32 125.2 s | 36 896.7 s (extended to the last seed event) |
| status | not printed | `unfinished`: 2 open steps (8 392 211 ms and 3 680 005 ms), upper bound 12 072 216 ms |

On a session without anomalies the repair does not "improve" the numbers. It does expose the fact
that two steps never closed when the process was restarted — previously a silent condition.

### 2.3 A group of 25 archived sessions

| quantity | previous build | current build | difference |
|---|---|---|---|
| covered | 72 243.4 s | 74 872.1 s | +2 628.7 s (+3.6 %) |
| active | 67 494.8 s | 68 965.3 s | +1 470.5 s |
| model | 39 938.4 s | 41 408.9 s | +1 470.5 s |
| tool | 32 468.8 s | 33 627.1 s | +1 158.2 s |
| unattributed | 3 850.9 s | 1 222.2 s | −2 628.7 s (−68 %) |
| long spans | not shown | 8, no truncation (including 48 385.8 s and 17 211.1 s) | listed |

The large jobs were already covered by other intervals (the work ran in parallel), so the union
does not grow by their full length. What changes is that they are now visible and can no longer
disappear silently.

## 3. Parity check after the second review round

An independent review reproduced ten further defects (R01–R10 in
[meter-validity.md](meter-validity.md)). Two builds were then run over the same archive bytes again:
`fed6815`, the round-one state before the R-classes were repaired (not published), and the candidate
after those repairs. The R-classes change edge-case accounting — overhang, seed resume, step
mismatch, sequence identity, truncation counters — not the metric definitions, so on these archives
every total matched bit for bit:

| quantity | long session | 25-session group |
|---|---|---|
| gross | 27 331 310 ms | 76 094 303 ms |
| covered | 26 923 647 ms | 74 872 090 ms |
| active | 22 598 911 ms | 68 965 287 ms |
| model | 13 233 271 ms | 41 408 893 ms |
| tool | 13 737 581 ms | — |
| unattributed | — | 1 222 213 ms |
| long spans | 6 | 8, no truncation |

The same replay added the decomposition that the earlier build did not print:
`insideTurnMs = 26 923 647`, `overhangMs = 0`, `turnOnlyMs = 407 663`, stream 1 467 ms,
finalize 1 ms, block work 1 466 ms, decode 209 tokens/s.

The parity check answers a narrow question: these ten repairs did not move these numbers. It does not
show that the candidate is correct in general — that rests on the fixtures — and it cannot be
regenerated from the repository alone, because `fed6815` is not published.

## 4. What this does not prove

- **Not a benchmark.** No workload was run for these numbers and no speedup is claimed. The
  sessions were not controlled; the only controlled part is that both builds read the same bytes.
- **Not reproducible from this repository alone.** The previous build is not published, so the
  A/B tables cannot be regenerated by a reader. The fixtures and the regression tests can.
- **No live acceptance.** The repairs were checked against archived logs and synthetic fixtures,
  not against a session being written at the same time. A log that is still being appended to may
  legitimately produce an `unfinished` status.
- **No provider-side truth.** `modelMs` includes provider silence; token counts come from the log,
  and reasoning tokens are not logged at all (block characters are counted instead).
- **Unfinished work is an upper bound.** `openMs` says "at most this much", and it is not part of
  any sum.

## 5. Reviews

Two review rounds re-derived the defects independently on minimal fixtures and on the archived
logs, and a third round checked the edges between the fixes (overhang, seed, foreign-step
assistant block, flat preset events without `seq`). The resulting changes are the R-classes in
[meter-validity.md](meter-validity.md); none of them replaced a metric definition, and the report
schema stayed additive.
