# Patch 04 — MCP tool on-demand, 0.6.11 rebase

`mcp/dsh-plugin.mjs` only. Same change as the 0.6.7 patch 04, re-expressed against the
**official 0.6.11** package (MIT, © Yu-tao-Li). Only the diff is published here; no file of the
package is redistributed.

## Why the patch exists

The plugin builds the in-box MCP client's configuration as an **explicit object literal** and never
forwards the client's own on-demand keys, so the host lists all 14 desktop tools in every prompt:

- `bridgeConfig()` ends the object at `toolCallTimeoutMs`, `failOnStartupError`
  (`mcp/dsh-plugin.mjs:190–192` in the official 0.6.11) — no `toolLoading`, no
  `catalogDescriptionMaxLength`. The string `toolLoading` does not occur anywhere in the official file.
- The host supports them: `@deepseek-ai/dsh-mcp-client` 0.3.0-rc.1 (`lib/index.js:1301`) builds a
  `McpToolLoader` only when `config.toolLoading === "on-demand"`, and its schema
  (`:1771-1772`, `:1788-1789`) accepts `toolLoading: "eager" | "on-demand"` (default `eager`) and
  `catalogDescriptionMaxLength: natural >= 4`.
- 0.6.11's own `WCU_TOOL_MODE` (`lite`/`full`/`lazy`) is a **server-side** gate: the tools are not
  listed at all. It is not the host catalogue that the prompt budget depends on, so it does not
  replace this patch.

## Base and result

| item | value |
|---|---|
| package | `dsh-computer-use-win` **0.6.11** from the registry |
| tarball | `https://registry.npmjs.org/dsh-computer-use-win/-/dsh-computer-use-win-0.6.11.tgz` |
| tarball bytes / sha256 | 1 053 784 / `4E6959878CC84BF6C6B292E3BD4FF449C3D0895F654301D7E15687F64FDD618D` |
| registry shasum / integrity | `c93b82182dde28ab922ae5927a1047af2c817f08` / `sha512-vMRunIBBSn7dKZivBKQucoaP++88LbU+zMzwcCCGR8pBtCIRltZzGMLJuHdENnczybc1EdpsPGG3dw8NALUK6A==` |
| `mcp/dsh-plugin.mjs` base, sha256 | `836B9239715F4B9EBC33CC54B9E27332953D3368D275DDCDCBFAEBE2639DCBF4` (73 340 bytes) |
| `mcp/dsh-plugin.mjs` patched, sha256 | `99158338A46D01630B43073FC5B673D5F9975F8B5A9A9292CF3A8A46229DEA66` (73 846 bytes, +506) |
| `mcp/server.mjs` | untouched by this diff |
| licence of the patched package | MIT, © Yu-tao-Li |

Check the base hash before applying: a mismatch means the tarball is not the one this diff was cut
against, and the patch is not expected to apply.

The diff is [`04-mcp-tool-on-demand.diff`](04-mcp-tool-on-demand.diff); it applies with
`git -c core.autocrlf=false apply -p1` from the package root and yields exactly the patched hash
above (checked on a pristine extracted tarball).

## The change

```js
    toolCallTimeoutMs: config.toolCallTimeoutMs ?? 90000,
    failOnStartupError: config.failOnStartupError ?? false,
    // Local patch 04: forward the in-box MCP client's on-demand
    // loading keys. Both are optional and absent by default, which keeps the
    // eager (load everything at startup) behaviour unchanged.
    ...(config.toolLoading === 'on-demand' || config.toolLoading === 'eager'
      ? { toolLoading: config.toolLoading }
      : {}),
    ...(Number.isFinite(config.catalogDescriptionMaxLength)
      ? { catalogDescriptionMaxLength: config.catalogDescriptionMaxLength }
      : {})
  };
```

Note the comma after `failOnStartupError`. In 0.6.11 that line is the last property and has **no**
trailing comma; inserting after it without adding one produces `SyntaxError: Unexpected token '...'`.

## Tests run for this rebase

1. **Unit, `bridgeConfig`.** The patched module returns
   `{"toolLoading":"on-demand","catalogDescriptionMaxLength":160}` when those keys are passed, and
   `null/null` when they are not (eager behaviour unchanged, `eager` passes through). The official
   0.6.11 returns `null/null` even when the keys are passed — the patch is the only carrier.
2. **Isolated stdio surface.** A standalone probe spawns the package's own `mcp/server.mjs` with a
   full-mode settings file: patched and official 0.6.11 give the **same** catalogue — 26 tools,
   2 263 characters of descriptions, identical names, `health ok`. The patch changes forwarding only,
   not the tool surface.
3. **Clean apply** on a pristine extracted 0.6.11 tarball, as above, followed by `node --check`.

`node --check` and the unit test are reproducible without a desktop session. The stdio probe needs
only a Node runtime; it does not open a window.

## Rollback

1. Restore the file from the official tarball (or `git apply -R` the diff with
   `core.autocrlf=false`), and confirm the base hash.
2. Restart the host so the plugin is loaded with the restored file.

Nothing else is changed: no `package.json`, no settings, no other file of the package.

## Scope

Patches 01–03 are not carried to 0.6.11; they stay as the 0.6.7 record. This diff is offered under
the same MIT terms as the package, and a copy of the patched file must keep the upstream copyright
notice if it is redistributed.
