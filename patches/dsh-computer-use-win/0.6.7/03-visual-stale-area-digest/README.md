# 03 вЂ” strict Visual Stale for cached element ids

Applies to `dsh-computer-use-win` **0.6.7**. Apply **first** (see the [index](../../../README.md)).

## The problem

A cached element id is only valid while the picture the model was shown still matches the screen. The
plugin's freshness gate hashed the **whole window**, so any pixel changing anywhere вЂ” a clock in the
title bar, a log line at the bottom вЂ” invalidated every id, and the agent had to take a fresh snapshot and
re-find elements it was already looking at. On a busy window that is most of the session.

The gate also could not tell "the `visualRegion` the caller asked about changed" from "something else in
the window changed", even though `visualRegion` was already used as the cache key. Two ids could share a
snapshot and be invalidated by a region they never covered.

## The change

The freshness gate now compares the requested `visualRegion` **byte for byte**:

- `bgraDigest()` вЂ” SHA-256 over the region's pixels, not the PNG, so re-rendering the same pixels does not
  look like a change;
- `areaRect()` вЂ” the region in window coordinates, clipped to the window;
- `pixelDifference()` / `decodePng()` вЂ” a small PNG decoder (IHDR/IDAT, zlib, filters 0вЂ“4, colour types 2
  and 6) so the comparison is on pixels;
- `resolve()` вЂ” fast path on the full digest, otherwise compare only the region; on a mismatch return
  `WCU_VISUAL_STALE` instead of quietly serving a stale id.

`scripts/windows-uia.ps1` gets the same idea on the PowerShell side: `Confirm-VisualPoint` checks the
region digest and the point's box before clicking.

No similarity threshold is involved: either the region's bytes are identical or the answer is stale. A
threshold would trade a silent wrong click for a smaller number of snapshots, which is the wrong trade.

## Files

| file | change |
|---|---|
| `mcp/visual-controls.mjs` | new pure helpers + region branch in `resolve()` (`visual-controls.mjs.diff`, в‰€12 KB) |
| `scripts/windows-uia.ps1` | one hunk in `Confirm-VisualPoint` (`windows-uia.ps1.diff`, в‰€3 KB) |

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

- The PNG decoder handles the subset the backend actually emits (8-bit, no interlace, filters 0вЂ“4,
  RGB and RGBA). Anything else is reported as a decode failure, which the gate treats as stale.
- Comparing a large region costs more than hashing a 64-byte digest; measurements were taken on windows
  of 300вЂ“900 px, not on 4K full-screen regions.
- The stub tests prove the decision logic, not the pixel equality of a real screen capture; that was
  checked by hand on Windows 11 only.

## Upstream

Ready to offer as a pull request: the README of the patch set already contains the issue text вЂ” "the
freshness gate hashes the whole window while `visualRegion` only selects the cache key".
