# Draft: upstream issue and pull request

Status: **not submitted**. This file is a draft to paste, not a message that was sent.
Target repository: the one named in `dsh-computer-use-win`'s `package.json`
(`git+https://github.com/Yu-tao-Li/dsh-computer-use-win.git`), version 0.6.7.

---

## Issue

**Title:** Key combinations are sent with a fixed VK in non-US layouts; `verifyValue` cannot tell a swallowed keystroke from a typed one

**Body:**

Two independent problems, both reproduced on Windows 11 with a Russian (`ru-RU`, `0x0419`)
keyboard layout and the plugin's own MCP server.

1. **Combinations in a non-US layout.** A chord such as `Ctrl+A` is sent with a virtual-key
   code resolved through the current layout. With `ru-RU` active, `Ctrl+A` therefore does
   not reach the application as `A`; some widgets swallow the keystroke entirely. Single
   letters typed through `type_text` are fine — the failure is specific to chords and to
   non-alphanumeric keys.

2. **`verifyValue` cannot distinguish "sent" from "observed".** The value check returns a
   boolean-ish result, so a caller cannot tell whether the text was actually read back from
   the control or merely written to it. When a keystroke is swallowed, the call still reports
   success.

**Reproduction.** Open a control that accepts text (Notepad works), switch the keyboard
layout to `ru-RU`, call `click` then `type_text` with `Ctrl+A` and a replacement string.
Expected: the field content is replaced. Actual: on some controls the field is unchanged and
the call still returns success.

**Proposed behaviour.**

- Resolve chord keys through fixed virtual-key codes for `a`–`z` and `0`–`9` (they are
  layout-independent), and keep `VkKeyScanW` only for punctuation where the target character
  genuinely differs by layout.
- Return the verification outcome as a status rather than a boolean:
  `observed` (the text was read back), `mismatch` (read back, different — with both lengths),
  `sent` (no read-back was possible).

**Environment.** `dsh-computer-use-win` 0.6.7, Windows 11 24H2, `ru-RU` `0x0419`,
Node 22.15. A patch that implements the above is available as a diff against 0.6.7 in
`patches/dsh-computer-use-win/0.6.7/01-keyboard-and-verifyvalue/` in the
`dsh-performance-lab` repository; I can open a PR if the direction is acceptable.

---

## Pull request

**Title:** Send key chords with layout-independent VKs and report verification status

**Summary**

- `scripts/windows-uia.ps1`: chord keys for `a`–`z` and `0`–`9` now use fixed virtual-key
  codes; punctuation still goes through `VkKeyScanW`.
- `mcp/server.mjs`: `verifyValue` returns `verification = "observed" | "mismatch" | "sent"`,
  and a mismatch reports the expected and observed lengths.
- Test: `test/keyboard.test.mjs` — two static cases, no desktop session required; the live
  round-trip is a manual check and is not part of the automated suite.

**Why it matters**

Automation on a non-US layout silently loses keystrokes, and callers cannot detect it,
because the result looks like success.

**Compatibility**

The verification field is additive: callers that read the old boolean still get the same
truthiness. The chord change only affects chords, and on a US layout the resolved VK is
unchanged.

**Not covered**

The `en-US` phase of the original acceptance matrix (switching layout with `Win+Space` from
inside the harness) is untested: synthetic layout switching through `keybd_event` did not
change the layout on the test machine. The report says so instead of claiming coverage.

**Licence**

The diff is offered under the repository's own licence (MIT); the change keeps the original
copyright headers intact.
