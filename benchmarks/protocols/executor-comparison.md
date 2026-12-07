# Protocol — executor comparison (one call per step against a code container)

**Status: NOT RUN for the synthetic tasks.** The historical comparison is in
[research/03](../../research/03-executors-native-vs-ptc.md): n = 2 per arm, not randomised,
unequal arms. Its numbers are historical and do not transfer to T1–T4.

## The two arms

| arm | surface | what it can reach |
|---|---|---|
| native | every tool on the surface | everything, one call per step |
| container | a single `run_code` tool | whatever the container's tool dispatcher exposes; editor, MCP and desktop tools only as listed leaf operations |

The asymmetry is the first thing to write down. If an arm cannot reach a tool the task
needs, the task is not comparable and must be dropped, not scored zero.

## Activation

A container arm is only valid if the executor can be selected through a **supported** path
and the run proves it: `request/header.header.tools` must contain exactly the container tool
(and `tool/ptc-dispatch*` events must appear in the log). A run activated by editing a
profile out of band is marked "unsupported activation" and reported as such — the historical
study had exactly that defect.

## Ordering and sample

- Five repetitions per arm per task, interleaved ABAB… inside each arm's block, and the
  block order rotated between tasks.
- Both arms must use the same prompt, model, effort and task snapshot. Record the snapshot
  digest.

## Metrics to report, per arm, as medians with min/max

| metric | command | why |
|---|---|---|
| `grossMs`, `modelMs`, `reasoningMs` | `session` | the actual time |
| model calls per step | `session` | the mechanism the container changes |
| `containerMs`, `leafToolSumMs`, `leafUnionMs`, `maxDepth` | `ptc` | how much of the container was real work |
| invalid tool calls inside the container | `ptc` | a container hides which call failed |
| quality score | manual | speed without quality is not a result |

Note: container time and leaf time are never added. A session whose only containers are
`cua_run_code` is native for the purposes of this protocol.

## What may be concluded

A difference in time at equal quality, or a difference in quality at equal time, with the
spread. Nothing universal: the surfaces differ, and a study on one model with warm cache
says nothing about another.
