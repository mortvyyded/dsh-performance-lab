# 01 — Moving rarely used tools out of the schema

**Question.** An MCP server with a large tool set puts every schema into every request.
Does loading them on demand actually reduce the prompt, and by how much?

**Status.** The prompt sizes are **measured** from provider usage blocks of logged
sessions. The mechanism — a catalogue block in the system message, a `load_tools` loader,
tools added at runtime — is **functionally confirmed**. The claim "and therefore
development is faster" is **not made**: not one second of elapsed work time was
attributed to this change, and no percentage below is a speed result.

## Method

Three states of the same workspace, same provider, model, reasoning effort and preset,
read back from session logs of real sessions (not re-run):

| state | what changed |
|---|---|
| A | baseline: every MCP server's tools in the request header |
| B | one server (11 tools) moved on demand, with a catalogue block |
| C | a second server (14 tools) moved the same way |

The number compared is the prompt the provider read in the first request of a session:
`usage.inputTokens + usage.cacheReadTokens`. Cold-cache sessions were logged per state so
that a warm cache cannot flatter the difference. n = 3 warm sessions per state (A: 3 + 1
cold, B: 3 + 1 cold, C: 2 + 1 cold); the medians printed by the meter hide a small spread
(35 172–35 259 tokens in state B), which is a range, not a distribution.

## Results

| state | tools | schema chars | system chars | prompt tokens |
|---|---|---|---|---|
| A | 113 | 103 238 | 10 891 | 38 382 |
| B | 103 | 90 372 | 12 991 | 35 222 (median of 3) |
| C | 90 | 74 685 | 14 949 | 30 581 (median of 3) |

- A → B: **−3 160 tokens (−8.2 %)**
- B → C: **−4 641 tokens (−13.2 %)**
- A → C: **−7 801 tokens (−20.3 %)**, measured directly on state C, not summed from the
  two rows above.

## Schema volume against catalogue volume

The saving is a difference of two quantities, and they must be reported separately:

| step | schema characters | catalogue characters added to the system message | net characters |
|---|---|---|---|
| A → B | −12 866 | +2 100 (11 catalogue entries) | −10 766 |
| B → C | −15 687 | +1 958 (14 catalogue entries) | −13 729 |
| A → C | −28 553 | +4 058 | −24 495 |

So the prompt did not fall by the schema saving; it fell by the schema saving minus the
catalogue the model now has to read instead. The observed characters-per-token ratio
differed between the steps (3.41 and 2.96) and is reported as observed, never as a
constant.

## What a catalogue entry costs, and when it is a loss

About 190 characters per entry for the 11-tool server and 140 for the 14-tool one,
against roughly 914 characters of schema per tool on average in state A
(103 238 / 113). At those sizes even a one-tool server is slightly cheaper on demand,
and the saving grows with the server. The loss case is the opposite one: a catalogue whose
descriptions are long, or a server the task needs on every turn, where the loader call and
the extra round trip cost more than the schema it replaced. Neither case was measured —
they are arithmetic from the two numbers above.

## Limits

- **One machine, one model, one provider, one harness build.** Absolute numbers are not
  transferable; the direction is.
- **Different sessions, not a controlled experiment.** Each state is a different set of
  real sessions with different tasks, so the difference is a property of those sessions
  as recorded. Only one variable was changed deliberately per step — the server's tool
  loading mode — but the tasks were not held constant, and no arm was randomised.
- **The catalogue is partly responsible for the system-message growth**; reasoning tokens
  are not logged, so the reduction cannot be split into "what the model had to read" and
  "what it had to think about".
- **A loaded on-demand tool does not stay loaded.** Every turn that needs it pays the
  loader call again; that cost is visible as an extra round trip and was not converted
  into a time figure.

## Reproducing

The fixtures cannot reproduce this study: it needs real MCP servers with real schemas.
What the fixtures do reproduce is the measurement — `surface`, `context` and `session`
over `fixtures/01-*` and `fixtures/06-*` exercise the same code paths, including a
catalogue block and a runtime tool addition.

## What this note does not claim

No speed improvement, no money saving (prices are external and were never entered), and
no addition of −8.2 % and −13.2 %. The −20.3 % is one measured row, not a sum.

---

Licence: CC BY 4.0 — see [LICENSE-DOCS](../LICENSE-DOCS).
