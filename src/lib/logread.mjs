/**
 * Reading DSH session logs: discovery, decompression, timestamp normalisation,
 * dedupe and the flat V4 header.
 *
 * A 0.3.0-rc.1 log begins with a FLAT `session` event — `delegationDepth`,
 * `agentPreset`, `cwd` and `role` sit on the event itself, not under `data`.
 * Older logs kept some of them under `data.header`; both shapes are read here so
 * one code path serves every archive.
 */
import fs from "node:fs";
import path from "node:path";
import {
  assertNodeVersion,
  findSessionFiles,
  defaultSessionsDir,
  dedupeKey,
  normalizeEvent,
  normalizeTime,
  readLines,
} from "./logfs.mjs";

export { findSessionFiles, defaultSessionsDir, normalizeEvent, normalizeTime, readLines, assertNodeVersion };

/**
 * Find the session directory behind a user-supplied spec: a path, or the first
 * characters of a directory name under the sessions root. DSH nests sessions one
 * level down (`<root>/--<workspace>--/<session>/`), so the search walks the root.
 */
export function resolveSessionDir(spec, root = defaultSessionsDir()) {
  if (!spec) throw new Error("a session directory or its name prefix is required");
  // A spec that looks like a path is taken at its word: reporting "no sessions
  // root at ~/.dsh/sessions" for a typo in a path sends the reader to the wrong
  // place, and the default root may not even be what the caller intended.
  const looksLikePath = path.isAbsolute(spec) || /[\\/]/.test(spec);
  if (fs.existsSync(spec)) {
    if (!fs.statSync(spec).isDirectory()) throw new Error("not a session directory: " + spec);
    return path.resolve(spec);
  }
  if (looksLikePath) throw new Error("no session directory at " + spec);
  if (!fs.existsSync(root)) throw new Error("no sessions root at " + root);
  let best = null;
  const walk = (dir, depth) => {
    if (depth > 3) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const full = path.join(dir, entry.name);
      if (entry.name.startsWith(spec) && findSessionFiles(full).length > 0) {
        const mtime = fs.statSync(full).mtimeMs;
        if (!best || mtime > best.mtime) best = { dir: full, mtime };
      }
      walk(full, depth + 1);
    }
  };
  walk(root, 0);
  if (!best) throw new Error(`no session directory starts with ${JSON.stringify(spec)} under ${root}`);
  return best.dir;
}

/**
 * Decode a workspace directory name (`--C-Users-a-b--`) only as a fallback for
 * logs that carry no `cwd`. The encoding is lossy: `C:\a-b` and `C:\a\b` both
 * become `--C-a-b--`, so a decoded name is marked `directory` and never trusted
 * over the header.
 */
export function workspaceFromDirName(name) {
  const inner = String(name).replace(/^--/, "").replace(/--$/, "");
  if (!inner) return null;
  return inner.replace(/-/g, "\\");
}

/**
 * The workspace a session belongs to, with where the value came from. An explicit
 * `workspace` field wins over `cwd`, and `cwd` wins over the bucket directory
 * name. The fallback decodes the WORKSPACE BUCKET (`<root>/--C-…--/<session>/`),
 * never the session directory itself: passing the session name produced a fake
 * workspace out of the session id (MET-R06).
 */
export function workspaceOf(cwd, bucketName, explicit) {
  if (typeof explicit === "string" && explicit.trim() !== "") {
    return { workspace: explicit.trim(), workspaceSource: "session header" };
  }
  if (typeof cwd === "string" && cwd.trim() !== "") return { workspace: cwd.trim(), workspaceSource: "cwd" };
  const decoded = bucketName ? workspaceFromDirName(bucketName) : null;
  return decoded
    ? { workspace: decoded, workspaceSource: "directory" }
    : { workspace: null, workspaceSource: "unavailable" };
}

/** The last `agent-preset/selected` wins; otherwise the header is the only word. */
function presetOf(events, header, nested) {
  let selected = null;
  for (const event of events) {
    if (event.type !== "agent-preset/selected") continue;
    // 0.3.0-rc.1 writes the payload flat on the event; older logs wrap it in data.
    const value = event.data?.agentPreset ?? event.agentPreset;
    if (typeof value === "string") selected = value;
  }
  const headered =
    typeof header?.agentPreset === "string"
      ? header.agentPreset
      : typeof nested?.config?.agentPreset === "string"
        ? nested.config.agentPreset
        : typeof nested?.agentPreset === "string"
          ? nested.agentPreset
          : null;
  if (selected && headered && selected !== headered) {
    return { agentPreset: selected, presetSource: "agent-preset/selected", presetConflict: { header: headered, selected } };
  }
  if (selected) return { agentPreset: selected, presetSource: "agent-preset/selected", presetConflict: null };
  if (headered) return { agentPreset: headered, presetSource: "session header", presetConflict: null };
  return { agentPreset: null, presetSource: "unavailable", presetConflict: null };
}

