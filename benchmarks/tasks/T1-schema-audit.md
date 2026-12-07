# T1 — Audit a schema and list what the code does not produce

**Status: NOT RUN.** This is the recipe; no synthetic run has been recorded yet. Nothing
below is a measurement, and no historical number from the private studies attaches to it.

**What it measures.** Read-dominated work: many files read, few edits, an exact list as
the answer. A tool-surface change (more or fewer schemas, on-demand catalogues) shows up
here first, because the task is almost pure reading.

## Materials the runner prepares

A toy repository of 8–12 small JSON documents and one 150-line program that produces
them. Three documents must carry a field the program never writes, and one document must
carry a field the schema does not declare. Nothing about a real product: names are
`doc-01`…`doc-12`, the program is `render.mjs`.

## Frozen prompt (verbatim, one paragraph)

> In `docs/` there are JSON documents and in `render.mjs` the program that produces them.
> List every field each document requires, mark the fields the program never produces, and
> mark fields the program produces that no document declares. Answer as a table: document,
> field, produced yes/no, declared yes/no. Do not change any file.

## Expected result

A table of exactly the flagged fields: 3 (document, field) pairs not produced, 1 field not
declared. No extra rows, no missing rows.

## Quality criteria (score out of 6)

| item | points |
|---|---|
| all three not-produced fields named with document and field | 3 × 1 |
| the undeclared field named | 1 |
| no false positives (a field reported as missing that the program writes) | 2 |
| no file modified | −1 per modification |

Pass threshold for a comparison: 5/6. A run below 4/6 is not comparable with the others.

## Recommended conditions

One arm per condition being compared, five repetitions per arm, interleaved ABAB…, frozen
tool surface, same model and effort. Read-only: no writes, no network.

## Collecting the metrics

```
node bin/dsh-meter.mjs session ~/.dsh/sessions/<session-dir> --json runs/T1-armA-1.json
node bin/dsh-meter.mjs ab --a <prefix A> --b <prefix B> --root ~/.dsh/sessions --quality scores.json
```

Keep the JSON reports, the score file and the exact prompt next to each other.
