# 01 — Wall clock, decomposed

The only useful sentence about a slow session is "of the 355 seconds inside its turns,
230 were model steps, 142 were tools, 3 were covered by nothing measured" — and the
numbers must add up.

## The habit

1. Start with `session`: `grossMs`, `coveredMs`, `unattributedMs`. If unattributed is
   large, nothing else you measure will explain the session, because the log does not
   contain the missing interval.
2. Split covered time into model and tools. Both are measured; equal shares are common.
3. If tool time looks dominant, ask whether it is union or sum. `toolSumMs` double
   counts parallel calls on purpose. `toolUnionMs` is wall clock.
4. Only then look at individual tools.
5. Check `excludedSpans`. A single excluded 700-second pair can be the whole story of
   "the tool hung" — or of "the session was actually fast and one client never answered".

## Two mistakes worth naming

**Merging sessions.** Coverage is computed per session and summed. Merging sessions into
one timeline invents overlaps between them, and the union of two sessions is smaller than
either — in one reference case, 15 517 seconds instead of 1 549. If a total looks
impossibly small, this is why.

**Dividing by steps.** A step is a model iteration; a turn contains one or more steps;
one step can contain several tool calls. "Seconds per call" computed as time / steps is
not a per-call time. The reference sessions had 63 steps and 118 calls in one session.

## What to write down

For every quoted number: the command, the session, the window and the exclusions. A
number without its window is a rumour.

Licence: CC BY 4.0 — see [LICENSE-DOCS](../LICENSE-DOCS).
