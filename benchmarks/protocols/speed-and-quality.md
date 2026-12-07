# Protocol — speed and quality comparison

**Status: NOT RUN for the synthetic tasks.** The only runs this protocol describes are in
`research/`, and their numbers are historical: they came from private work, they are not
reproducible here, and they must never be quoted as results of T1–T4.

## What a comparison needs

1. **A frozen configuration.** Same harness build, same preset, same provider and model,
   same reasoning effort, same tool surface. Record the surface with
   `node bin/dsh-meter.mjs surface <session-dir>` before the first run; a differing
   `surfaceTools` between arms invalidates the comparison unless the surface *is* the
   variable.
2. **One variable.** If the surface is the variable, quality, prompts and model stay fixed.
   If effort is the variable, the surface and prompts stay fixed.
3. **At least five repetitions per cell.** Two is an anecdote; the historical n = 2 studies
   are labelled preliminary for that reason.
4. **Interleaved ordering.** ABAB…, or a random order recorded in the run log. Never all of
   one arm, then all of the other: cache warmth and time-of-day are confounded otherwise.
5. **A quality score per run**, attached with `ab --quality scores.json`. A speed
   comparison without quality is not a comparison, and the report prints a warning when the
   column is empty.
6. **The spread, not only the median.** Print min and max per cell; a median from five
   samples with a 4× range is not a result.

## Procedure

```
# 1. freeze and record
node bin/dsh-meter.mjs surface <first session of the arm> --json runs/armA-surface.json

# 2. run the task with the same prompt, five times per arm, interleaved

# 3. one report per run
for s in <session dirs>; do node bin/dsh-meter.mjs session "$s" --json "runs/$s.json"; done

# 4. compare
node bin/dsh-meter.mjs ab --a <arm A prefix> --b <arm B prefix> --root ~/.dsh/sessions \
  --quality scores.json
```

## What may be concluded

- A difference in `grossMs` medians, with the spread, plus a quality column.
- A difference in the mechanism that is visible in the log (fewer model calls, a smaller
  `surfaceChars`, fewer steps) — that is a mechanism result, not a speed result.
- Nothing about money: prices are external and are not recorded by the meter.

## What may not be concluded

- That two optimisations add up. Independent percentages never sum.
- That a smaller start context is a faster task. It is a smaller start context.
- That a six-run signal on one model generalises to another model or a cold cache.
