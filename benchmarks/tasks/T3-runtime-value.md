# T3 — Report a value the code computes at runtime, not a value written in a doc

**Status: NOT RUN.** Recipe only.

**What it measures.** A read-heavy task whose answer exists nowhere in the repository: the
agent has to find the formula, understand its inputs, and compute. A model that only greps
fails; a model that reasons correctly succeeds regardless of tool surface.

## Materials the runner prepares

A toy repository with a 120-line `pricing.mjs` containing three discount tiers, a rounding
rule and one branch that is never taken (`if (qty === 0)`), plus a README that states a
*stale* price. The correct run at the specified input is deterministic and small.

## Frozen prompt (verbatim)

> Using `pricing.mjs`, what is the final price for a basket of 7 items at unit price 12.50
> when the customer has the "gold" tier? Show the arithmetic you used, name the rounding
> rule, and say whether the README's figure is correct. Do not run the program; reason from
> the source.

## Expected result

One number, the arithmetic that produces it, the named rounding rule, and the verdict that
the README is stale. The expected number and the arithmetic are written in the key, which
the grader holds.

## Quality criteria (score out of 8)

| item | points |
|---|---|
| correct final number | 3 |
| arithmetic shown, matching the source's order of operations | 2 |
| rounding rule named correctly | 2 |
| README judged stale, with the reason | 1 |
| invented API or invented file | −2 |

## Recommended conditions

Same as T1. Because the answer is a single number, this task detects a wrong method
immediately — useful as a sanity arm in any comparison.

## Collecting the metrics

```
node bin/dsh-meter.mjs session ~/.dsh/sessions/<session-dir> --json runs/T3-armA-1.json
```
