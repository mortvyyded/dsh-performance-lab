# DSH-TITLE-01 — auto-title policy for `dsh-auto-title` 1.7.0

A version-pinned patch for
[`WhatCannotBeSaid/dsh-auto-title`](https://github.com/WhatCannotBeSaid/dsh-auto-title)
**1.7.0** (MIT). It adds a deterministic policy layer around automatic session-title
generation while keeping the upstream provider flow.

## Target and hashes

| item | value |
|---|---|
| upstream | `dsh-auto-title` 1.7.0, MIT, Copyright (c) 2026 WhatCannotBeSaid |
| files touched | `lib/index.js`; new `lib/title-policy.js` |
| `lib/index.js` before | 87 692 bytes, `58C3C15BD629D677FBF7EF26FB049BB86ADF767D527A44F86112E0C670C82CE6` |
| `lib/index.js` after | 88 245 bytes, `33AB05EC67D3E65A4ADA320738ADE2888412547794868DFE900B63CE64144144` |
| `lib/title-policy.js` | 28 510 bytes, `452242EE5B01DD2048E8265C12FD94AF5D135AE25F6DB3BB7542E92A99942C74` |
| patch | `01-title-policy.patch` (LF) |

## What the patch does

- Keeps the user's title prompt and appends rules for Russian titles: Cyrillic is
  required, English technical terms and task IDs are allowed, and a deterministic
  CJK/script guard rejects Chinese, Japanese, Korean, full-width and CJK punctuation.
- Limits a generated title to **50 characters and 120 UTF-8 bytes** (target 25–40
  characters) and prefers `Project — Summary`. A separate service-word-only title is
  rejected; natural informative titles such as "Check signature" are allowed.
- Checks that task IDs from the latest message survive unchanged and does not rename
  a well-formed title on cosmetic changes. It skips the model call when an existing
  automatic title is already valid and no new task marker is present.
- Validates the answer before saving; at most one retry is made after an invalid
  answer. A `skip` result causes no second request.
- Preserves manual titles (`source.kind === 'user'`), upstream `SkipError`, storage,
  title events and `app.asar`. There is no bulk migration: only later automatic
  generations are affected.

The policy is heuristic. A model can still return an invalid answer after the retry,
in which case the upstream fallback/previous title is kept; the patch does not
guarantee a perfect title for every session. It was tested against 1.7.0 only.

## Profile configuration

The patch also expects the session-title host limit to be raised to 120 bytes in the
DSH profile's `cordis.patch.yml`. Merge this block with the existing configuration
rather than replacing the file:

```yaml
# DSH-TITLE-01: allow titles up to 120 UTF-8 bytes; policy caps at 50 chars.
- id: session-title
  name: "@deepseek-ai/dsh-session-title"
  config:
    fallbackMaxWords: 5
    fallbackMaxBytes: 40
    maxTitleBytes: 120
```

## Apply

Back up the installed `dsh-auto-title` package and profile configuration first. Apply
the diff to a clean upstream 1.7.0 package root; stop if the base hash differs:

```sh
git -c core.autocrlf=false apply --check -p1 01-title-policy.patch
git -c core.autocrlf=false apply -p1 01-title-policy.patch
node --check lib/index.js
node --check lib/title-policy.js
```

Then install the patched `lib/` into the DSH profile and restart DSH yourself. No
installer or rollback script is shipped: those depend on local profile and checkpoint
layouts. To roll back, restore the backed-up package files.

## Tests

The test uses only Node.js built-ins and needs no DSH session or desktop:

```sh
DSH_TITLE_LIB="/path/to/patched/dsh-auto-title/lib" \
  node --test test/title-policy.test.mjs
```

`DSH_TITLE_LIB` must contain the patched `lib/` directory, including the upstream
`title-format.js` and the new `title-policy.js`. The suite has 19 deterministic tests
covering prompt construction, parser forms, CJK rejection, length/byte limits, ID
preservation, retry/skip behaviour and manual-title protection.

## Licence

The upstream package is MIT, Copyright (c) 2026 WhatCannotBeSaid, and is not
redistributed here. Only the diff, our test and this README are published; our own
code (including the new `title-policy.js` content) is offered under this repository's
MIT licence. If you redistribute a patched package, keep the upstream copyright and
licence text. See the repository root `LICENSE` and `THIRD_PARTY_NOTICES.md`.
