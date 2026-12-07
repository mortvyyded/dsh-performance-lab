# Protocol — Roblox Studio batching

**Status: NOT RUN.** The bound in
[research/04](../../research/04-editor-batching.md) was computed from historical logs; no
controlled experiment exists, and no percentage from it may be quoted as a result.

## The variable

One arm issues one Studio call per read (`studio_exec` with `return`, one value at a time).
The other arm issues one call per group of reads (one `studio_exec` returning a table, or
`studio_layout` / `studio_inspect full:true` where they return the whole subtree). Everything
else — prompt, task, model, effort, editor state — is identical.

## Three scenarios

| id | scenario | what is timed | control that must exist |
|---|---|---|---|
| S1 | UI geometry in play mode: five properties of four widgets | time to a correct geometry table | the batched arm must not use `studio_layout` if the control arm cannot |
| S2 | object state in edit mode: inspect then edit five instances | time to the edited state, verified by a read-back | the inspect and the edit stay separate in both arms — merging them hides the dependency |
| S3 | runtime regression: a scripted check that must fail at a known assertion | time to the failing assertion, not total time | the same assertion must be reached in both arms |

## Rules

- Studio must be in the same mode (Edit or Play) at the start of every run, and the mode is
  recorded. Edit and Play results are never compared.
- A run that leaves Studio dirty (unsaved changes, camera moved, HUD hidden) is discarded
  and the reason recorded.
- Tool errors are counted separately: a batched call that fails hides *which* read failed, so
  the error rate must be reported next to the time.
- Five repetitions per arm per scenario, interleaved.

## Collecting

```
node bin/dsh-meter.mjs studio <session-dir> --json runs/S1-armA-1.json
```

`studio` prints `calls`, `toolSumMs`, `e2eMs`, and the gap decomposition with its
reconciliation check. Report the reconciliation result: a gap that does not add up means the
run is not usable.

## What the bound already tells you

Tool time is a minority of the wall clock in every historical session, and almost every step
contains exactly one call. So the expected saving is bounded by tool time plus the round
trips removed — not by the session duration. If an experiment reports a saving larger than
that bound, the measurement is wrong before the result is interesting.
