# 02 — explicit OmniParser mode

Applies to `dsh-computer-use-win` **0.6.7**. Apply **before** patch 01 (see the [index](../../../README.md)).

## The problem

When the UIA tree looked unusable, the plugin called the local vision fallback unconditionally. With the
OmniParser worker installed that means: a 20–55 s cold start, 3.4–3.7 GB VRAM held for 120 s of idle
timeout, and a screenshot read even for a caller that only wanted the accessibility tree. On a 4 GB GPU
(measured on a GTX 1650) that is the difference between a usable desktop and a machine that swaps.

## The change

A settings field `visualFallbackMode` with two values:

- `auto` — previous behaviour (fallback may run whenever the tree is unusable);
- `explicit` — fallback runs only when the caller passes `vision: true`.

`visionFallbackAllowed()` in the new `mcp/visual-fallback.mjs` is the single decision point; `server.mjs`
calls it instead of the unconditional `observe()` at the two old call sites. The default stays `auto`, so
the patch is inert until the setting is changed.

## Files

| file | change |
|---|---|
| `mcp/server.mjs` | replace the unconditional fallback with `visionFallbackAllowed(...)` (previously lines 1885–1886) |
| `mcp/settings-schema.mjs` | declare `visualFallbackMode` (`enum: ["auto", "explicit"]`, default `auto`) |
| `mcp/visual-fallback.mjs` | **new file** — pure decision function, 2 KB |

The full diff is `patch/plugin-0.6.7.patch`; the new module is also given as a plain file
(`patch/visual-fallback.mjs`) because it is ours, not a modification of somebody else's code.

## Apply

```sh
cd ~/.dsh/profiles/desktop/node_modules/dsh-computer-use-win
cp mcp/server.mjs mcp/server.mjs.before-02
cp mcp/settings-schema.mjs mcp/settings-schema.mjs.before-02
git apply -p1 --verbose <this-dir>/patch/plugin-0.6.7.patch
```

Then add `"visualFallbackMode": "explicit"` to the plugin's settings block in the DSH profile and restart
the MCP server. The setting is read when the server starts (`WCU_SETTINGS_JSON`), not per call.

**Import shape matters.** Install the new module with a namespace import
(`import * as fallback from './visual-fallback.mjs'`). A named static import fails on this build with
`SyntaxError: The requested module './visual-fallback.mjs' does not provide an export named
'visualFallbackAllowed'`, which is why the patch does it that way.

## Hashes

The patch was regenerated from the 0.6.7 files during the round-trip check that accompanied
publication and re-measured against the official tarball in a later audit, so the numbers
below are measured on both sides:

| file | before (0.6.7 base / after patch 03) | after patch 02 |
|---|---|---|
| `mcp/server.mjs` | `CF8F5A96C70D5E0D600A45517185706FCCB372D39A1F8841D2D8454F5A941593` | `66162685A44B22579CC74FF8FDAC6089ABBA40B59BDA61CCB1813DD1353CCC15` |
| `mcp/settings-schema.mjs` | `F2A80C6E89F6C341F4975CDC9A5F2E4C8996E12E928BDCE7F6C84B7D29973DD8` | `BD2EF8FC2F8D92FC67FB7D6D29FA17E38853D580B8D56CDC6AB03387112457B3` |

`mcp/server.mjs` is the shared file: patch 01 changes it too, so it reaches
`B90206BC…31204` only after 01. Both "before" values are the pristine 0.6.7 files — patch 03
does not touch either of them. The patch had to be rebuilt because the version first kept
here carried a mangled context and the named-import form that fails on a live server (see
*Import shape matters* below); the round-trip check described in the
[index](../../../README.md#what-was-verified-here-and-how) is what caught it.

## Verify

```sh
node --test test/visual-fallback.test.mjs
```

Nine deterministic cases over a `stubWorker`: `auto` allows the fallback on a failed tree, `explicit`
refuses it without `vision: true`, allows it with, and never loads the models when refused. No desktop
session and no model files are needed.

## Rollback

```sh
cp mcp/server.mjs.before-02 mcp/server.mjs
cp mcp/settings-schema.mjs.before-02 mcp/settings-schema.mjs
rm mcp/visual-fallback.mjs
```

Remove the `visualFallbackMode` key from the profile.

## Limits

- `explicit` means the caller must know to ask for vision. A model that never sets `vision: true` will
  simply get emptier trees — which is the intended trade, but it should be a deliberate setting.
- The patch does not make the worker faster once it is running; it only stops it from running unasked.

## Upstream

A feature request rather than a bug fix: "make the vision fallback opt-in per call". The argument to
include: the fallback is expensive, and a caller reading an accessibility tree often does not want it.
