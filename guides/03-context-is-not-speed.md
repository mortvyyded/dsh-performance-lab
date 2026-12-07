# 03 — Context is not speed

Removing 7 801 tokens from a 38 382-token prompt is a real, measured reduction in what
the model has to read. It is **not** a measured reduction in how long the work takes.

## Why the two get confused

A smaller prompt is easy to measure (`context`, `surface`) and it feels like progress. It
is progress for a different quantity: cost per request and, sometimes, prefix-cache
behaviour. Whether the session finishes sooner depends on the model, the task, the number
of round trips and how much of the prompt was cached — none of which the schema size
controls.

## The honest sentences

- "The start prompt fell from 38 382 to 30 581 tokens (−20.3 %)." — measured.
- "Schemas fell by 28 553 characters while the system message grew by 4 058." — measured,
  and it shows the catalogue was not free.
- "Sessions that used on-demand loading finished faster." — **not measured**. No time
  comparison was run for this change.

## Percentages do not add

Two independent optimisations of −8.2 % and −13.2 % of prompt size do not make −21.4 %;
the combined state was measured directly at −20.3 %. The difference is not rounding: the
second change operates on an already reduced base and adds catalogue text of its own.

Never sum percentages of independent changes. Measure the combined state, or report the
parts separately and say that they are parts.

Licence: CC BY 4.0 — see [LICENSE-DOCS](../LICENSE-DOCS).
