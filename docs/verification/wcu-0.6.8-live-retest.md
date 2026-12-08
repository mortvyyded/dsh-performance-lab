# Independent retest of `dsh-computer-use-win` 0.6.8 in Roblox Studio

On 2026-12-08 the Visual Stale fix that shipped in
[`dsh-computer-use-win` 0.6.8](https://github.com/Yu-tao-Li/dsh-computer-use-win/releases/tag/v0.6.8)
was retested here on a real desktop, against an unmodified copy of the package, in the application
this project was originally measuring: Roblox Studio.

This page records what was actually exercised, what the evidence shows, and — in the same detail —
what it does not show. It is the retest that
[`patches/…/03-visual-stale-area-digest`](../../patches/dsh-computer-use-win/0.6.7/03-visual-stale-area-digest/README.md)
was waiting for.

**Status against patch 03: `UPSTREAM_FIXED` — MCP `VERIFIED`, end-to-end `PARTIAL`.**

The published report of this retest is the
[comment in issue #124](https://github.com/Yu-tao-Li/dsh-computer-use-win/issues/124#issuecomment-7522565260),
reproduced verbatim in [`wcu-0.6.8-issue-124-comment.md`](wcu-0.6.8-issue-124-comment.md). This page is
the fuller record behind it.

- `UPSTREAM_FIXED` — 0.6.8 ships the area-digest invalidation itself, so the patch 03 diff is not
  needed on 0.6.8. The status covers patch 03 only: patches 01, 02 and 04 keep their own statuses, and
  this record claims nothing about full 0.6.8 compatibility.
- MCP `VERIFIED` — the freshness gate at the MCP level was exercised on frames taken before the click:
  a repainted target is refused, a change elsewhere does not invalidate the id, geometry, occlusion and
  lifetime still refuse.
- End-to-end `PARTIAL` — the click that the gate accepted in scenario 3 never switched the ribbon tab,
  so "the id was accepted" does not mean "the application acted". That half of the scenario is not
  confirmed, and the foreground dispatch of the same id was refused by a different guard.

## What was tested, exactly

| item | value |
|---|---|
| package | `dsh-computer-use-win` 0.6.8 (MIT) |
| tarball | `https://registry.npmjs.org/dsh-computer-use-win/-/dsh-computer-use-win-0.6.8.tgz` |
| size | 842 900 bytes |
| sha256 | `F1A812EC52D9ABCDF2F59308CE6665910D74B5E0C434E9F4CEE28B6CD4FE1A94` |
| sha1 (matches the registry `shasum`) | `EB0C7C3FB95FE0B96A9517A4DB2DBFC4ABA568FE` |
| sha512 integrity (recomputed, matches) | `rWRVTTtSofj5cBC02uh0nDfKBZ8BOPnNq9lbH/vCSJGAFrPeqFDzubzgWYoqFjd1iFlavwObIYceCJ2M4XyVAg==` |

Unpacked, never installed through a lifecycle script, and **not patched**: the five files the 0.6.7
diffs touch hash to

| file | 0.6.8 as published (sha256, first 16 hex) |
|---|---|
| `mcp/server.mjs` | `756A48080C6B092A` |
| `mcp/visual-controls.mjs` | `2D4B8DAE51D181C5` |
| `mcp/settings-schema.mjs` | `BBCC8F2905FD06DF` |
| `mcp/dsh-plugin.mjs` | `F0FFADAB9FB39CC6` |
| `scripts/windows-uia.ps1` | `CA39E3DED87E5002` |

The package's MCP server was driven directly over stdio, with its own state, activity and window
layout directories, so the working installation on this machine was not used or changed. Every call
carried a plan; a scenario only ran after the previous one had been closed.

Host: Windows 11, a 3840×1080 virtual desktop at 100 % scaling, two monitors. Roblox Studio with a
local test place, **Edit mode**, addressed by its native window handle, unchanged between
observations.

The eight first-pass scenarios ran with Studio behind the observer, captured with the backend's
**`screen-region`** method; their frames are 1600×900 PNGs at `imageScale` 0.8333, window client area
1920×1080 at (1920, 102). The targeted scenario 3 rerun also used `screen-region`, but with Studio
raised and its window at 1938,118 1884×984, so its frames are 1280×669 at `imageScale` 0.6794. The
window rectangle differs between the two passes, so a frame from one is never compared with a frame
from the other. A `printwindow` capture appears in the retest only where a measurement says so, and
the `printwindow` path of the gate was not the subject of any scenario.

## Results

| # | scenario | result | evidence |
|---|---|---|---|
| 1 | visual id of the `Home` ribbon tab | **PASS** | `name: "Home"`, box 2504,152 81×24; `element_info` by that id returned the same element |
| 2 | visual id of the `Model` ribbon tab | **PASS** | `name: "model"`, box 2841,152 80×24 |
| 3 | frame changes outside the target, target unchanged, old id still valid | **PARTIAL** | invalidation PASS: the frame changed on 61 % of its pixels *before* the click while the target region stayed identical, and the original id was accepted 33.1 s after the observation. Delivery FAIL in this run: frame C is byte-identical to B, the tab never switched, and `dispatch: "foreground"` was refused — see below |
| 4 | pixels of the target element change | **PASS** | refused with `WCU_VISUAL_STALE` 33.9 s after the observation |
| 5 | window geometry changed | **PASS** | resize 1936×1096 → 1816×1096, refused |
| 6 | target area covered by another window | **PASS** | Notepad raised over the tab, refused; with the overlay *behind* Studio the same id was accepted |
| 7 | id used past its lifetime | **PASS** | accepted at ~90 s, refused at 125 s and at 150 s |
| 8 | new observation after a refusal | **PASS** | new id, the click landed, `Model` became the active tab |

The refusals raised by the region gate carry the same text:

```
WCU_VISUAL_STALE: observe the window again; its image, position or controls changed.
```

That single text belongs to this check only. It does not cover every refusal in these runs: the
foreground dispatch of a visual id is refused earlier, in the file-level guard, with a different
message (`WCU_VISUAL_STALE: the window or icon changed.`, scenario 3 below). The gate does not say
*why* it refused. In every case the cause was established by the scenario design and by frames taken
before and after, not read from the message.

### Scenario 3 — a change outside the target does not invalidate the id (MCP `VERIFIED`, end-to-end `PARTIAL`)

The first attempt could not answer this, because its only "after" frame postdated the click (kept
below as a record). The scenario was repeated with a control frame taken *between* the change and
the click.

**Method.** Observe an inactive ribbon tab (`Avatar`) and save frame A. Change the viewport only — a
new editor-camera pose written through Studio's own `workspace.CurrentCamera` — and save frame B.
Click the original id, without re-observing. Save frame C. Restore the camera and compare the frames
with the package's own functions (`paeth`, `windowPixels`, `regionDigest`, `controlRegion`), loaded
unmodified from the tarball into a throwaway Node process; nothing inside the package was edited.

| measurement | value |
|---|---|
| capture | `screen-region`, window 1938,118 1884×984, delivered 1280×669, `imageScale` 0.6794 |
| frame A / B (sha256, first 16 hex) | `4868623345A1A1EB` / `FE35D342F509D0D3` |
| differing pixels, whole frame A→B | 524 531 of 856 320 (61 %) |
| target (`Avatar` tab) box | 2587,168 81×24 |
| region checked (box + 6 px margin, image px) | 436,29 65×26 |
| `regionDigest` A / B | `5a7a6a761419b1af` / `5a7a6a761419b1af` |
| differing pixels in that region A→B | **0** |
| geometry, `imageScale`, method, window handle | unchanged between A and B |
| id used | 33.1 s after the observation (lifetime 120 s) |
| result | **accepted**, no re-observation, `method: postmessage`, `verified: false` |

Every precondition the scenario needs existed on disk before the click: the full-frame digest had
changed, the target region had not, and nothing else moved. With a changed frame digest, `resolve` in
`mcp/visual-controls.mjs` can accept an existing id only through its region comparison, and the
acceptance observed here is consistent with that path and with no other path in the code. The branch
itself was not traced in a debugger: the argument is the code plus this scenario's result.

Two pairs of frames are in play and they are not the same files. A and B above are the tester's own
captures, taken before the click to show what changed on screen. The gate compared its own capture of
the window, taken by the observation itself. Both measurements put the target box on the same tab and
agree on handle, bounds and `imageScale`, but the passing region branch is inferred from the result,
not read off an instrumentation log.

**What the click then did, and did not do.** Frame C is byte-identical to frame B, so the `Avatar`
tab never became active, even though the click was accepted and dispatched (`method: postmessage`,
`verified: false`). In this run Studio's ribbon did not react to that background dispatch; the same id
sent with `dispatch: "foreground"` was refused before dispatch by a *different* guard with a different
message — `WCU_VISUAL_STALE: the window or icon changed.`, raised in `scripts/windows-uia.ps1` — which
re-validates the element itself rather than the region.

This is not a statement that background dispatch never works. In scenario 8 a fresh id dispatched the
same way did land and `Model` became the active tab, and the earlier pass of this very scenario saw the
tab change too. Why the click did not land here was **not established**: candidates are the tab switch
being applied only on a foreground message, or the ribbon ignoring a message sent while the window was
not focused. What the rerun therefore proves is invalidation, not delivery: an id whose surroundings
changed is still accepted, the gate does its job, and the tool still reports `verified: false` because
it cannot know whether the application acted.

**Frame width — what the code establishes, what is only inferred.**

Established by reading the code: `windowPixels` in the decoder refuses a PNG wider than 1280 px, and
`resolve` then has no region digest to compare and falls back to the whole-frame comparison, which
refuses any change at all. That is a property of the decoder, read statically.

Measured: the first attempt's delivered frame is 1600 px wide and its id was accepted, and in that
pass no frame had changed before the click, so the whole-frame path explains the acceptance on its own.
Whether the region branch ran in the first attempt as well cannot be settled either way after the fact,
and this record does not claim it could not have run.

Not established — hypothesis: the size of the internal capture buffer the plugin delivers from, and
therefore whether the 1280 px limit is reached in ordinary use. The retest captured at 1280 px, which is
why `regionDigest` existed for it. What the internal buffer holds was not measured; that stays a
hypothesis, not a finding.

**First attempt, as it was recorded.**

| measurement | value |
|---|---|
| frame before / after (sha256, first 16 hex) | `AB1115B38C65C894` / `3F549F9F09EAF812` |
| differing pixels, full frame | 22 066 of 1 440 000 |
| differing pixels, y 0–99 / 100–199 | 13 828 / 6 401 |
| differing pixels, y 200–299 / 300–399 / 400–499 | 932 / 108 / 797 |
| differing pixels, y 500–899 | 0 |
| 3D viewport between x 200–1399, y 195–519 | **0 differing** |
| `Home` tab box in the after frame | 1271 of 1340 pixels differ, by a uniform +5 on each channel |

The frame did change — but in the ribbon body (the toolbars of `Model` versus `Home`), which is the
*effect* of the accepted click, not a change that happened before it. The 3D viewport itself is
pixel-identical, so the camera write did not take effect in the rendered frame, and the gate was never
challenged with a changed picture before the click. The uniform +5 in the `Home` tab is the tab
becoming active *after* the click.

The click was accepted, which is consistent with an unchanged target region, but these frames cannot
show a changed frame *before* the click: the only saved "after" frame postdates it, and the 3D
viewport is pixel-identical, so the camera write did not reach the rendered frame in that pass. That
is why the scenario was rerun as described above.

### Scenario 4 — the cause was the pixels

| measurement | value |
|---|---|
| observation | 14:19:24.6, same window handle, frame bounds 1920,102 1920×1080 |
| click | 14:19:58.5 — **33.9 s** after the observation, well inside the 120 s lifetime |
| window geometry between the two | unchanged (same handle, same rectangle) |
| the element's own box | 51×55 px in the observation, 50×53 px after the redraw |
| frames before / after (sha256, first 16 hex) | `DDC707F77DD428D1` / `CBCA0D6FFAFBF898` |
| differing pixels, full frame | 5 995 of 1 440 000 |
| differing pixels, the element's region (43×46 image px) | 679 of 1 978 |
| differing pixels, ribbon tab strip (control) | **0 of 1 340** |

Time and geometry are excluded by measurement, and the change is localised to the element that was
selected in the place. The refusal was caused by the pixels of the target area.

## Boundaries of this retest

- **Capture method matters.** The window was captured with `screen-region`. With `PrintWindow` an
  overlapping window is not part of the capture, so the visibility part of the guarantee would not be
  exercised the same way. The `printwindow` path was **not tested**; scenario 6 says something about
  the gate only as configured here.
- **Two refusal messages, one for the region gate.** The region check always says `its image,
  position or controls changed`. A second message, `the window or icon changed`, comes from
  `scripts/windows-uia.ps1` and belongs to the foreground-dispatch path, not to the region gate. Cause
  separation was still done by the tester, not by the plugin.
- **Lifetime probes are coarse.** 90 s accepted, 125 s and 150 s refused; the exact boundary between
  them was not measured.
- **One application, one place, one display layout.** Roblox Studio in Edit mode on Windows 11 at
  100 % scaling. No HiDPI, no negative-coordinate monitor, no full-screen 3D application.
- **Not tested here:** the keyboard and `verifyValue` paths of patch 01 (their status is unchanged),
  the OmniParser fallback of patch 02, and MCP tool loading of patch 04.
- **No coordinate fallback was used.** Every click in these runs was sent by visual id; the
  coordinates are computed from the element's box inside the plugin.
- **Camera state.** The restore is confirmed for the targeted rerun only: there the pose was read
  before the run, written for the change and written back afterwards, and
  `tostring(workspace.CurrentCamera.CFrame)` matched the recorded values after the restore. The
  earlier passes did not record the pose first, so no restore claim is made for them. The test place
  was never saved, so nothing was persisted either way.
- **The gate decides; delivery is separate.** An accepted id means the gate allowed it, not that the
  application acted, and the tool still answers `verified: false`. Delivery does happen sometimes: the
  background click in scenario 8 did switch the ribbon to `Model`, while the one accepted in scenario 3
  did not switch it. No scenario here establishes why the two differ.

## What this retest supports, and what it does not

Supported: on 0.6.8 as published, an element id whose target pixels were repainted is refused, while
a frame that changed elsewhere before the click does not invalidate an id; geometry changes, occlusion
by a raised window, and an id older than its lifetime are all refused. That is the status
`UPSTREAM_FIXED` — MCP `VERIFIED`.

The eight scenarios are not eight copies of one test. Two of them (1, 2) check that an element can be
identified at all; four (4, 5, 6, 7) each break one precondition and check that the gate refuses when it
is broken; one (8) checks recovery after a refusal; one (3) mixes the three questions — invalidation,
acceptance and delivery — and is the only one that asks whether a change *elsewhere* passes the gate.
Only 3 and 4 speak directly to the invalidation rule that patch 03 was about, and of those 3 is
`PARTIAL`: invalidation and acceptance verified, delivery not.

Not supported: that the 0.6.8 fix is this repository's code (it is the maintainer's own
implementation), that every 0.6.7 gap is closed, or that the same holds under `PrintWindow`, on other
applications or at other display scales. Nor that every scenario is an invalidation test, and nor that
an accepted id means the application acted: the click in scenario 3 was accepted and did not switch
the tab, while the background click in scenario 8 did — a difference this retest cannot explain.

## Artefacts

The raw material stays out of this repository: frames, transcripts and the driver script live on the
author's machine, because they contain a desktop with unrelated windows. What is published is the
measurement, the method and the numbers above, which are enough to repeat the scenario.
