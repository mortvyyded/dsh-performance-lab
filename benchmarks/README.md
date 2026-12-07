# Benchmarks

A benchmark here is a **recipe**, not a dataset. The tasks the original studies ran on
were private work; publishing them would publish somebody's project. What is published
is the protocol and a synthetic task family that anyone can run on a toy repository.

Every recipe states: what is frozen, how many repetitions, how the arms are ordered, what
the quality score is and how it is attached to the run.

## Rules that make a comparison a comparison

1. **Freeze the harness state.** Same build, same preset, same tool surface, same
   provider and model. Record the surface size with `surface` before the first run.
2. **Interleave the arms.** ABBA or random order; never all of one arm, then all of the
   other. Cache warmth and fatigue are real.
3. **At least five repetitions per cell** for a speed claim. Two is a story.
4. **Grade quality, or do not compare speed.** Attach scores with `ab --quality
   scores.json` (`{ "<session prefix>": <number> }`). The report prints a warning when a
   speed comparison has no quality column.
5. **Report the spread, not only the median.** A median from five samples with a 4×
   range is not a result.
6. **One claim per run.** If a run shows both faster and worse, the claim is "faster and
   worse", not the half you liked.

## The synthetic task family

Four tasks, each small enough to run in minutes and gradeable without judgement calls.
They live in the runner's own scratch repository, never in this one:

| id | task | pass criterion |
|---|---|---|
| T1 | audit a schema: list every required field of N documents and flag the ones not produced by the code | exact list, no extras |
| T2 | repair a failing fixture: one test fails, the cause is in a generated file | test green, generator unchanged |
| T3 | measure a value: report a number the code computes at runtime (not in a doc) | number matches, method stated |
| T4 | review a patch and give a verdict with two findings | verdict matches the seeded defect, findings cite lines |

T1 and T3 are dominated by reads; T2 by edits and a test loop; T4 by reasoning over text.
That mix is deliberate: a tool-surface change shows up differently in each.

## Recording a run

```
node bin/dsh-meter.mjs session <session-dir> --json runs/T3-arm-A-1.json
node bin/dsh-meter.mjs ab --a <arm A prefix> --b <arm B prefix> --root ~/.dsh/sessions --quality scores.json
```

Keep the JSON reports with the task definition and the scores. A benchmark result without
its meter report is an anecdote.

## Status

Every task in `tasks/` and every protocol in `protocols/` is **NOT RUN** as of the
0.1.0 commit. The numbers quoted in `../research` come from single-machine runs recorded
elsewhere; they are historical and must never be attached to T1–T4 as if they had been
produced by these tasks.

Licence: CC BY 4.0 for this document; the task prompts and protocols are meant to be
copied into a run as they are — see [LICENSE-DOCS](../LICENSE-DOCS).
