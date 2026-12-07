# Research

Five studies, one per question the project actually asked. Each note states the sample
size, the conditions, the status of its claims and what would be needed to reproduce it.

Status vocabulary, used consistently:

- **measured** — numbers came out of the meter, with a stated sample and conditions.
- **functionally confirmed** — the mechanism works (a flag changes behaviour, a schema
  disappears from the surface). Not a speed claim.
- **computed** — arithmetic over measured inputs and an assumption. An estimate.
- **negative** — measured, and the result was *no improvement* or *worse*.
- **untested** — a plan with a method, no result yet. Never presented as a finding.

The studies share one rule: percentages of independent optimisations are never summed,
and "the start context got smaller" is never written as "development got faster".

| note | question | strongest status in it |
|---|---|---|
| [01](01-tool-surface-on-demand.md) | does moving rarely used tools out of the schema save prompt? | measured |
| [02](02-reasoning-effort.md) | does reasoning effort actually change time and quality? | functionally confirmed |
| [03](03-executors-native-vs-ptc.md) | is a code executor faster than one call per step? | negative (preliminary) |
| [04](04-editor-batching.md) | how much would batching editor calls save? | computed (upper bound) |
| [05](05-observability-of-the-harness.md) | which metrics does the harness log at all? | measured (availability) |

What is deliberately absent: the private project's tasks, code, paths, session ids and
found defects. The studies were run on real work; their numbers are reported here as
aggregates only.

## What each study can and cannot support

| study | status of the evidence |
|---|---|
| [01](01-tool-surface-on-demand.md) | measured on real logs; the three probes are separate sessions, so the deltas are not a controlled experiment |
| [02](02-reasoning-effort.md) | measured: a controlled High/Low series (n = 3 vs n = 2 per task) plus a one-off pilot; `Off` was never measured in a controlled series |
| [03](03-executors-native-vs-ptc.md) | measured: eight runs, n = 2 per arm and task, no randomisation |
| [04](04-editor-batching.md) | computed upper bound only; the experiment is **NOT RUN** |
| [05](05-observability-of-the-harness.md) | availability matrix measured; the metric definitions are derived from the logger's code |

None of the studies can be reproduced from the fixtures in this repository alone: the
fixtures demonstrate the meter, while the studies need real session logs from a machine
that ran the harness. The benchmarks in `../benchmarks/tasks` are the reproducible
counterpart and none of them has been run yet.

Licence: CC BY 4.0 — see [LICENSE-docs](../LICENSE-docs).
