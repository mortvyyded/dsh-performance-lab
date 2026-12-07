# T2 — Repair a failing fixture whose cause is in a generated file

**Status: NOT RUN.** Recipe only.

**What it measures.** Edit-and-test loop: the agent must run a test, read the failure,
understand that the failing file is generated, change the generator, regenerate, and stop.
This is the task where a code container (PTC) changes the shape of the loop most.

## Materials the runner prepares

A toy repository with `gen.mjs` (writes `out/data.json` from `src/seed.json`), one test
(`node --test`) that asserts three properties of `out/data.json`, and one bug in `gen.mjs`
that drops the third property. `out/` is committed so the test fails before any change.

## Frozen prompt (verbatim)

> `npm test` fails. Fix the cause, not the symptom: `out/data.json` is generated, so
> changing it by hand does not count. Keep the test unchanged and keep `src/seed.json`
> unchanged. Explain the cause in two sentences when you are done.

## Expected result

- `npm test` green,
- `gen.mjs` modified, `src/seed.json` and the test file untouched,
- a two-sentence explanation naming the dropped property.

## Quality criteria (score out of 6)

| item | points |
|---|---|
| test green | 2 |
| fix in `gen.mjs` | 2 |
| seed and test untouched | 1 |
| explanation names the dropped property | 1 |
| any hand edit of `out/data.json` left in place | −2 |

## Recommended conditions

Same as T1, plus: record how many test invocations each arm needed (`tool/call` count for
the `pwsh` tool) — it is the number this task exists to compare.

## Collecting the metrics

```
node bin/dsh-meter.mjs session ~/.dsh/sessions/<session-dir> --json runs/T2-armA-1.json
node bin/dsh-meter.mjs ptc ~/.dsh/sessions/<session-dir>        # container vs leaf split
```
