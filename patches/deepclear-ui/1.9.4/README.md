# DSH-UI-01 — "Running" label for DeepClear UI 1.9.4

A one-line patch for [`KUN-NNN/deepclear-ui`](https://github.com/KUN-NNN/deepclear-ui)
**1.9.4** (MIT, Copyright (c) 2026 DeepClear UI contributors).

## Change

`client.js`, line 1670:

```diff
-          const text = 'Deep thinking for ' + seconds + 's. . .'
+          const text = 'Running for ' + seconds + 's. . .'
```

| item | value |
|---|---|
| upstream | `deepclear-ui` 1.9.4, MIT |
| `client.js` before | `EB143FDB676F20D7BF215AFFB670FD1BC85A966163101D434841FEB12CBCC732` |
| `client.js` after | `09C6578078F4E7380B3B37124B87B8350A31ECA4F0CC551CCA69C2623A1B16E6` |
| patch | `01-running-label.patch` (CRLF, marked `-text` in `.gitattributes`) |

The timer (`elapsedOf`, `clock`, `data-chat-running`), CSS and the host status line
are unchanged. The patch only changes the visible text drawn by DeepClear's canvas
overlay. With `thinkingLabel=false`, the host line is still shown as before.

## Apply

Back up the installed package first. The upstream `client.js` is CRLF, so apply with
line-ending conversion disabled:

```sh
git -c core.autocrlf=false apply --check -p1 01-running-label.patch
git -c core.autocrlf=false apply -p1 01-running-label.patch
node --check client.js
```

Run from a clean `deepclear-ui` 1.9.4 package root. Stop if the base hash differs.
Then copy `client.js` into the DSH profile and restart DSH yourself. To roll back,
restore the backed-up `client.js` or reinstall the upstream package. No installer or
rollback script is shipped because they depend on local profile and checkpoint layouts.

This diff targets DeepClear UI 1.9.4 only; a newer release may replace `client.js` and
require a fresh review. There is no automated unit test for this one-line change; the
offline checks are the hash/`git apply` round-trip and `node --check`.

## Licence

The upstream package is MIT, Copyright (c) 2026 DeepClear UI contributors, and is not
redistributed here: only the diff, `.gitattributes` and this README are published.
Our own patch material is offered under this repository's MIT licence. If you
redistribute a patched package, keep the upstream copyright and licence text. See the
repository root `LICENSE` and `THIRD_PARTY_NOTICES.md`.
