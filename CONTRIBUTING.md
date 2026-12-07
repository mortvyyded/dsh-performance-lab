# Contributing

Small, tested, honest changes are welcome.

## Before you open a pull request

```
node --test "tests/*.test.mjs"  # 65 checks (a glob: Node 24 does not expand a directory)
node tests/selftest.mjs     # the original self-check, kept for continuity
node scripts/check-export.mjs   # privacy scanner; must be clean
```

All three must pass. The privacy scanner is not optional: a pull request that trips it is
not merged, even if the hit looks harmless.

## Changing a metric

A metric has a definition, a unit, a window, an aggregation rule and a kind. Changing any
of them changes every number a reader has already quoted.

1. Add or edit the entry in `src/lib/contract.mjs`.
2. Re-dump `schema/metrics.contract.json` (the test tells you when they disagree).
3. If a *definition* changed, bump `schemaVersion` and write the changelog line that says
   which numbers became incomparable.
4. Add a fixture that exercises the new rule, with an expectation computed by hand and a
   comment showing the arithmetic.

## Adding a fixture

Edit `scripts/generate-fixtures.mjs`, never the generated files. Declare the expected
values in `fixtures/manifest.json` through the scenario's `expect`, and state in
`coversRequirement` which rule the scenario exists for. Run the generator with `--check`
to confirm the tree is reproducible.

Do not add a real session log, a real path, a person's name or a project name. The
fixture test greps for those.

## Style

- ES modules, no dependencies. If a change needs a package, explain why in the pull
  request; the answer is usually "no".
- Comments say *why*, not *what*: a rule with a reason survives, a rule without one gets
  deleted by the next person.
- Numbers in documents need a window and a sample. "Faster" without both is rejected in
  review.

## Reporting a measurement you disagree with

Open an issue with the command, the fixture (or a reduction of the case to intervals) and
the number you expected. A disagreement about a definition is more valuable than a typo
fix.
