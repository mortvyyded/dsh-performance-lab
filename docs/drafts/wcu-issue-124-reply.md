# Draft — reply to issue #124 (not posted)

Status: prepared 2026-12-08, awaiting the owner's approval. Nothing has been posted to GitHub.
Target: <https://github.com/Yu-tao-Li/dsh-computer-use-win/issues/124>

Posting rules for this draft: post as a comment on the closed issue, do not reopen it, do not
request changes, do not claim the 0.6.8 code came from this repository.

---

Thanks — I finally had a chance to retest 0.6.8 properly, and the fix holds where my 0.6.7
reproduction was failing.

Setup: `dsh-computer-use-win` 0.6.8 exactly as published (tarball
`sha256 F1A812EC…`, unmodified, no local patches), driven over stdio against Roblox Studio in Edit
mode on Windows 11, 1920×1080 client area.

What passed:

- An element id whose target pixels were repainted between observation and click (a selection
  highlight redrew a ribbon button, 51×55 → 50×53 px) was refused with `WCU_VISUAL_STALE` 33.9 s
  after the observation — same window handle, same window rectangle, no lifetime expiry.
- A frame that changed elsewhere did not invalidate the id on its own; unrelated areas of the window
  were pixel-identical while the tab strip stayed valid.
- My original scenario now reproduces: with the editor viewport changed 61 % and the target region
  pixel-identical at 6 px margin, an id taken before the change was still accepted 33.1 s later.
- Refused as expected: moving/resizing the window, another window raised over the target, and an id
  used past its ~120 s lifetime (accepted at 90 s, refused at 125 s and 150 s).
- After a refusal, a fresh observation produced a new id and the action landed on the intended
  element.

Two boundaries worth knowing, neither a bug report. On this run the window was captured with
`screen-region`: with `PrintWindow` an overlapping window is not part of the capture, so the
visibility check is not exercised the same way — I have not tested that path. And on the rerun the
click itself came back `verified: false` and the ribbon did not switch tabs, so what I can confirm is
that the id is accepted or refused correctly, not that a background click executes the action.

Thanks for shipping it, and for the credit. My 0.6.7 patch stays where it belongs, as the historical
record; I am not applying it to 0.6.8.

---

## Notes for the owner

- Length is deliberate: one screen, factual, no request.
- The viewport bullet is the one that answers #124; keep it if the rest is trimmed.
- Do not attach frames: they show a desktop with unrelated windows.
