# Security

## What this project does with data

`dsh-meter` reads session logs from paths you give it and writes a report to a path you
give it. It makes no network requests, has no dependencies and executes nothing from the
log. A malicious session log can still mislead a reader — it is data, not code — but it
cannot execute.

## Reporting a vulnerability

Open a private security advisory on the repository, or write to the maintainer listed in
the repository metadata. Do not open a public issue with a working exploit.

Please include: the command, a minimal log fragment (intervals without real content), and
what you expected. If the fragment contains anything private, replace the values — the
timing shape is usually enough.

## What counts as a vulnerability here

- A path traversal or write outside the target paths of `--json` / `--md`.
- A log that makes the tool read a file it was not asked to read.
- A report that leaks more than the session's own name (for example an absolute path, a
  prompt fragment, a credential stored in the log).
- A crash loop on a malformed line that cannot be skipped.

A wrong number is not a security issue, but it is a bug worth an issue: see
[CONTRIBUTING.md](CONTRIBUTING.md).

## What is out of scope

- The privacy of somebody's own session directory: the tool does not delete, redact or
  transmit logs.
- Third-party plugins and patches: report the defect to their maintainers. The patches in
  `patches/` are offered upstream, and their READMEs say what they change.

## Scanner

`node scripts/check-export.mjs` is a floor, not a guarantee. The project's rule is that a
human reads every document before a public commit.
