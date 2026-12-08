# 03 — strict Visual Stale for cached element ids

> **HISTORICAL — FOR 0.6.7 ONLY. `UPSTREAM_FIXED` — MCP VERIFIED, E2E PARTIAL (0.6.8).**
> The problem below was reported as [issue #124](https://github.com/Yu-tao-Li/dsh-computer-use-win/issues/124)
> and the maintainer shipped their own fix in
> [v0.6.8](https://github.com/Yu-tao-Li/dsh-computer-use-win/releases/tag/v0.6.8). On 2026-12-08 that
> fix was retested here, unpatched, in Roblox Studio: [retest record](../../../../docs/verification/wcu-0.6.8-live-retest.md).
> **Do not apply this diff to 0.6.8** — its context no longer matches and the check it adds is already
> there. What 0.6.8 does, as far as this repository can honestly say, is described under
> [Upstream](#upstream); the diff below stays as the 0.6.7 record.

Applies to `dsh-computer-use-win` **0.6.7**. Apply **first** (see the [index](../../../README.md)).

## The problem

A cached element id is only valid while the picture the model was shown still matches the screen. The
plugin's freshness gate hashed the **whole window**, so any pixel changing anywhere — a clock in the
title bar, a log line at the bottom — invalidated every id, and the agent had to take a fresh snapshot and
re-find elements it was already looking at. On a busy window that is most of the session.

The gate also could not tell "the `visualRegion` the caller asked about changed" from "something else in
the window changed", even though `visualRegion` was already used as the cache key. Two ids could share a
snapshot and be invalidated by a region they never covered.

## The change

The freshness gate now compares the requested `visualRegion` **byte for byte**:

- `bgraDigest()` — SHA-256 over the region's pixels, not the PNG, so re-rendering the same pixels does not
  look like a change;
- `areaRect()` — the region in window coordinates, clipped to the window;
- `pixelDifference()` / `decodePng()` — a small PNG decoder (IHDR/IDAT, zlib, filters 0–4, colour types 2
  and 6) so the comparison is on pixels;
- `resolve()` — fast path on the full digest, otherwise compare only the region; on a mismatch return
  `WCU_VISUAL_STALE` instead of quietly serving a stale id.

`scripts/windows-uia.ps1` gets the same idea on the PowerShell side: `Confirm-VisualPoint` checks the
region digest and the point's box before clicking.

No similarity threshold is involved: either the region's bytes are identical or the answer is stale. A
threshold would trade a silent wrong click for a smaller number of snapshots, which is the wrong trade.

## Files

| file | change |
|---|---|
| `mcp/visual-controls.mjs` | new pure helpers + region branch in `resolve()` (`visual-controls.mjs.diff`, ≈12 KB) |
| `scripts/windows-uia.ps1` | one hunk in `Confirm-VisualPoint` (`windows-uia.ps1.diff`, ≈3 KB) |

## Hashes (SHA-256)

| file | before | after |
|---|---|---|
| `mcp/visual-controls.mjs` | `46B2F178C1717BBD53A7689EEAF0FAC20DBD169CE55EAE01CF561F8E757FDCA4` | `E4E167DE977E434F62CD33D6A2FB06F04F454DC12436CCE9ECF856CBE5305EE0` |
| `scripts/windows-uia.ps1` | `357CB0048F991986422520C71FCE0F9602A865E6D11E5BE7133B642E4BCB4C2D` | `3D50D6D706928BD85D5C7ECFBCCB11D483F299746806F28B231C8FBBD702EC01` |

`SHA256SUMS.txt` also records the digest of the test file as it was accepted.

## Apply

```sh
cd ~/.dsh/profiles/desktop/node_modules/dsh-computer-use-win
cp mcp/visual-controls.mjs mcp/visual-controls.mjs.orig
cp scripts/windows-uia.ps1 scripts/windows-uia.ps1.orig
git apply -p1 --verbose <this-dir>/visual-controls.mjs.diff
git apply -p1 --verbose <this-dir>/windows-uia.ps1.diff
shasum -a 256 mcp/visual-controls.mjs scripts/windows-uia.ps1   # compare with the table above
```

## Verify

```sh
WCU_INSTALL=<plugin dir> node test-visual-controls.mjs
```

Nine deterministic scenarios over a stubbed capture and parser: unchanged region keeps the id, a change
outside the region keeps it, a single changed pixel inside the region invalidates it, a missing region
falls back to the window, and a decode failure returns stale rather than a guess. No desktop session, no
models.

## Rollback

```sh
cp mcp/visual-controls.mjs.orig mcp/visual-controls.mjs
cp scripts/windows-uia.ps1.orig scripts/windows-uia.ps1
```

## Limits

- The PNG decoder handles the subset the backend actually emits (8-bit, no interlace, filters 0–4,
  RGB and RGBA). Anything else is reported as a decode failure, which the gate treats as stale.
- Comparing a large region costs more than hashing a 64-byte digest; measurements were taken on windows
  of 300–900 px, not on 4K full-screen regions.
- The stub tests prove the decision logic, not the pixel equality of a real screen capture; that was
  checked by hand on Windows 11 only.

## Upstream

Status: **`UPSTREAM_FIXED` — MCP VERIFIED, E2E PARTIAL** (2026-12-08, 0.6.8 as published, no local
patches). Upstream ships its own area-digest check; at the MCP level the check was exercised and does
what it should; end-to-end delivery of an accepted click was not confirmed in the rerun. Full record:
[retest of 0.6.8](../../../../docs/verification/wcu-0.6.8-live-retest.md).

Facts, kept separate from claims:

- **Investigated here on 0.6.7.** The problem was found and measured against
  `dsh-computer-use-win` 0.6.7 — whole-window hashing in the freshness gate, `visualRegion`
  used only as a cache key. The reproduction and the numbers in this README are from that
  version.
- **Reported upstream.** [Issue #124](https://github.com/Yu-tao-Li/dsh-computer-use-win/issues/124)
  carries that reproduction; the maintainer closed it with a release.
- **The maintainer implemented their own fix in 0.6.8.** It is their implementation, not this
  diff. Nothing here says 0.6.8 contains this repository's code or an identical design.
- **What 0.6.8 does, per the upstream notes.** The fast path on the full-image hash stays;
  when that hash changes, the gate compares the exact pixels of the target element with a
  6 px margin, and the safety checks the gate enforces are preserved.
- **Retested here on 2026-12-08.** Roblox Studio, Edit mode, Windows 11, unmodified 0.6.8 tarball
  (`sha256 F1A812EC…`), driven over stdio with isolated state. A repainted target element was refused
  at 33.9 s (same window handle and rectangle, inside the 120 s lifetime); a frame that changed
  elsewhere left the id valid; geometry changes, occlusion by a raised window and an expired id were
  refused. The changed-viewport case was first recorded as NOT VERIFIED because its control frame
  postdated the click; it was rerun with the control frame taken between the change and the click
  (full frame 61 % different, target region identical, id accepted 33.1 s after the observation). That
  rerun verifies the **invalidation** half — hence MCP VERIFIED — but the click it accepted did not
  switch the ribbon tab, and the same id under `dispatch: "foreground"` was refused by
  `scripts/windows-uia.ps1`. Hence end-to-end PARTIAL, not PASS.
- **Boundaries of that retest.** Frames were captured with `screen-region`; the `PrintWindow` path,
  other applications, HiDPI and multi-monitor negative coordinates were not exercised. Two refusal
  messages exist: the region gate says `its image, position or controls changed`, while the
  foreground-dispatch path refuses in `scripts/windows-uia.ps1` with `the window or icon changed`.
  Causes were separated by the scenario design and by frames, not by the message. An accepted id also
  does not prove the application acted: in the rerun the click was accepted and the ribbon did not
  switch tabs, while a fresh id clicked the same way in scenario 8 did switch it. The retest does not
  explain that difference, and it says nothing about background dispatch in general.

Consequences for a reader: the diff below is the historical record for 0.6.7 — apply it to
0.6.7 only. **It does not apply to 0.6.8**: the context of both hunks is gone, and the region check
it introduces is already implemented upstream. If you run 0.6.8, this patch's check is not something
you need to add. That statement is about this patch alone: patches 01, 02 and 04 are separate changes
with their own statuses, and nothing here says 0.6.8 needs nothing at all.

