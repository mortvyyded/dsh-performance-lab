# Draft: upstream issue and pull request

Status: **not submitted**. This file is a draft to paste, not a message that was sent.
Target repository: the one named in `dsh-computer-use-win`'s `package.json`
(`git+https://github.com/Yu-tao-Li/dsh-computer-use-win.git`), version 0.6.7.

---

## Issue

**Title:** Tool schemas cost ~16 kB of every prompt; MCP supports `tools/list` pagination and on-demand loading, the plugin uses neither

**Body:**

The plugin registers all fourteen tools at connection time, and each schema is written into
the system prompt of every request. Measured on one configuration: 14 tools,
16 030 characters of JSON schemas, 103 tools and 90 372 characters of schemas in the whole
prompt. A session that never touches the desktop pays that cost on every single call.

Two mechanisms MCP already offers would let a host decide:

1. **`tools/list` pagination** — the client already knows how to page.
2. **On-demand loading** — announce one loader tool with the catalogue in its description,
   then register the real tools when the model asks for them.

The plugin currently always announces everything, so a profile-level setting cannot reduce
the prompt at all.

**Reproduction.** Connect the plugin to a DSH profile, dump the first request's
`header.tools`, and count the `mcp-dsh-computer-use-win*` entries: all tools are present
before the model has done anything.

**Proposed behaviour.** Read `toolLoading` (`eager` | `on-demand`) and
`catalogDescriptionMaxLength` from the plugin's own settings block and forward them to the
bridge, so the host's choice reaches the transport. Announce a single `load_tools` tool
whose description carries a compact catalogue (name, one line, `controlType` hints), and
register the requested tools on first use.

**Measured effect of the patch.** Tools 103 → 90, schemas 90 372 → 74 685 characters, the
catalogue adds 1 958 characters: a net −13 729 characters (−13.2 %) of the prompt on the
same profiles. A loaded tool does not survive the turn — it must be loaded again by the next
turn's model, which is the trade to discuss.

---

## Pull request

**Title:** Add on-demand tool loading (`toolLoading: on-demand`) with a compact catalogue

**Summary**

- `mcp/dsh-plugin.mjs`: `bridgeConfig()` now forwards `toolLoading` and
  `catalogDescriptionMaxLength` from the profile's settings block into the bridge options.
- On-demand mode announces one loader tool; the catalogue is built from the same registry
  and capped at `catalogDescriptionMaxLength`.

**Compatibility**

Default remains `eager`, so nothing changes for existing users. The setting is read when the
MCP server starts, not per call, and is documented in the README.

**Cost, stated honestly**

The catalogue is not free: 1 958 characters for fourteen tools, against 16 030 characters of
schemas. Below roughly a dozen tools the trade disappears, which is why the mode is opt-in.

**Not covered**

The patch forwards the setting; the transport-side pagination itself is not implemented in
this diff, and a loaded tool is not remembered across turns. Both are deliberate — they
belong upstream, where the registry lives.

**Licence**

The diff is offered under the repository's own licence (MIT); the change keeps the original
copyright headers intact.
