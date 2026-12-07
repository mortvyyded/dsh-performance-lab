# 03 — Two executors: one call per step against a code container

**Question.** If the model writes one program that calls several tools instead of calling
one tool per step, does it finish sooner — and does it finish as well?

**Status.** **Negative and preliminary.** On the arm that mattered (technical review) the
container was faster and worse; on the other arm it was slower at equal quality. With two
sessions per arm, unequal arms and no randomisation, this is a signal to investigate, not
a verdict on either executor.

## What was measured

Same provider, model and reasoning effort in both arms, two frozen tasks, two runs per
arm and task, order A → B → B → A inside each arm:

| task kind | native median | container median | model calls per step (median) |
|---|---|---|---|
| A — mechanical multi-file work | 59.7 s | 80.5 s | 24.5 → 17 |
| B — technical review ending in a verdict | 127.1 s | 105.4 s | 25.5 → 13 |

Timer is `grossMs` per session. Quality, one rubric, applied per run:

| task kind | native | container |
|---|---|---|
| A | 12/12 and 12/12 | 12/12 and 12/12 |
| B | 10/10 and 8/10 (median 8.0) | 8/10 and 7/10 (median 7.5) |

## Reading it honestly

- The container **did** halve the number of model calls. The mechanism works.
- Fewer calls did **not** mean less time on task A: a container pays for its own
  orchestration, and its output is read back like any other tool result.
- On B the container was 17 % faster by median and **0.5 rubric points worse**. A
  half-point on a saturated key is one finding's severity, and at n = 2 it may be noise —
  which is exactly why no side is declared the winner.
- **The spread inside an arm is larger than the difference between arms**: the container's
  two B runs were 141.1 s and 69.7 s. With that spread, the sign of the B difference is not
  stable, and the A difference (26 %) rests on two runs each.
- **No universal claim.** The two arms are not equivalent by construction: the container
  arm's surface was a single `run_code` tool, the native arm's surface was 90 tools, and
  part of the work (MCP, editor, desktop, timeline tools) is reachable inside a container
  only as listed leaf operations. Neither executor is "better"; they expose different
  capabilities.

## Limitations of this comparison (given in full)

1. **n = 2 per arm and task.** The frozen key is saturated on A, so quality can only be
   distinguished on B.
2. **Ordering is not randomised.** Each arm ran its pair in the same sequence, so the
   second run of a pair always followed the first: cache warmth and fatigue are confounded
   with the arm.
3. **Unequal tool surfaces**, as described above.
4. **Activation was not a supported path.** The container arm was enabled by editing the
   profile; there is no supported switch in the application, and activation was observed
   to be unstable. A study on an unsupported switch does not describe normal use.
5. **One model, one provider, one harness build**, warm cache throughout.

## Container accounting (the part that generalises)

Container spans were mis-accounted for a long time: the container's own span was summed as
if it were tool time, and its nested calls were invisible. After the accounting fix, 59
containers in the history accounted for 4 107 s of container time while their leaf
operations accounted for 3 341 s — 81 % of container time was leaf work, the rest was
orchestration, and the container span must never be added to the leaf time.
(`ptc` in the meter reports exactly this split.)

Note that the 59 containers in that history are **not** all `run_code`: `cua_run_code` —
the container written by the Computer Use layer — shares the event shape and was the
majority. A reader who equates "container" with "the PTC executor" will overstate how much
of the history used PTC.

## Reproducing

[`benchmarks/tasks/T2`](../benchmarks/tasks/T2-fixture-repair.md) and
[`benchmarks/protocols/executor-comparison`](../benchmarks/protocols/executor-comparison.md)
give the recipe: at least five sessions per arm, interleaved ordering, a frozen tool
surface, an explicit note of what each surface can reach, and a quality score attached with
`ab --quality`. The fixture `fixtures/03-ptc` reproduces the accounting, not the study.

---

Licence: CC BY 4.0 — see [LICENSE-docs](../LICENSE-docs).
