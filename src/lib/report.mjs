/**
 * Output formatting: one JSON envelope and small Markdown writers.
 *
 * JSON carries `schemaVersion` from the metric contract, the command that produced
 * it, the scope it covers, the sessions and an `unavailable` list. A metric that
 * could not be measured is `null` in JSON and "unavailable" in Markdown — never 0,
 * which would read as "it took no time".
 */
import fs from "node:fs";
import path from "node:path";
import { SCHEMA_VERSION } from "./contract.mjs";

export const TOOL_NAME = "dsh-meter";

export const round = (x) => (typeof x === "number" && Number.isFinite(x) ? Math.round(x) : null);
export const secs = (ms) => (typeof ms === "number" && Number.isFinite(ms) ? (ms / 1000).toFixed(2) + "s" : "unavailable");
export const int = (n) => (typeof n === "number" && Number.isFinite(n) ? String(n) : "unavailable");
export const pct = (x) => (typeof x === "number" && Number.isFinite(x) ? (100 * x).toFixed(1) + "%" : "unavailable");

export function envelope({ command, scope, sessions = [], aggregate = null, extra = {} }) {
  return {
    schemaVersion: SCHEMA_VERSION,
    tool: TOOL_NAME,
    command,
    generatedAt: new Date().toISOString(),
    scope,
    sessions,
    aggregate,
    ...extra,
  };
}

export function table(columns, rows) {
  const out = [`| ${columns.join(" | ")} |`, `|${columns.map(() => "---").join("|")}|`];
  for (const row of rows) out.push(`| ${row.map((c) => String(c ?? "unavailable")).join(" | ")} |`);
  return out.join("\n");
}

export function kv(rows) {
  return table(["metric", "value"], rows);
}

export function writeOutputs(payload, primary, options = {}) {
  if (options.json) {
    fs.mkdirSync(path.dirname(path.resolve(options.json)), { recursive: true });
    fs.writeFileSync(options.json, JSON.stringify(payload, null, 2) + "\n", "utf8");
  }
  if (options.md) {
    fs.mkdirSync(path.dirname(path.resolve(options.md)), { recursive: true });
    fs.writeFileSync(options.md, primary + "\n", "utf8");
  }
}

/** Two arms side by side: n, median, min, max, delta. */
export function abTable(metricRows) {
  return table(
    ["metric", "A", "B", "delta", "delta %"],
    metricRows.map((r) => [r.metric, r.a, r.b, r.delta, r.deltaPct]),
  );
}

export function median(values) {
  const v = values.filter((x) => typeof x === "number" && Number.isFinite(x)).sort((a, b) => a - b);
  if (v.length === 0) return null;
  const at = (v.length - 1) / 2;
  const lo = Math.floor(at);
  const hi = Math.ceil(at);
  return lo === hi ? v[lo] : v[lo] + (v[hi] - v[lo]) * (at - lo);
}

export function spread(values) {
  const v = values.filter((x) => typeof x === "number" && Number.isFinite(x));
  if (v.length === 0) return { n: 0, median: null, min: null, max: null };
  return { n: v.length, median: median(v), min: Math.min(...v), max: Math.max(...v) };
}
