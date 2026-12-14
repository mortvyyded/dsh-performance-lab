/**
 * The file layer of a session log: discovery, decompression, timestamp
 * normalisation and the one dedupe rule every reader shares.
 *
 * Kept apart from `logread.mjs` so that `measure.mjs` can read files without a
 * circular import through `logread` (which needs `findSessionFiles`).
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import os from "node:os";

/** The oldest runtime that can read a compressed log (`zlib.zstdDecompressSync`). */
export const MIN_NODE = "22.15.0";

export function assertNodeVersion(version = process.version) {
  const [major = 0, minor = 0] = String(version).replace(/^v/, "").split(".").map(Number);
  if (major > 22 || (major === 22 && minor >= 15)) return;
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

/**
 * Decompress one log file into events, counting the lines that would not parse.
 *
 * `zstdDecompressSync` decodes concatenated frames as one stream (checked on
 * Node 26 and documented for Node >= 22.15), so a log written by two appends
 * reads the same as a single-frame file.
 */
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
  // A hand-edited or Windows-written file may start with a BOM; without this the
  // first event silently becomes an "unparsed line".
  text = text.replace(/^\uFEFF/, "");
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

/** Every log file of one session directory; a directory may hold .jsonl and .jsonl.zstd. */
export function findSessionFiles(dir) {
  const found = [];
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/^session\.v\d+\.jsonl(\.zstd)?$/.test(entry.name)) {
        found.push({ file: full, mtime: fs.statSync(full).mtimeMs });
      }
    }
  };
  if (!fs.existsSync(dir)) return [];
  walk(dir);
  return found.sort((a, b) => a.mtime - b.mtime);
}

export function defaultSessionsDir() {
  return path.join(os.homedir(), ".dsh", "sessions");
}

/**
 * The identity of an event for dedupe. A log written twice (plain and zstd, or
 * an append that repeats a line) repeats the same line verbatim, so the same
 * `seq` is what marks a copy. `type|time|data` alone merged two REAL events that
 * happened to share a millisecond and a payload but had different `seq`
 * (MET-R05); including `seq` keeps them distinct while copies still collapse.
 * Logs without `seq` keep the old type + time + payload rule.
 */
export function dedupeKey(event) {
  const seq = event?.seq ?? event?.data?.seq;
  const seqPart = seq === undefined || seq === null ? "" : `|${seq}`;
  // Flat 0.3.0-rc.1 events keep their payload OUTSIDE `data` (for example
  // `agent-preset/selected` carries `agentPreset` at the top level). Two such
  // events with the same time and no seq merged into one key and one of them
  // vanished (MET-R05, round 2). Every top-level field except the envelope is
  // part of the identity now; verbatim copies still collapse.
  const extras = Object.keys(event ?? {})
    .filter((k) => k !== "type" && k !== "time" && k !== "seq" && k !== "data")
    .sort();
  const extraPart = extras.length ? "|" + extras.map((k) => `${k}=${JSON.stringify(event[k])}`).join(",") : "";
  return `${event.type}|${event.time ?? ""}${seqPart}|${JSON.stringify(event.data ?? null)}${extraPart}`;
}
