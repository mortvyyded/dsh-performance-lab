# 05 — Which metrics a harness actually logs

**Question.** Before measuring anything: what does a session log contain, which questions
can be answered from it, which need a derived rule, and which are simply not there?

**Status.** **Measured availability.** The matrix was produced by reading the log-writing
code of one harness build (DeepSeek Harness 0.2.3-alpha.2) and then checking each cell
against real session logs. It is the reason `dsh-meter` declares `availability` per metric
instead of printing zeros.

## The three answers

| answer | meaning | example |
|---|---|---|
| available | the log carries it | `usage.cacheReadTokens`, `tool/call` timestamps, `request/header.tools` |
| derivable | arithmetic over available events; the rule must be stated | covered time, gap decomposition, prompt per turn |
| unavailable | declared and never filled | reasoning token counts |

## The matrix

| metric | availability | source |
|---|---|---|
| prompt tokens (input, cache, output) | available | `assistant/message.usage` |
| reasoning tokens | **unavailable** | declared field, no adapter fills it |
| thinking time | derivable | block timestamps in the stream |
| tool time | available | `tool/call` → `tool/result` |
| tool surface size | available | `request/header.tools` |
| on-demand catalogue cost | derivable | text of the system message, by marker |
| runtime tool additions | available | `tool-addition` events |
| compactions (native) | available | `compaction/summary` with usage |
| folds by an external compressor | derivable | markers in the tool result text |
| delegation parent/child | derivable | `subagent/catalog.childId` — there is no `parentSessionId` field on the session |
| executor (native vs container) | derivable | `tool/ptc-dispatch*` pairs |
| money | **unavailable** | needs external prices; never invented |
| request body | **unavailable** | not logged, so start-context composition is only partly visible |

## Containers, dispatch and leaves — the distinction that was got wrong

Four different things share the word "call", and conflating them produced a wrong number in
an earlier report:

| quantity | what it is | how it is counted |
|---|---|---|
| `run_code` container | one `tool/call` named `run_code` — the PTC executor | counted once as a tool call; its span is `containerMs` |
| `cua_run_code` container | the Computer Use layer's own container: same event shape, different author | counted as a container, **not** as PTC |
| dispatch | a `tool/ptc-dispatch` event: a nested tool invoked from inside a container | neither a container nor a tool call on the model's surface |
| nested call | any dispatch inside a container at depth ≥ 2 | counted in `nestedToolCalls` |
| leaf operation | a dispatch with no children | counted in `leafToolCalls`; its time is `leafToolSumMs` |
| union of intervals | overlapping leaf operations counted once | `leafUnionMs`, never added to `containerMs` |
| PTC vs CUA | executor classification | an executor is PTC only when `run_code` containers carry its dispatches; a session whose only containers are `cua_run_code` is **native** |

The rule the meter enforces: container time and leaf time are never summed, leaf time is
reported both as a sum and as a union, and "the model called 40 tools" means 40 dispatches,
not 40 model turns. Without these five separate numbers, "calls per step" is a number that
means nothing.

## Two lessons that changed the tool

1. **"Declared but never filled" is worse than missing.** A field exists in the schema, so a
   naive reader prints 0 and a report says "reasoning cost nothing". The contract therefore
   has an `unavailable` availability value, and the meter prints "unavailable" where a
   number would be a lie.
2. **The cheapest wrong metric is a heuristic with a cap.** An early metric measured
   "thinking between calls" as everything between two calls, capped at 120 seconds. It was
   not thinking: it included argument streaming, the tail of the previous step and any human
   pause, and the cap silently truncated real waits. Splitting the gap into named parts,
   with a reconciliation check that the parts add up to the whole, replaced it. The old
   metric is kept only as a deprecated field so old reports still parse.

## Reproducing

`session`, `surface`, `context`, `ptc` and `studio` print the availability of what they were
asked for. Run them on `fixtures/` to see what a log without a given piece of data looks
like: `fixtures/09-missing` has no usage at all, `fixtures/10-max-span` has a span that must
be excluded, `fixtures/11-zstd` is a compressed log.

---

Licence: CC BY 4.0 — see [LICENSE-docs](../LICENSE-docs).
