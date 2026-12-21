# Patches

This directory contains version-pinned diffs for third-party DSH-ecosystem packages.
Each patch set names the exact upstream release it was cut against; none is maintained
against `main`. The upstream packages keep their own licences and are not
redistributed here: only diffs, hashes, our tests and our notes are published. See
`THIRD_PARTY_NOTICES.md` and each patch's README before applying anything.

## `dsh-auto-title` 1.7.0 — DSH-TITLE-01

[`dsh-auto-title/1.7.0/`](dsh-auto-title/1.7.0/) adds a deterministic policy layer
around automatic session-title generation: Russian rules, CJK rejection, a 50-character
/ 120-byte limit, task-ID preservation, one bounded retry and a pre-request skip. The
diff is cut against `dsh-auto-title` 1.7.0 (MIT) and adds one new file
(`lib/title-policy.js`). It ships 19 deterministic Node tests.

Details and hashes: [`dsh-auto-title/1.7.0/README.md`](dsh-auto-title/1.7.0/README.md).

## `deepclear-ui` 1.9.4 — DSH-UI-01

[`deepclear-ui/1.9.4/`](deepclear-ui/1.9.4/) changes the running-status label drawn by
the DeepClear canvas from `Deep thinking for Ns. . .` to `Running for Ns. . .`. It is a
one-line diff against `deepclear-ui` 1.9.4 (MIT); the timer and host status line are
untouched, and the CRLF patch is protected by `.gitattributes`.

Details and hashes: [`deepclear-ui/1.9.4/README.md`](deepclear-ui/1.9.4/README.md).

## Patches for `dsh-computer-use-win`