/**
 * Load one session: every log file in the directory (plain and zstd together if
 * both exist), normalised, sorted, repeats dropped, every problem recorded.
 */
export function loadSession(spec, options = {}) {
  const dir = resolveSessionDir(spec, options.root);
  const files = findSessionFiles(dir);
  if (files.length === 0) throw new Error("no session.v*.jsonl[.zstd] in " + dir);
  const warnings = [];
  const events = [];
  let badLines = 0;
  for (const { file } of files) {
    try {
      const parsed = readLines(file);
      badLines += parsed.badLines;
      if (parsed.badLines > 0) {
        warnings.push(`${path.basename(file)}: ${parsed.badLines} of ${parsed.lines} lines did not parse (truncated tail or corrupt)`);
      }
      events.push(...parsed.events);
    } catch (error) {
      warnings.push(`${path.basename(file)}: unreadable (${error.message})`);
    }
  }
  const normalized = [];
  let untimed = 0;
  for (const raw of events) {
    const event = normalizeEvent(raw);
    if (!event) continue;
    if (typeof event.time !== "number") untimed++;
    normalized.push(event);
  }
  if (untimed > 0) warnings.push(`${untimed} events carry no readable time; they are counted but not placed on the clock`);

  // Stable sort: equal timestamps keep file order, so a resuming append stays
  // after the events it followed even when both were written in the same ms.
  normalized.sort((a, b) => (a.time ?? 0) - (b.time ?? 0));

  const seen = new Set();
  const kept = [];
  let duplicates = 0;
  for (const event of normalized) {
    const key = dedupeKey(event);
    if (seen.has(key)) {
      duplicates++;
      continue;
    }
    seen.add(key);
    kept.push(event);
  }
  if (duplicates > 0) warnings.push(`${duplicates} duplicate events dropped (same type, time, seq and payload)`);

  const header = kept.find((e) => e.type === "session") ?? null;
  const header0 = kept.find((e) => e.type === "request/header");
  const nested = header?.data?.header ?? header0?.data?.header ?? null;
  const cfg = nested?.config ?? header0?.data?.header?.config;
  // Flat V4 first, nested V3 second: 0.3.0-rc.1 keeps depth/preset/cwd on the
  // event itself (DSH-030 §5.1), older archives put them under data.header.
  const depth = Number(header?.delegationDepth ?? header?.data?.delegationDepth ?? nested?.delegationDepth ?? 0);
  const roleObserved =
    typeof header?.role === "string"
      ? header.role
      : typeof header?.data?.role === "string"
        ? header.data.role
        : typeof nested?.role === "string"
          ? nested.role
          : null;
  const preset = presetOf(kept, header, nested);
  const cwd = header?.cwd ?? header?.data?.cwd ?? nested?.cwd ?? null;
  // The bucket is the workspace DIRECTORY above the session, not the session
  // directory itself (MET-R06).
  const bucket = path.basename(path.dirname(dir));
  const explicitWorkspace = header?.workspace ?? header?.data?.workspace ?? nested?.workspace ?? cfg?.workspace ?? null;
  const workspace = workspaceOf(cwd, bucket, explicitWorkspace);
  const seedEvents = kept.filter((e) => e.type === "session/end-seed");
  const timed = kept.filter((e) => typeof e.time === "number");

  return {
    dir,
    name: path.basename(dir),
    files: files.map((f) => f.file),
    events: kept,
    badLines,
    duplicates,
    dedupe: { files: files.length, events: normalized.length, duplicates },
    warnings,
    depth,
    depthSource: typeof header?.delegationDepth === "number" ? "session header (flat)" : "derived",
    role: roleObserved ?? (depth > 0 ? "delegated" : "parent"),
    roleSource: roleObserved ? "observed" : "derived from delegationDepth",
    cwd,
    workspace: workspace.workspace,
    workspaceSource: workspace.workspaceSource,
    modelKey: cfg?.model ? `${cfg.provider ?? "?"}/${cfg.model}/${cfg.reasoningEffort ?? "default"}` : "unavailable",
    agentPreset: preset.agentPreset,
    presetSource: preset.presetSource,
    presetConflict: preset.presetConflict,
    seedEndAt: seedEvents.length ? seedEvents[seedEvents.length - 1].time ?? null : null,
    seededEvents: seedEvents.length,
    startedAt: timed.length ? timed[0].time : null,
    endedAt: timed.length ? timed[timed.length - 1].time : null,
  };
}

/** Every session directory under the root, newest last. */
export function listSessionDirs(root = defaultSessionsDir()) {
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith("."))
    .map((e) => ({ dir: path.join(root, e.name), name: e.name, mtime: fs.statSync(path.join(root, e.name)).mtimeMs }))
    .sort((a, b) => a.mtime - b.mtime);
}
