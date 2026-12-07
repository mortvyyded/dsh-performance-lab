# Protocol — reasoning effort grid (High / Low / Off)

**Status: PARTIALLY RUN historically, NOT RUN as designed.**
What exists: a controlled two-arm series on three tasks — High n = 3, Low n = 2 per task
([research/02](../../research/02-reasoning-effort.md)) — and three cells of a planned
3 × 3 × 3 grid that was stopped. **No controlled Off runs exist.** The synthetic grid has
never been run.

## The design that is still wanted

| factor | levels |
|---|---|
| effort | `high`, `low`, `off` |
| task | T1, T3 (read-dominated) and T4 (judgement) |
| repetition | 3 per cell, interleaved |

27 cells. The historical attempt ran three cells of one task and stopped; three cells are
not a comparison and are never reported as one.

## How to set the effort per run without touching a profile

Pass it to the run explicitly (a delegation parameter or a task-level setting), then prove it
from the log rather than from the command line:

```
request/header { config: { reasoningEffort: "low" } }
```

If the header says something else, the run is not that arm — delete it, do not reclassify it.
This exact check mattered: the profile default was `low` while everyone believed the runs
were `high`.

## What to record per run

`grossMs`, `modelMs`, `reasoningMs`, `reasoningChars`, `outputTokens`, quality score, and the
cache hit rate (`cachedInputTokens / (cached + uncached)`). A cold-cache run is reported
separately, never mixed into an arm.

## Reading the result

- Reasoning time is expected to fall with effort; that is not a speed claim until `grossMs`
  falls too, at equal quality.
- Quality is the deciding column for judgement tasks (T4). For lookup tasks (T1, T3) a
  difference in quality is a bug in the task, not a finding.
- A quality drop on T4 of one severity step is larger than any time saving this protocol can
  measure with five samples, and should be reported in the same sentence.

## Why Off is included

Because "off" is not "low with zero reasoning": it is a different configuration that some
models treat as a different mode. The grid exists to find out whether it is a usable level at
all, not to rank it.
