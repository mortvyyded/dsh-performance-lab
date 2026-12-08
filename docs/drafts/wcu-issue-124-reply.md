# Draft — reply to issue #124 (not posted)

Status: prepared 2026-12-08, awaiting the owner's approval. Nothing has been posted to GitHub.
Target: <https://github.com/Yu-tao-Li/dsh-computer-use-win/issues/124>

Posting rules for this draft: post as a comment on the closed issue, do not reopen it, do not
request changes, do not claim the 0.6.8 code came from this repository.

---

Thanks — I finally had a chance to retest 0.6.8 properly.

Setup: `dsh-computer-use-win` 0.6.8 exactly as published (tarball
`sha256 F1A812EC…`, unmodified, no local patches), driven over stdio against Roblox Studio in Edit
mode on Windows 11.

What the retest confirms, at the level of the freshness gate:

- An element id whose target pixels were repainted between observation and click (a selection
  highlight redrew a ribbon button, 51×55 → 50×53 px) was refused with `WCU_VISUAL_STALE` 33.9 s
  after the observation — same window handle, same window rectangle, no lifetime expiry.
- My original reproduction now behaves the way the issue asked: with the editor viewport changed by
  61 % and the target region pixel-identical at a 6 px margin, an id taken before the change was
  still accepted 33.1 s later. A change outside the target no longer invalidates the id.
- Refused as expected: moving/resizing the window, another window raised over the target, and an id
  used past its ~120 s lifetime (accepted at 90 s, refused at 125 s and 150 s).
- After a refusal, a fresh observation produced a new id and the click landed on the intended
  element.

What it does not confirm: that an accepted id means the application acted. In the viewport case the
click was accepted and came back `verified: false`, and the ribbon did not switch tabs; the same id
sent with `dispatch: "foreground"` was refused before dispatch by a different check with a different
message — `WCU_VISUAL_STALE: the window or icon changed.`. I am not reporting that as a bug: in
another scenario a fresh id clicked the same way did switch the tab, and I did not work out why the
two differ. So what I can state is invalidation verified, end-to-end delivery partially verified.

One boundary worth knowing: frames were captured with `screen-region`. With `PrintWindow` an
overlapping window is not part of the capture, so the visibility part of the check is not exercised
the same way — I have not tested that path, nor other applications or HiDPI.

Thanks for shipping it, and for the credit. My 0.6.7 patch stays where it belongs, as the historical
record; I am not applying it to 0.6.8.

---

## Notes for the owner

- Length is deliberate: one screen, factual, no request.
- The viewport bullet is the one that answers #124; keep it if the rest is trimmed.
- The draft states invalidation as verified and delivery as partial. Do not upgrade it to "the fix
  works": the accepted click did not switch the tab in that run.
- The `foreground` refusal and the scenario where a background click did land are both named, without
  a diagnosis. Do not turn them into a bug report.
- Do not attach frames: they show a desktop with unrelated windows.
- Do not quote the 7 PASS + 1 PARTIAL matrix here; the public retest record carries it.
