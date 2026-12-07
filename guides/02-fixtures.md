# 02 — Fixtures before sanitised logs

A real session log, with the names replaced, is still a transcript: it keeps the shape of
somebody's work, their mistakes, their code and their opinions. Replacing `Alice` with
`user-1` does not make it publishable.

## The alternative

Generate the log. `scripts/generate-fixtures.mjs` writes fourteen synthetic sessions from
declared intervals:

- the provider, model, workspace and project names are invented;
- every timestamp is relative to one fixed base;
- every expected value in `fixtures/manifest.json` was computed **by hand** from the
  intervals, never by running the meter.

That last point is what makes the fixtures a test rather than a snapshot: if the meter
and the hand arithmetic disagree, one of them is wrong and a human has to decide which.

## Rules

1. A fixture declares what it covers (`coversRequirement`) so a hole in the test suite is
   visible.
2. Regenerating is allowed; editing a fixture by hand is not. `--check` fails when the
   files on disk differ from what the generator writes.
3. A fixture never contains a real path, a session id, a person or a project name — there
   is a test that greps for exactly those.
4. When a bug is found in a real session, reproduce it as a fixture first, then fix it.
   A fixture that fails is documentation with teeth.

## When you do need a real log

Keep it out of the repository. Run the meter on it locally, quote aggregates in a note,
and if a case is worth keeping, reduce it to intervals and add it to the generator.

Licence: CC BY 4.0 — see [LICENSE-docs](../LICENSE-docs).
