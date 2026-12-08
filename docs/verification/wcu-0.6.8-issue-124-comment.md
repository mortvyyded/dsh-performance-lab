# Retest report posted to issue #124 (published)

Status: **PUBLISHED** — the comment below is live in the upstream issue and is reproduced here verbatim
as the public record of the 0.6.8 retest. Nothing in this file is a draft, and no further comment is
posted or edited by this repository.

| Field | Value |
| --- | --- |
| Issue | [Yu-tao-Li/dsh-computer-use-win#124](https://github.com/Yu-tao-Li/dsh-computer-use-win/issues/124) |
| Comment | [issuecomment-7522565260](https://github.com/Yu-tao-Li/dsh-computer-use-win/issues/124#issuecomment-7522565260) |
| Author | [@mortvyyded](https://github.com/mortvyyded) |
| Published | 2026-12-08T15:55:07Z |
| Last edited | 2026-12-08T16:35:14Z (owner edit; content accepted as published) |
| Package under test | `dsh-computer-use-win@0.6.8`, unmodified tarball, `sha256 F1A812EC52D9ABCDF2F59308CE6665910D74B5E0C434E9F4CEE28B6CD4FE1A94` |
| Retest detail | [`wcu-0.6.8-live-retest.md`](wcu-0.6.8-live-retest.md) |

## Comment body (verbatim)

<!-- verbatim: body fetched with `gh api repos/Yu-tao-Li/dsh-computer-use-win/issues/comments/7522565260 --jq .body` -->

> Thanks, [@mortvyyded](https://github.com/mortvyyded), for tracing the stale-ID check through the MCP server and PowerShell input guard.
>
> Version 0.6.8 keeps the whole-image hash as the fast path. If it changes, both checks compare the exact pixels around the target control, with a six-pixel margin clipped to the capture. The checks still enforce window identity, geometry, visibility, and the 120-second lifetime. A change to the target pixels requires a fresh observation.
>
> We tested OmniParser on a hidden Windows desktop. A static Undo control accepted its original visual ID while another region animated. Rearranging the toolbar caused the old ID to be rejected. We have not run Roblox Studio ourselves. If you can retest with 0.6.8, please let us know what you find. [0.6.8 release notes](https://github.com/Yu-tao-Li/dsh-computer-use-win/releases/tag/v0.6.8)

Thanks for your patience. I've now retested the unmodified v0.6.8 package in Roblox Studio on Windows 11.

The regional freshness check at the MCP level appears to work correctly:

- The editor viewport was changed before clicking, resulting in 524,531 changed pixels out of 856,320 (61.25%).
- The target region, including the 6 px margin, remained pixel-identical.
- The original visual ID was accepted 33.1 seconds after observation, without re-observation or coordinate fallback.
- Changes to target pixels, window geometry, target occlusion, and expired IDs were rejected in the tested scenarios.

However, I found a remaining distinction between ID acceptance and action delivery.

The background PostMessage click was accepted with `verified: false`, but the Roblox Studio ribbon did not switch tabs.

Using `dispatch: "foreground"` was rejected by the PowerShell guard with:

`WCU_VISUAL_STALE: the window or icon changed. Observe the window again.`

A background click did successfully switch tabs in another scenario, so I cannot generalize this delivery failure or establish its cause.

So I can confirm the regional freshness behavior at the MCP level, but not yet successful end-to-end interaction in the original scenario.

The retest used `screen-region` capture. The PrintWindow path was not tested.

Your upstream implementation is a meaningful improvement over 0.6.7. I'm keeping my original patch as a historical record rather than applying it to 0.6.8.

Thanks again for implementing the fix.
