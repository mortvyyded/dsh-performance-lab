# 04 — MCP tool on-demand for the desktop plugin

Applies to `dsh-computer-use-win` **0.6.7**. Independent of patches 01–03.

## The problem

The host's MCP client supports deferred tool loading: a server exposes one loader tool plus a short
catalog, and the full schemas are pulled only when the model asks for them. The DevForum server uses
exactly that and drops from 11 tools to 1. The desktop plugin could not, because its plugin entry never
passed `toolLoading` from the profile to the MCP bridge — the option was read, stored, and then dropped on
the floor.

Cost of the 14 desktop tool schemas in every request: **16 030 characters**, and 14 of the 90 tool
entries. After the patch: 1 loader tool with a 356-character schema, plus a 1 958-character catalog
listing the 14 tools by name and one-line description.

One correction to that naive subtraction: the catalog is new text, so the honest figure is the delta,
not the removal. Measured over warm sessions: **−13 729 characters** (−13.2 %) of the whole prompt, not
−16 030.

## The change

`mcp/dsh-plugin.mjs`: `bridgeConfig()` now forwards two keys into `ctx.plugin(bridge, options)` —
`toolLoading` and `catalogDescriptionMaxLength`. Nine added lines,
[`dsh-plugin.diff`](dsh-plugin.diff).

## Hashes (SHA-256)

| file | before | after |
|---|---|---|
| `mcp/dsh-plugin.mjs` | `7B2E2F5895BC185D2CADC241A36989200C83C32E3DA55993C3DD874B65F66826` | `9F97C0866FC6F0F90789C8CDD3D910798BA9AC0A5D61DB4447D28E13FC4AF573` |

## Apply

```sh
cd ~/.dsh/profiles/desktop/node_modules/dsh-computer-use-win
cp mcp/dsh-plugin.mjs mcp/dsh-plugin.mjs.before-04
git apply -p1 --verbose <this-dir>/dsh-plugin.diff
```

Then add to the plugin's entry in the DSH profile (`cordis.patch.yml`):

```yaml
- id: mcp-dsh-computer-use-win
  toolLoading: lite
  # optional: catalogDescriptionMaxLength: 160 (default)
```

The plugin is reloaded without restarting DSH; the MCP server itself restarts, which is what makes the
new tool list take effect.

## Verify

Read-only session checks, no desktop actions performed:

1. `header.tools` count in the session log: 103 → 90.
2. The catalog block `### On-demand tools from MCP server …` appears once, 1 958 chars, 14 rows.
3. A request that needs the desktop calls `load_tools` first; the returned schemas appear as
   `tool-addition` events, and the next request's tool count drops again.

The acceptance run also produced an unexpected negative result worth knowing: a loaded tool does **not**
stay loaded across turns in that harness build, so a second task re-loads it.

## Rollback

```sh
cp mcp/dsh-plugin.mjs.before-04 mcp/dsh-plugin.mjs
```

Remove the two keys from the profile.

## Limits

- The patch depends on the host's `dsh-mcp-client` supporting `toolLoading`; it was verified on
  DSH 0.2.3-alpha.2. On a host without it the keys are ignored and nothing changes.
- The catalog truncates descriptions to 160 characters; a longer limit would cost prompt space again.
- Measured on one profile with one model. The percentage is a property of that prompt, not a constant.

## Upstream

A good pull request: the host side already implements the option, so this is a two-key passthrough plus a
profile line. `tools/dsh-wcu-ondemand` in the working repository holds the original A/B/C/D notes.
