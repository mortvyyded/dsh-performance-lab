/**
 * Tool-surface facts of one session: how many tools the model was offered, how
 * large their schemas were, which catalogs and loaders were in play, and which
 * tools were actually loaded later through `tool-addition`.
 *
 * Surface size is measured in characters of the serialised header, which is what
 * the log contains. Tokens are an estimate and are labelled as one.
 */
const CHARS_PER_TOKEN = 4;

const EXACT = new Map([
  ["pwsh", "shell"],
  ["compress", "context"],
  ["decompress", "context"],
  ["search_context", "context"],
  ["acp_status", "context"],
  ["acp_cache", "context"],
  ["subagent", "agents"],
  ["subagent_fork", "agents"],
  ["send_message", "agents"],
  ["list_agents", "agents"],
  ["wait_agent", "agents"],
  ["list_subagent_models", "agents"],
]);

const PREFIXES = [
  ["mcp__wincu__", "wincu"],
  ["mcp__roblox-devforum__", "devforum"],
  ["studio_", "studio"],
  ["roblox_", "studio"],
  ["desktop_", "desktop"],
  ["timeline_", "timeline"],
  ["session_", "session"],
  ["terminal_", "jobs"],
  ["job_", "jobs"],
  ["bridge_", "bridge"],
  ["lsp", "fs"],
  ["mcp__", "mcp-other"],
];

const FS_TOOLS = new Set(["read", "write", "edit", "glob", "grep", "read_image"]);
const WEB_TOOLS = new Set(["search", "web_fetch", "domain_search", "cache_search", "platform_search", "advanced_search", "research"]);

/** Coarse subsystem of a tool name. Classification only, never a measurement. */
export function groupOf(name) {
  const tool = String(name ?? "");
  if (EXACT.has(tool)) return EXACT.get(tool);
  for (const [prefix, group] of PREFIXES) if (tool.startsWith(prefix)) return group;
  if (FS_TOOLS.has(tool)) return "fs";
  if (WEB_TOOLS.has(tool)) return "web";
  return "other";
}

/**
 * Text blocks of every `system/message` and `user/message`. DSH delivers the
 * tool catalogs as system messages while the workspace instructions (AGENTS.md)
 * arrive as a `<system-reminder>` user message, so both types must be read.
 */
export function instructionTexts(events) {
  const texts = [];
  for (const event of events) {
    if (event.type !== "system/message" && event.type !== "user/message") continue;
    const content = event.data?.message?.content ?? event.data?.content;
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (block && block.type === "text" && typeof block.text === "string") texts.push(block.text);
    }
  }
  return texts;
}

/** Text blocks of every `system/message` only — where the MCP catalogs live. */
export function systemTexts(events) {
  const texts = [];
  for (const event of events) {
    if (event.type !== "system/message") continue;
    const content = event.data?.message?.content ?? event.data?.content;
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (block && block.type === "text" && typeof block.text === "string") texts.push(block.text);
    }
  }
  return texts;
}

const CATALOG_HEAD = "### On-demand tools from MCP server ";

/**
 * `tool-addition` payloads: DSH sends them inside a developer message. Walk the
 * data object for `{type: "tool-addition", name}` entries instead of matching the
 * serialised line, so a change of nesting does not silently zero the count.
 */
export function toolAdditions(events) {
  const found = [];
  const walk = (value) => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const item of value) walk(item);
      return;
    }
    if (value.type === "tool-addition" && typeof value.name === "string") found.push(value.name);
    for (const key of Object.keys(value)) walk(value[key]);
  };
  for (const event of events) {
    if (event.type !== "developer/message") continue;
    walk(event.data);
  }
  return found;
}

export function surfaceOf(events) {
  const header = events.find((e) => e.type === "request/header");
  const tools = Array.isArray(header?.data?.header?.tools) ? header.data.header.tools : [];
  const entries = tools.map((tool) => ({ name: String(tool?.name ?? "?"), chars: JSON.stringify(tool).length }));
  const total = tools.length ? JSON.stringify(tools).length : null;

  const groups = new Map();
  for (const entry of entries) {
    const key = groupOf(entry.name);
    const group = groups.get(key) ?? { group: key, tools: 0, chars: 0, calls: 0 };
    group.tools++;
    group.chars += entry.chars;
    groups.set(key, group);
  }

  const calls = new Map();
  for (const event of events) {
    if (event.type !== "tool/call") continue;
    const name = String(event.data?.name ?? "?");
    calls.set(name, (calls.get(name) ?? 0) + 1);
  }
  for (const entry of entries) entry.calls = calls.get(entry.name) ?? 0;
  for (const group of groups.values()) {
    group.calls = entries.filter((e) => groupOf(e.name) === group.group).reduce((n, e) => n + e.calls, 0);
  }

  const catalogs = [];
  for (const text of systemTexts(events)) {
    if (!text.startsWith(CATALOG_HEAD)) continue;
    const server = text.split("\n")[0].slice(CATALOG_HEAD.length).trim();
    catalogs.push({ server, chars: text.length, listed: (text.match(/^- /gm) ?? []).length });
  }

  const additions = toolAdditions(events);
  const dynamic = new Set(additions);

  return {
    tools: tools.length,
    chars: total,
    surfaceTokensEstimated: total === null ? null : Math.round(total / CHARS_PER_TOKEN),
    loaders: entries.filter((e) => e.name.includes("load_tools")).map((e) => e.name),
    catalogs,
    additions: { count: additions.length, names: [...dynamic] },
    groups: [...groups.values()].sort((a, b) => b.chars - a.chars),
    topBySize: [...entries].sort((a, b) => b.chars - a.chars).slice(0, 20),
    topByCalls: [...entries].sort((a, b) => b.calls - a.calls).slice(0, 20),
    neverCalled: entries.filter((e) => e.calls === 0).map((e) => e.name),
    headerFound: Boolean(header),
  };
}
