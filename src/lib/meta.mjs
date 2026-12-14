/**
 * Session metadata and compaction accounting (P4).
 *
 * Every field says where it came from:
 *   observed     read from a log event as stored;
 *   derived      arithmetic or a cross-session link (`group` links a child to its
 *                parent through `subagent/catalog.childId`);
 *   unavailable  the Harness does not record it — reported as such, never guessed.
 *
 * Native vs PTC is NOT read from the preset name: it comes from the presence of
 * `tool/ptc-*` events (`executor`), and `sourceCommandId` is used only to tell an
 * automatic compaction from one started by a command, never as an executor proof.
 */
const OBSERVED = "observed";
const DERIVED = "derived";
const UNAVAILABLE = "unavailable";

export function metaOf(session, events, options = {}) {
  const header = events.find((e) => e.type === "request/header")?.data?.header;
  // 0.3.0-rc.1 writes the session header FLAT: `delegationDepth`, `agentPreset`,
  // `cwd` and `role` sit on the event itself, not under `data`. Older logs kept
  // them under `data`; read both, with the flat value first.
  const sessionEvent = events.find((e) => e.type === "session") ?? {};
  const sessionData = sessionEvent.data ?? {};
  const descriptor = events.find((e) => e.type === "subagent/descriptor")?.data ?? null;
  const selection = events.find((e) => e.type === "model/selection")?.data ?? null;
  const cfg = header?.config ?? {};

  const fields = {};
  const set = (name, value, source) => {
    fields[name] = { value: value ?? null, source: value === null || value === undefined ? UNAVAILABLE : source };
    return fields[name];
  };

  set("provider", cfg.provider ?? selection?.provider ?? descriptor?.agentProvider ?? null, OBSERVED);
  set("model", cfg.model ?? selection?.model ?? descriptor?.agentModel ?? null, OBSERVED);
  set("reasoningEffort", cfg.reasoningEffort ?? selection?.reasoningEffort ?? descriptor?.agentReasoningEffort ?? null, OBSERVED);
  // The preset the session actually ran: the last `agent-preset/selected` event
  // beats the header, because a session can be switched after it started.
  const preset =
    session?.agentPreset ??
    sessionEvent.agentPreset ??
    sessionData.agentPreset ??
    sessionEvent.data?.header?.config?.agentPreset ??
    header?.config?.agentPreset ??
    null;
  set("agentPreset", preset, OBSERVED);
  const presetNotes = session?.presetConflict
    ? `header says ${session.presetConflict.header}, agent-preset/selected says ${session.presetConflict.selected}`
    : session?.presetSource
      ? `source: ${session.presetSource}`
      : null;
  const depth =
    typeof sessionEvent.delegationDepth === "number"
      ? sessionEvent.delegationDepth
      : typeof sessionData.delegationDepth === "number"
        ? sessionData.delegationDepth
        : typeof session?.depth === "number"
          ? session.depth
          : null;
  set("delegationDepth", depth, OBSERVED);
  set("role", session?.role ?? sessionEvent.role ?? sessionData.role ?? null, session?.roleSource ?? OBSERVED);
  // An explicit workspace is not a cwd: keep it separate (MET-R06).
  set(
    "workspace",
    session?.workspace ?? sessionEvent.workspace ?? sessionData.workspace ?? sessionEvent.cwd ?? null,
    session?.workspaceSource ?? OBSERVED,
  );
  set("cwd", sessionEvent.cwd ?? sessionData.cwd ?? null, OBSERVED);
  set("subagentMode", descriptor?.mode ?? null, OBSERVED);
  set("subagentLabel", descriptor?.label ?? null, OBSERVED);
  set("subagentSpawn", descriptor?.provider ?? null, OBSERVED);
  set("parentSessionId", options.parentSessionId ?? null, options.parentSessionId ? DERIVED : UNAVAILABLE);
  set("parentLinkSource", options.parentSessionId ? "subagent/catalog.childId of the parent session" : null, options.parentSessionId ? DERIVED : UNAVAILABLE);
  set("executor", options.executor ?? null, options.executor ? OBSERVED : UNAVAILABLE);

  // Compaction: start gives the trigger, summary carries the summariser's own usage.
  const starts = events.filter((e) => e.type === "compaction/start");
  const summaries = events.filter((e) => e.type === "compaction/summary");
  const prunes = events.filter((e) => e.type === "compaction/prune");
  const startsById = new Map(starts.map((e) => [e.data?.compactionId, e]));
  let auto = 0;
  let manual = 0;
  let usageInput = 0;
  let usageCached = 0;
  let usageOutput = 0;
  let durationMs = 0;
  let shadowedTokens = 0;
  const models = new Set();
  for (const start of starts) {
    if (start.data?.sourceCommandId === undefined) auto++;
    else manual++;
  }
  for (const summary of summaries) {
    const usage = summary.data?.usage ?? {};
    usageInput += usage.inputTokens ?? 0;
    usageCached += usage.cacheReadTokens ?? 0;
    usageOutput += usage.outputTokens ?? 0;
    shadowedTokens += summary.data?.shadowedTokenCount ?? 0;
    if (summary.data?.model) models.add(`${summary.data.provider ?? "?"}/${summary.data.model}`);
    const start = startsById.get(summary.data?.compactionId);
    if (start && typeof summary.time === "number" && typeof start.time === "number") {
      durationMs += Math.max(0, summary.time - start.time);
    }
  }
  for (const prune of prunes) shadowedTokens += prune.data?.shadowedTokenCount ?? 0;

  const compaction = {
    count: starts.length || summaries.length,
    starts: starts.length,
    summaries: summaries.length,
    prunes: prunes.length,
    automatic: auto,
    manual,
    triggerSource: starts.some((s) => s.data?.sourceCommandId !== undefined) ? "sourceCommandId (command)" : "no sourceCommandId (automatic)",
    durationMs,
    usage: { inputTokens: usageInput, cacheReadTokens: usageCached, outputTokens: usageOutput },
    shadowedTokens,
    models: [...models],
    // The summariser call is its own model request: it is not one of the
    // session's assistant/message steps, so its usage is counted here and is NOT
    // already inside the assistant/message totals this meter sums.
    usageCountedSeparately: true,
    usageNote:
      "compaction/summary carries the summariser's own usage; the next request's inputTokens then includes the summary text, which shows up as prompt growth, not as a second copy of these tokens",
  };

  return {
    fields,
    provider: fields.provider.value,
    model: fields.model.value,
    reasoningEffort: fields.reasoningEffort.value,
    agentPreset: fields.agentPreset.value,
    presetNotes,
    delegationDepth: fields.delegationDepth.value,
    role: fields.role.value,
    workspace: fields.workspace.value,
    fieldNotes: { preset: presetNotes },
    parentSessionId: fields.parentSessionId.value,
    executor: fields.executor.value,
    subagent: descriptor
      ? { mode: descriptor.mode ?? null, label: descriptor.label ?? null, provider: descriptor.provider ?? null }
      : null,
    compaction,
    unavailable: Object.entries(fields)
      .filter(([, f]) => f.source === UNAVAILABLE)
      .map(([name]) => name),
  };
}

/**
 * Link child sessions to their parents through the parent's `subagent/catalog`.
 * Returns a map childId -> parent directory name; a child that no log mentions
 * keeps `unavailable` rather than a guess.
 */
export function linkChildren(sessions) {
  const links = new Map();
  for (const entry of sessions) {
    // A group run keeps only the child ids; a single session may pass its events.
    const ids =
      entry.childIds ?? (Array.isArray(entry.events) ? entry.events : []).filter((e) => e.type === "subagent/catalog").map((e) => e.data?.childId);
    for (const childId of ids ?? []) {
      if (typeof childId === "string" && childId) links.set(childId, entry.name);
    }
  }
  return links;
}
