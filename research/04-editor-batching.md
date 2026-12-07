# 04 — How much could batching Roblox Studio calls save?

**Question.** A session that drives Roblox Studio through MCP produces long sequences of
"read one value, then read another". If those reads were batched into one call, how much
wall-clock time would disappear?

**Status.** **Computed upper bound. No experiment was run (NOT RUN).** The numbers below
are an estimate built from measured logs; they are not an improvement that was achieved,
and no percentage from this note may be quoted as a result.

## Method (and why it is a bound, not a forecast)

From six real sessions the meter reported, per session: Studio calls, Studio tool time,
model thinking time between Studio calls, and how many of those steps contained exactly one
call. A pair of consecutive Studio reads with short results (≤ 1500 characters) and a short
gap (≤ 15 s) was counted as batchable; its tool time and its gap were summed. That sum is
the ceiling: it assumes every pair merges perfectly, that no information is needed between
the two reads, and that the merged call costs nothing extra.

| session | Studio calls | tool time | thinking between | steps with one call | bound on tool time | bound on thinking |
|---|---|---|---|---|---|---|
| C1 | 60 | 190.8 s | 419.3 s | 59/60 | 67.6 s (35 %) | 101.6 s (24 %) |
| C2 | 42 | 142.2 s | 213.3 s | 41/42 | 17.9 s (13 %) | 56.5 s (26 %) |
| pilot C | 64 | 123.8 s | 454.0 s | 51/64 | 53.2 s (43 %) | 122.1 s (27 %) |
| long session 1 | 1063 | 4289.3 s | 7888.8 s | 1059/1063 | 686.2 s (16 %) | 928.7 s (12 %) |
| long session 2 | 477 | 2737.6 s | 3757.4 s | 474/477 | 559.9 s (20 %) | 565.4 s (15 %) |
| long session 3 | 249 | 372.5 s | 1382.9 s | 248/249 | 82.1 s (22 %) | 288.6 s (21 %) |

Two observations matter more than the percentages:

1. **The model, not the tool, is the bottleneck.** In every session, thinking time between
   calls exceeded tool time — often by 2–3×. Batching tool calls saves tool time directly
   and model time only by removing round trips.
2. **Almost every step contained exactly one call** (59/60, 41/42, 1059/1063, …). The loop
   is "one result → think → one call". That is the structure batching would change.

Repeated calls: 17–27 duplicates in the short sessions, 566 in the longest (one stop call
41 times, one play variant 25 times, one click target 27 times). Repetition is a symptom of
the loop, not of the tool.

## Why it stayed an upper bound

- A batched call must be atomic. Studio operations that change state cannot be merged with
  the reads that inform the next step — the whole point is the intermediate value.
- Merging several Studio calls into one script improves throughput but worsens error
  granularity: one failing read hides which read failed.
- Roblox Studio executes work on its main thread; batching does not remove that cost, it
  may only pipeline it.

## The experiment that was specified and not run

Three scenarios, each needing two arms with the same task, a frozen tool surface and the
meter's `studio` block for gap decomposition:

1. **UI geometry in play mode** — read five properties of four widgets; batched arm uses one
   call that returns all of them.
2. **Object state in edit mode** — inspect and then edit; the arm that batches must not
   merge the inspect with the edit that depends on it (a control arm proves the difference).
3. **Runtime regression** — a scripted check that fails, batched detection against one-call-
   per-check detection, measuring time to the failing assertion, not just total time.

Status of all three: NOT RUN. See
[`benchmarks/protocols/editor-batching`](../benchmarks/protocols/editor-batching.md).

## Reproducing

The six sessions cannot be republished (they are somebody's work). What can be reproduced
is the measurement: `studio` over your own sessions prints the same five gap components and
the reconciliation check. The bound itself is arithmetic, printed here so that anyone can
redo it with a different threshold.

---

Licence: CC BY 4.0 — see [LICENSE-DOCS](../LICENSE-DOCS).
