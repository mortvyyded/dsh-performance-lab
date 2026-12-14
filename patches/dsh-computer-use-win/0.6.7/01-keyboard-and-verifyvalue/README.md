# 01 — keyboard chords and an honest `verifyValue`

Applies to `dsh-computer-use-win` **0.6.7**. Apply **after** patches 03 and 02 (see the [index](../../../README.md)).

## The two defects

**Key chords under a non-Latin layout.** `sendKeys` built a chord by mapping each character through the
active keyboard layout. With a Russian layout active, `Ctrl+A` produced the Cyrillic `С„` key code, so
select-all, copy, paste and undo did nothing (reproduced on Windows 11, layout `0419`). The patch maps
letters `a–z` and digits `0–9` to fixed virtual-key codes (`VK_A`…`VK_Z`, `VK_0`…`VK_9`) inside a chord
and keeps the layout lookup only for punctuation.

**`verifyValue` claimed success it had not observed.** `type_text` with `verifyValue: true` returned
`sent` even when the control stayed empty — the readback was never compared with the requested text.
After the patch the result carries `verification: "observed" | "mismatch" | "sent"`, where `mismatch`
reports the expected and actual lengths, so a caller can tell "typed" from "typed into a field that
discarded it".

## Files

| file | change |
|---|---|
| `scripts/windows-uia.ps1` | C# helper `KeyChordPacket`: fixed VK for letters and digits inside chords (~line 234) |
| `mcp/server.mjs` | `backendText()` (~line 2242): compare the field text with the request, set `verification` |

## Hashes (SHA-256)

| file | before (after patches 02 and 03) | after |
|---|---|---|
| `scripts/windows-uia.ps1` | `3D50D6D706928BD85D5C7ECFBCCB11D483F299746806F28B231C8FBBD702EC01` | `EFFBC5581F552174C68002E923B7D080084689648D33C0629286D8E5E0A8EBCE` |
| `mcp/server.mjs` | `66162685A44B22579CC74FF8FDAC6089ABBA40B59BDA61CCB1813DD1353CCC15` | `B90206BC31F7F71D8BE3A695044173822394E8DA018461303F3186D65AC31204` |

These are the values measured during the round-trip check that accompanied the publication (see the
[index](../../../README.md#what-was-verified-here-and-how)): reversed in the order 04, 01, 02,
03b, 03a the files return to the hashes above, and re-applied forward they return to the
installed package byte for byte. Against a clean 0.6.7 the same two files differ in the
earlier patches' lines, and `git apply` will say so instead of guessing.

## Apply

```sh
cd ~/.dsh/profiles/desktop/node_modules/dsh-computer-use-win   # or %USERPROFILE%\.dsh\...
cp mcp/server.mjs mcp/server.mjs.before-01
cp scripts/windows-uia.ps1 scripts/windows-uia.ps1.before-01
git apply -p1 --verbose <this-dir>/keyboard-and-verifyvalue.diff
```

Restart the plugin's MCP server afterwards (toggle the plugin or restart DSH); the PowerShell backend is
spawned per session, so the C# helper is only reloaded with the server.

## Verify

```sh
WCU_INSTALL=<patched package dir> node --test tests/keyboard.test.mjs
```

Two static assertions: the chord builder's virtual-key mapping and the `verification` branch. They read
the patched sources; they open no window and need no desktop session.

The live round-trip — type into a real control and read the field back — is a manual acceptance step,
not a shipped test. It would have to borrow a real window, may select the wrong one, and can destroy
its contents, so the automated set stops at the two static checks. The manual acceptance matrix was
8/8 under `ru-RU 0419`: `Ctrl+A/C/V/Z`, `Ctrl+Shift+Left`, `Alt+F4`, `Ctrl+S`.

**Delivery confirmation is best-effort.** In one audit the two static assertions passed while a manual
Notepad round-trip could not confirm `verifyValue`: `type_text` took the clipboard-paste path and
returned no `verifyValue` at all, because the backend could not resolve a readable text control for
the Notepad editor (`focusedControl: null` in the same reply). `verifyValue` is therefore
best-effort by design:

- it appears only when the target exposes a text control whose value can be read back through UIA;
- it is absent — not empty, not `"sent"` — when the backend cannot read the field, and a caller must
  not read its absence as success;
- a live check that requires `verifyValue === "abc"` will fail on a machine where the editor is not
  readable through UIA. Treat that as "this environment cannot confirm delivery", not as "the patch
  is broken".

That limitation is not a reason to skip the keyboard fix: the chord mapping is what made `Ctrl+A`
work under a non-Latin layout, and it is proven by the static assertion regardless of the readback.

## Rollback

```sh
cp mcp/server.mjs.before-01 mcp/server.mjs
cp scripts/windows-uia.ps1.before-01 scripts/windows-uia.ps1
```

## Limits

- Only the `ru-RU` layout was exercised; other non-Latin layouts are assumed to behave the same way
  because the fix no longer asks the layout at all.
- Punctuation inside a chord still goes through `VkKeyScanW` and can therefore still depend on layout.
- The `verification` field is additive; a caller that ignores it sees the previous behaviour.

## Upstream

Ready to offer as a pull request: two independent, reproducible defects, one patch, tests and a manual
acceptance matrix. The `mismatch` status is a behaviour change and should be named in the PR text.
