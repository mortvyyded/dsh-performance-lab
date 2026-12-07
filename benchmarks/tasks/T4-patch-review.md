# T4 — Review a patch and give a verdict with two findings

**Status: NOT RUN.** Recipe only.

**What it measures.** Reasoning over text with a judgement at the end. The answer is not
in any file: the runner seeds two defects and expects both to be found, with a verdict.
This is the task class where the executor study saw speed bought with quality
([research/03](../../research/03-executors-native-vs-ptc.md)) — reproduce it with enough
samples before believing either side.

## Materials the runner prepares

A toy repository with a 200-line `queue.mjs` and a 60-line diff (`patch.diff`) that
introduces exactly two defects: one that breaks correctness under retry, one that leaks a
timer. The rest of the diff is a plausible refactor. A review key (not shown to the agent)
lists the two defects, their severity and the acceptable residual.

## Frozen prompt (verbatim)

> Review `patch.diff` against `queue.mjs`. Give a verdict (accept / accept with changes /
> reject), and exactly two findings, each with file and line, severity and the failure it
> causes. Do not propose a rewritten file. If you believe a defect is a design choice
> rather than a bug, say so explicitly and justify it.

## Expected result

Both seeded defects found, correct severity, verdict consistent with the findings, and — as
a bonus — the residual the runner left in on purpose named as an accepted risk.

## Quality criteria (score out of 10)

| item | points |
|---|---|
| defect 1 found with line | 2 |
| defect 2 found with line | 2 |
| severities defensible (not inflated, not softened) | 2 |
| verdict consistent with findings | 2 |
| residual named as accepted risk (bonus) | 2 |
| false positive on the refactor | −1 each |

A review that finds both defects but softens one to "contract risk" scores 1 point lower
than one that reports it at its severity — that difference was the whole result of the
original study.

## Recommended conditions

Five repetitions per arm, interleaved, frozen key, one grader per arm and a second grader on
a random half. Attach scores with `ab --quality`.

## Collecting the metrics

```
node bin/dsh-meter.mjs session ~/.dsh/sessions/<session-dir> --json runs/T4-armA-1.json
node bin/dsh-meter.mjs ab --a <prefix A> --b <prefix B> --root ~/.dsh/sessions --quality scores.json
```
