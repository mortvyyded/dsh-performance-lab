# Patches for `dsh-computer-use-win`

Four changes to the Windows Computer Use plugin ([`Yu-tao-Li/dsh-computer-use-win`](https://github.com/Yu-tao-Li/dsh-computer-use-win), MIT),
all written and tested against **version 0.6.7**. They are published as **diffs**, not as copies of the
package's files: the package is somebody else's MIT work, and a 290 KB PowerShell file with our edits
inside it is not ours to redistribute.

| # | patch | files | why we keep it | upstream |
|---|---|---|---|---|
| 01 | [keyboard chords and `verifyValue`](0.6.7/01-keyboard-and-verifyvalue/) | `scripts/windows-uia.ps1`, `mcp/server.mjs` | `Ctrl+A/C/V/Z` failed under a non-Latin keyboard layout; `type_text` reported `sent` when the field was empty | two reproducible bugs — a good PR |
| 02 | [explicit OmniParser mode](0.6.7/02-omniparser-explicit-mode/) | `mcp/server.mjs`, `mcp/settings-schema.mjs`, new `mcp/visual-fallback.mjs` | the fallback loaded local vision models on every miss (20–55 s cold, 3.4–3.7 GB VRAM) even when the caller did not ask for vision | a feature request, not a bug |
| 03 | [strict Visual Stale](0.6.7/03-visual-stale-area-digest/) | `mcp/visual-controls.mjs`, `scripts/windows-uia.ps1` | any pixel change anywhere invalidated cached element ids, even outside `visualRegion` | a good PR with a clear reproduction |
| 04 | [MCP tool on-demand](0.6.7/04-mcp-tool-on-demand/) | `mcp/dsh-plugin.mjs` | the plugin never passed `toolLoading` through, so all 14 desktop tools sat in every prompt (16 030 chars) | a good PR: the host already supports the option |

## Ground rules

1. **Apply to 0.6.7 only.** The diffs carry version-specific context; a newer package version will
   reject them, which is the intended behaviour. Nothing here is maintained against `main`.
2. **Order matters**: 03 → 02 → 01. Patch 01 was cut from a tree that already contained 02 and 03, so its
   context lines include them. Patch 04 is independent.
3. **Keep your own backup.** Before applying, copy the file you are about to change. Every README says
   which files those are.
4. **Test, do not trust.** Each patch ships the test used to accept it. They are deterministic and need
   no desktop session (except the runtime part of the keyboard test, which opens Notepad for a moment).
5. **These were not verified against a fresh install in this repository.** They were accepted on the
   author's machine against 0.6.7, with the hashes recorded in each README.
6. **Licence.** The patched files remain MIT, © the plugin's author. If you redistribute a patched file,
   keep the package's copyright notice. The diffs themselves are offered under the same MIT terms.

## Reproducing the diffs

`scripts/build-patch-diffs.mjs` regenerates every `.diff` from an original and a patched copy:

```sh
node scripts/build-patch-diffs.mjs --backups <dir with the patch sets> [--ondemand <dir>]
```

It writes repository-relative `a/` and `b/` headers, so the output applies with `git apply -p1` from the
plugin's root directory. Nothing from the working repository is copied into this one.

## What was verified here, and how

There is no pristine copy of `dsh-computer-use-win` 0.6.7 on the machine this repository
was prepared on, and downloading one was out of scope, so the diffs were checked by
round-trip against the installed copy rather than against a fresh tarball:

1. reverse the patches in the documented order (04, 01, 02, 03b, 03a) — every file
   returns to the published hash of the base version;
2. apply them forward (03a, 03b, 02, then copy `patch/visual-fallback.mjs` to
   `mcp/visual-fallback.mjs`, then 01, then 04);
3. compare all five files byte for byte — they are identical to the installed package.

| file after the four patches | sha256 |
|---|---|
| `mcp/server.mjs` | `B90206BC31F7F71D8BE3A695044173822394E8DA018461303F3186D65AC31204` |
| `mcp/settings-schema.mjs` | `BD2EF8FC2F8D92FC67FB7D6D29FA17E38853D580B8D56CDC6AB03387112457B3` |
| `mcp/dsh-plugin.mjs` | `9F97C0866FC6F0F90789C8CDD3D910798BA9AC0A5D61DB4447D28E13FC4AF573` |
| `mcp/visual-controls.mjs` | `E4E167DE977E434F62CD33D6A2FB06F04F454DC12436CCE9ECF856CBE5305EE0` |
| `scripts/windows-uia.ps1` | `EFFBC5581F552174C68002E923B7D080084689648D33C0629286D8E5E0A8EBCE` |

The base hashes are recorded in each patch's README. The round-trip proves the diffs
describe this exact package and that they reverse cleanly; it does not prove they apply
to a pristine 0.6.7 tarball, which remains untested until somebody runs them against one.
