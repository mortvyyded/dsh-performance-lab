/**
 * Reading DSH session logs: discovery, decompression, timestamp normalisation and
 * event hygiene. Shared by every `dsh-meter` subcommand so the rules are written
 * once.
 *
 * Nothing here measures anything: it returns events plus a list of problems it
 * found (bad lines, duplicates, missing timestamps) instead of hiding them.
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { findSessionFiles, defaultSessionsDir } from "../measure.mjs";

export { findSessionFiles, defaultSessionsDir };

/** The oldest runtime that can read a compressed log (`zlib.zstdDecompressSync`). */
export const MIN_NODE = "22.15.0";

/**
 * Refuse to run on a runtime that cannot do the job. Called once from the CLI so
 * the failure is a sentence, not a half-written report followed by a TypeError
 * deep inside the reader.
 */
export function assertNodeVersion(version = process.version) {
  const parts = String(version).replace(/^v/, "").split(".").map((part) => Number.parseInt(part, 10));
  const [major = 0, minor = 0] = parts;
  const [needMajor, needMinor] = MIN_NODE.split(".").map((part) => Number.parseInt(part, 10));
  if (major > needMajor || (major === needMajor && minor >= needMinor)) return;
  throw new Error(
    `dsh-meter needs Node.js >= ${MIN_NODE} (zlib.zstdDecompressSync, used for compressed logs); this is ${version}. ` +
      "Plain session.v4.jsonl logs still need 18+, but the tool refuses a runtime it cannot test.",
  );
}

/**
 * DSH writes `time` as epoch milliseconds, but older writers and resumed logs can
 * carry an ISO string or a numeric string. Normalise to ms, or null when the
 * value cannot be read as a time at all.
 */
export function normalizeTime(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const raw = value.trim();
    if (/^-?\d+(\.\d+)?$/.test(raw)) {
      const n = Number(raw);
      return Number.isFinite(n) ? n : null;
    }
    const parsed = Date.parse(raw);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return null;
}

/** Copy of one event with numeric `time` / `time0`, leaving the original untouched. */
export function normalizeEvent(event) {
  if (!event || typeof event !== "object") return null;
  const out = { ...event };
  const at = normalizeTime(event.time);
  if (at === null) delete out.time;
  else out.time = at;
  if (event.time0 !== undefined) {
    const t0 = normalizeTime(event.time0);
    if (t0 === null) delete out.time0;
    else out.time0 = t0;
  }
  return out;
}

/** Decompress one log file into events, counting the lines that would not parse. */
export function readLines(file) {
  let text;
  if (file.endsWith(".zstd")) {
    if (typeof zlib.zstdDecompressSync !== "function") {
      throw new Error("this Node cannot decompress .zstd logs (needs Node >= 22.15): " + process.version);
    }
    text = zlib.zstdDecompressSync(fs.readFileSync(file)).toString("utf8");
  } else {
    text = fs.readFileSync(file, "utf8");
  }
  const events = [];
  let badLines = 0;
  let lines = 0;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    lines++;
    try {
      events.push(JSON.parse(line));
    } catch {
      // A live session ends with a half-written line; a corrupt file has many.
      badLines++;
    }
  }
  return { events, badLines, lines };
}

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
 * Load one session: every log file in the directory, sorted by time, with
 * repeats dropped and every problem recorded.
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

  normalized.sort((a, b) => (a.time ?? 0) - (b.time ?? 0));

  const seen = new Set();
  const kept = [];
  let duplicates = 0;
  for (const event of normalized) {
    const key = `${event.type}|${event.time ?? ""}|${JSON.stringify(event.data ?? null)}`;
    if (seen.has(key)) {
      duplicates++;
      continue;
    }
    seen.add(key);
    kept.push(event);
  }
  if (duplicates > 0) warnings.push(`${duplicates} duplicate events dropped (same type, time and payload)`);

  const header = kept.find((e) => e.type === "session");
  const header0 = kept.find((e) => e.type === "request/header");
  const cfg = header0?.data?.header?.config;
  const depth = Number(header?.data?.delegationDepth ?? header0?.data?.header?.delegationDepth ?? 0);
  const timed = kept.filter((e) => typeof e.time === "number");
  return {
    dir,
    name: path.basename(dir),
    files: files.map((f) => f.file),
    events: kept,
    badLines,
    duplicates,
    warnings,
    depth,
    role: depth > 0 ? "delegated" : "parent",
    modelKey: cfg?.model ? `${cfg.provider ?? "?"}/${cfg.model}/${cfg.reasoningEffort ?? "default"}` : "unavailable",
    agentPreset: header?.agentPreset ?? header0?.data?.header?.agentPreset ?? null,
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
