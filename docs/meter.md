# Using dsh-meter

Every command reads session logs and prints either a table or a JSON report. Nothing is
written outside the two paths you name (`--json`, `--md`), and nothing is sent anywhere.

## Finding a session

```
node bin/dsh-meter.mjs session "~/.dsh/sessions/--C-Users-me-project--/2026-12-06T12-00-00-000Z-example"
```

`<dir|prefix>` accepts a full directory, a directory name, or an unambiguous prefix of
one. `group`, `--root` and `ab` resolve names the same way. When a prefix matches more
than one session, the command stops and lists the candidates instead of guessing.

`--root` defaults to `~/.dsh/sessions`. Session directories are searched recursively for
`session.v<number>.jsonl` and `session.v<number>.jsonl.zstd`.

## Commands

### `session <dir|prefix>`

One session, end to end: wall clock, coverage, model/tool split, duplicates, tokens,
start context, surface size, executor, compactions, warnings. This is the view to read
first when something feels slow.

```
session           01-basic
gross             6.0 s
covered           4.5 s   active 4.5 s   waiting 0.0 s
unattributed      1.5 s   (25.0% of the turn)
model             2.9 s   tool 1.6 s   duplicated 0.0 s
ttft median       50 ms
prompt start      10 000 tokens
surface           3 tools / 1 234 chars
executor          native
```

### `group [dirs...]`

Several sessions with totals and medians. Filters: `--limit N` (newest), `--since
YYYY-MM-DD`, `--after <ISO timestamp>` (both compare against the session's last write
time). Sessions are summed, but medians are per session, and `reconcile` is reported
when the sums do not add up to the totals — a signal that one session was skipped.

### `ab --a <spec> --b <spec>`

Two arms side by side: median, spread and the difference in each metric, plus model
calls per turn and output tokens per tool call. `--quality <file.json>` attaches an
external quality score per session, because a speed comparison without quality is not a
comparison. The report says so when quality is missing.

### `studio <dir|prefix>`

Roblox Studio round trips only (tool names matching `studio_` and `roblox_`): how many calls,
how much tool time, the end-to-end span from the first call to the last result, the gaps
between calls, and how those gaps decompose into reasoning, the rest of the model step,
other tools, waiting and unattributed time. `gapsReconcile` must be zero; when it is not,
the decomposition does not explain the gap and the gap total is the number to trust.

### `surface <dir|prefix>`

The tool surface offered at the last request that carried a header: count, characters,
estimated tokens, groups by prefix, the largest schemas, the most called tools and the
ones never called. Tools added at runtime (on-demand catalogues) are listed separately
with the catalogue text they cost — they are not in the header, so a raw header diff
would miss them.

### `context <dir|prefix>`

Start-of-session context and its growth: the first provider-answered request, prompt
tokens per turn, peak, compactions (automatic vs command-driven), folded blocks and the
shadowed token count, plus what the tool cannot see (the request body is not logged).

### `ptc <dir|prefix>`

`run_code` containers: nested calls, leaves, container time against leaf time
(`leafToolSumMs` counts overlaps, `leafUnionMs` does not), parallel pairs, depth, and
unfinished or orphaned dispatches. A container whose leaf time is far below its container
time spent that time in the orchestrator, not in tools.

### `contract`

Prints the metric contract as a table: `metric | unit | source | window | aggregation |
availability | kind`. The same data is in [`schema/metrics.contract.json`](../schema/metrics.contract.json),
and a test fails if the code and the file drift apart.

## Options

| option | meaning |
|---|---|
| `--json <file>` | write the JSON envelope (schema in [`schema/report.schema.json`](../schema/report.schema.json)) |
| `--md <file>` | write a Markdown report instead of printing it |
| `--root <dir>` | sessions root; default `~/.dsh/sessions` |
| `--max-span <minutes>` | the longest believable single span; longer spans are excluded and listed, default 10 |
| `--gap-cap <seconds>` | cap for the deprecated `thinkingBetweenCallsMs` heuristic only, default 120 |
| `--limit N` | newest N sessions for `group` |
| `--since DATE` / `--after ISO` | modified-since filters for `group` |
| `--quality <file.json>` | `{ "<session prefix>": <score> }` for `ab` |

## The JSON envelope

```jsonc
{
  "schemaVersion": 1,
  "tool": "dsh-meter",
  "version": "0.1.0",
  "command": "session",
  "generatedAt": "2026-12-07T12:00:00.000Z",
  "input": { "root": "…", "sessions": ["01-basic"], "options": { "maxSpanMs": 600000 } },
  "sessions": [ { "session": "01-basic", "role": "parent", "metrics": { … }, "warnings": [] } ],
  "aggregate": { … },
  "notes": [ "…" ]
}
```

Session directories are reported by name, never by full path. A session's own directory
name is what the log calls it; if you need the mapping, keep it yourself.

## Exit codes

| code | meaning |
|---|---|
| 0 | report written |
| 1 | nothing to report (no session matched, no usage found) — the message says which |
| 2 | bad usage: unknown command, missing required option, unreadable file |

## Limits worth knowing before you quote a number

- Coverage is computed **per session** and summed. Merging sessions into one timeline
  invents overlaps that never happened and understates every total.
- `toolSumMs` double counts parallel calls on purpose; `toolUnionMs` is the wall-clock
  view. Use the second one for "how long did tools take".
- `--max-span` is a detector, not a filter: a span longer than the threshold is kept in every
  sum and listed under `longSpans`. The old exclusion is available only through
  `--exclude-over-span`. Excluding is honest; clamping would silently hide a hung call.
- `--gap-cap` exists only because an older metric used it. The gap decomposition does
  not use a cap.

## Validity of the numbers

What each field means, which defect classes were fixed before the 0.1.2 release, and what remains
approximate is in [meter-validity.md](meter-validity.md); the replay evidence and its limits are
in [meter-verification.md](meter-verification.md).

## Port from an earlier implementation

The port was checked on six finished historical sessions by running both programs with
`session --json` and diffing the structured output. Every timing and token metric matched
exactly — `grossMs`, `coveredMs`, `modelMs`, `reasoningMs`, `toolSumMs`, steps, calls,
`outputTokens`, cached and uncached input, characters per block. The live sessions were
left out on purpose: they were still being written.

Four differences remain, and all four are presentation:

| difference | old | new | why |
|---|---|---|---|
| `context.budget.verdict` | `ok` or `signal` with fixed thresholds | always `null` | a public tool has no business deciding when somebody's session should stop |
| `context.budget.warnings` | threshold warnings plus fold notes | fold notes only | same reason |
| `context.budget.repeats` | counted | removed | it was a placeholder that never became a metric |
| `ratios` key | `tools‑wait/covered` | `tools-wait/covered` | the old key carried a non-breaking hyphen that broke grep |