Four changes to the Windows Computer Use plugin ([`Yu-tao-Li/dsh-computer-use-win`](https://github.com/Yu-tao-Li/dsh-computer-use-win), MIT),
all written and tested against **version 0.6.7**; patch 04 is also rebased onto **0.6.11**. They are published as **diffs**, not as copies of the
package's files: the package is somebody else's MIT work, and a 290 KB PowerShell file with our edits
inside it is not ours to redistribute.

| # | patch | files | why we keep it | upstream |
|---|---|---|---|---|
| 01 | [keyboard chords and `verifyValue`](dsh-computer-use-win/0.6.7/01-keyboard-and-verifyvalue/) | `scripts/windows-uia.ps1`, `mcp/server.mjs` | `Ctrl+A/C/V/Z` failed under a non-Latin keyboard layout; `type_text` reported `sent` when the field was empty | two reproducible bugs — a good PR |
| 02 | [explicit OmniParser mode](dsh-computer-use-win/0.6.7/02-omniparser-explicit-mode/) | `mcp/server.mjs`, `mcp/settings-schema.mjs`, new `mcp/visual-fallback.mjs` | the fallback loaded local vision models on every miss (20–55 s cold, 3.4–3.7 GB VRAM) even when the caller did not ask for vision | a feature request, not a bug |
| 03 | [strict Visual Stale](dsh-computer-use-win/0.6.7/03-visual-stale-area-digest/) | `mcp/visual-controls.mjs`, `scripts/windows-uia.ps1` | any pixel change anywhere invalidated cached element ids, even outside `visualRegion` | **`UPSTREAM_FIXED` — MCP VERIFIED, E2E PARTIAL** in 0.6.8 ([record](../docs/verification/wcu-0.6.8-live-retest.md), issue [#124](https://github.com/Yu-tao-Li/dsh-computer-use-win/issues/124)) |
| 04 | [MCP tool on-demand](dsh-computer-use-win/0.6.11/04-mcp-tool-on-demand/) ([0.6.7 history](dsh-computer-use-win/0.6.7/04-mcp-tool-on-demand/)) | `mcp/dsh-plugin.mjs` | the plugin never passed `toolLoading` through, so all 14 desktop tools sat in every prompt (16 030 chars) | a good PR: the host already supports the option; 0.6.11 still does not forward the keys |

## Patch 04 on 0.6.11

The 0.6.11 rebase is published next to the 0.6.7 record because the context moved:

| item | value |
|---|---|
| registry tarball | `dsh-computer-use-win-0.6.11.tgz`, 1 053 784 bytes |
| tarball sha256 | `4E6959878CC84BF6C6B292E3BD4FF449C3D0895F654301D7E15687F64FDD618D` |
| licence | MIT, © Yu-tao-Li (from the package) |
| `mcp/dsh-plugin.mjs` before | 73 340 bytes, sha256 `836B9239715F4B9EBC33CC54B9E27332953D3368D275DDCDCBFAEBE2639DCBF4` |
| `mcp/dsh-plugin.mjs` after | 73 846 bytes, sha256 `99158338A46D01630B43073FC5B673D5F9975F8B5A9A9292CF3A8A46229DEA66` |
| apply check | `git -c core.autocrlf=false apply -p1` on a pristine extract: clean, then `node --check` OK |
| what changes | `bridgeConfig` returns `toolLoading` and `catalogDescriptionMaxLength`; a config without them keeps the eager behaviour |
| catalogue check | patched and official builds both list 26 tools (2 263 chars) over stdio — the patch only changes what the host forwards |
| upstream | 0.6.11 ships its own `WCU_TOOL_MODE` (`lite`/`full`/`lazy`) with a `windows_computer_use_tools` discovery tool; that is a server-side gate, not the host catalogue, so the host-side patch is still needed |

Full instructions and hashes:
[`0.6.11/04-mcp-tool-on-demand/README.md`](dsh-computer-use-win/0.6.11/04-mcp-tool-on-demand/README.md).

## Upstream

Patch 03 no longer needs to be offered as a pull request. The problem was reported as
[issue #124](https://github.com/Yu-tao-Li/dsh-computer-use-win/issues/124) (researched here
on 0.6.7), and the maintainer shipped their own fix in
[v0.6.8](https://github.com/Yu-tao-Li/dsh-computer-use-win/releases/tag/v0.6.8), with a
thank-you to `@mortvyyded` in the release notes.

- Status: **`UPSTREAM_FIXED` — MCP VERIFIED, E2E PARTIAL**, retested 2026-12-08 with 0.6.8 exactly as
  published and no local patches — see
  [the retest record](../docs/verification/wcu-0.6.8-live-retest.md). `UPSTREAM_FIXED`: the area-digest
  check is upstream's own. MCP VERIFIED: exercised on frames taken before the click, the check refuses a
  repainted target and accepts a change elsewhere. E2E PARTIAL: the click it accepted in the rerun did
  not switch the ribbon tab, and the foreground dispatch of the same id was refused by a second guard.
- 0.6.8 keeps the fast path on the full-image hash; when that hash changes it compares the
  exact pixels of the target element with a 6 px margin, and the safety checks of the
  freshness gate are preserved.
- What the eight scenarios cover, without inflating it: 1 and 2 show that an element can be
  identified; 4, 5, 6 and 7 each break one precondition — pixels, geometry, occlusion, lifetime — and
  show a refusal; 8 shows recovery after a refusal; 3 asks the patch's own question, whether a change
  *elsewhere* passes the gate. It does: the frame moved 61 % outside the target, the target region
  stayed identical and the earlier id was accepted 33.1 s later. That is why the invalidation half is
  verified. It is not eight tests of invalidation, and the delivery half of 3 failed.
- What it did not cover: the `PrintWindow` capture path, other applications and other display
  scales. The reference case was captured with `screen-region`. Nor does it show that an accepted id
  means the application acted: in the rerun the click was accepted and Studio's ribbon did not
  switch tabs (`verified: false`), while a fresh id in scenario 8 did switch it — a difference the
  retest does not explain and does not generalise from.
- The fix in 0.6.8 is the maintainer's implementation, not a copy of these diffs. Do not
  apply the patch 03 diff to 0.6.8 — its Visual Stale hunk no longer has context to apply against,
  and its `visual-controls.mjs` change would duplicate a check that is already there. Patches 01, 02
  and 04 are a different question: 0.6.8 touched their files too, so their diffs may likewise not
  apply, and this repository claims nothing about full 0.6.8 compatibility or about whether their
  problems are still present there.
- This patch stays as the historical 0.6.7 record, with its hashes and its test.

## Ground rules

1. **Apply only to the version named in the diff.** Patches 01–03 target 0.6.7, patch 04 targets
   0.6.11. The diffs carry version-specific context; a different package version will reject them,
   which is the intended behaviour. Nothing here is maintained against `main`.
2. **Order matters**: 03 → 02 → 01. Patch 01 was cut from a tree that already contained 02 and 03, so its
   context lines include them. Patch 04 is independent.
3. **Keep your own backup.** Before applying, copy the file you are about to change. Every README says
   which files those are.
4. **Windows line endings.** Apply with `git -c core.autocrlf=false apply -p1 <diff>`. With
   `core.autocrlf=true`, `git apply` writes CRLF into the touched files and none of the
   hashes below match, although the change is textually right.
5. **Test, do not trust.** Each patch ships the static tests used to accept it. They are
   deterministic and need no desktop session. The live keyboard round-trip is a manual step
   (see its README); it is not shipped as an automated test and must not run in CI.
6. **Verified against the pristine tarball.** The chain below was applied to the official
   0.6.7 tarball from the registry, and reversed to byte-identical base files. What was
   *not* done is running the patched plugin against a live DSH session: a clean apply is
   not functional acceptance.
7. **Licence.** The patched files remain MIT, © the plugin's author. If you redistribute a
   patched file, keep the package's copyright notice. The diffs themselves are offered
   under the same MIT terms.

## Reproducing the diffs

`scripts/build-patch-diffs.mjs` regenerates every `.diff` from an original and a patched copy:

```sh
node scripts/build-patch-diffs.mjs --backups <dir with the patch sets> [--ondemand <dir>]
```

It writes repository-relative `a/` and `b/` headers, so the output applies with `git apply -p1` from the
plugin's root directory. Nothing from the working repository is copied into this one.

## What was verified here, and how

The official tarball was downloaded from the registry, **not** installed and **not** unpacked
through any lifecycle script:

| item | value |
|---|---|
| url | `https://registry.npmjs.org/dsh-computer-use-win/-/dsh-computer-use-win-0.6.7.tgz` |
| version | 0.6.7 |
| size | 789 361 bytes |
| sha256 | `2C4DA54C1CF012940D11CDDE20FC4DCA18C4DFCF612F266DB38805C5933C09DD` |
| registry integrity (sha512) | `fzElyeDV9uDKmmcIg0uOi7d+unTVS2vXd/mwdA9fbyEAVPDKsKhaj8BAhUVmDZ8v/RbP3SuOs7eNgeGIJ503tw==` (recomputed from the file: matches) |
| registry shasum (sha1) | `e72e99c1529c65a6b6e40d63cfe034032fd7d737` |

Extracted to a scratch directory, the five files the patches touch hash to:

| file | 0.6.7 base, sha256 |
|---|---|
| `mcp/server.mjs` | `CF8F5A96C70D5E0D600A45517185706FCCB372D39A1F8841D2D8454F5A941593` |
| `mcp/settings-schema.mjs` | `F2A80C6E89F6C341F4975CDC9A5F2E4C8996E12E928BDCE7F6C84B7D29973DD8` |
| `mcp/dsh-plugin.mjs` | `7B2E2F5895BC185D2CADC241A36989200C83C32E3DA55993C3DD874B65F66826` |
| `mcp/visual-controls.mjs` | `46B2F178C1717BBD53A7689EEAF0FAC20DBD169CE55EAE01CF561F8E757FDCA4` |
| `scripts/windows-uia.ps1` | `357CB0048F991986422520C71FCE0F9602A865E6D11E5BE7133B642E4BCB4C2D` |

Applying in order 03a → 03b → 02 → 01 → 04 to that extracted tree:

| step | file | sha256 after the step |
|---|---|---|
| 03a | `mcp/visual-controls.mjs` | `E4E167DE977E434F62CD33D6A2FB06F04F454DC12436CCE9ECF856CBE5305EE0` |
| 03b | `scripts/windows-uia.ps1` | `3D50D6D706928BD85D5C7ECFBCCB11D483F299746806F28B231C8FBBD702EC01` |
| 02 | `mcp/server.mjs` | `66162685A44B22579CC74FF8FDAC6089ABBA40B59BDA61CCB1813DD1353CCC15` |
| 02 | `mcp/settings-schema.mjs` | `BD2EF8FC2F8D92FC67FB7D6D29FA17E38853D580B8D56CDC6AB03387112457B3` |
| 01 | `scripts/windows-uia.ps1` | `EFFBC5581F552174C68002E923B7D080084689648D33C0629286D8E5E0A8EBCE` |
| 01 | `mcp/server.mjs` | `B90206BC31F7F71D8BE3A695044173822394E8DA018461303F3186D65AC31204` |
| 04 | `mcp/dsh-plugin.mjs` | `9F97C0866FC6F0F90789C8CDD3D910798BA9AC0A5D61DB4447D28E13FC4AF573` |

Then reversed in the opposite order (04, 01, 02, 03b, 03a) the five files return **byte for
byte** to the base hashes above: `git status` in the scratch tree is clean afterwards.

**Refusals, honestly stated.** Re-applying an already applied diff fails (`git apply --check`
non-zero) — tested for 04. A modified base is a weaker story: `git apply` matches *context*,
so a change inside a hunk is refused, while a change elsewhere in the file is applied anyway
and can produce a silently different result. Our diffs carry no version guard. Check the base
hashes (`SHA256SUMS.txt` for 03, the tables above for the rest) before applying, and treat any
mismatch as a stop, not as a warning.

**Windows line endings.** Apply with `git -c core.autocrlf=false apply -p1 <diff>`. With
`core.autocrlf=true`, `git apply` writes CRLF into the touched files and every hash above
stops matching even though the change is textually right. The tarball's files are LF,
including the PowerShell script.

**Synthetic tests.** `02/test/visual-fallback.test.mjs` — 9/9. `03/test-visual-controls.mjs`
— 9/9 synthetic scenarios (unchanged frame, change outside the region, repaint inside it,
moved window, occluded window, foreign pid, expired id). `01/tests/keyboard.test.mjs` — two
static assertions (fixed virtual-key mapping, honest `verification`); they read the patched
sources and need no desktop session. The live keyboard round-trip is manual only.

**What this does not prove.** Applying cleanly and passing synthetic tests is not functional
acceptance on a live DSH: the patched plugin was not run against a real session here, and
delivery confirmation through `verifyValue` remains environment-dependent.
