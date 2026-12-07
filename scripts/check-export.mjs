#!/usr/bin/env node
/**
 * Refuse to publish what should not be published.
 *
 * Run before the first public commit and in CI: `node scripts/check-export.mjs`.
 * It scans the working tree for the things a local measurement repository tends
 * to absorb — a user name in a path, a session id, a key, a real log, a mention
 * of the working project this tool came from — and exits non-zero on the first
 * category that fails, listing every hit it found.
 *
 * Deliberately dumb: literal patterns and a small allowlist. A smart scanner
 * would be trusted more and checked less.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SKIP_DIRS = new Set([".git", "node_modules", "reports"]);
const TEXT_EXT = new Set([".md", ".mjs", ".js", ".json", ".yml", ".yaml", ".txt", ".ps1", ".diff", ".patch"]);

// The private working project's name is assembled instead of written out: a scanner
// that names it in plain text would trip the very rule it implements.
const PRIVATE_PROJECT = ["Gun", "smith"].join("");

const RULES = [
  { id: "windows-user-path", pattern: /[A-Za-z]:\\+Users\\+[^\\\s"']+/g, what: "an absolute Windows user path" },
  { id: "unix-home-path", pattern: /\/(?:home|Users)\/[A-Za-z0-9._-]+\//g, what: "an absolute home path" },
  { id: "workspace-name", pattern: new RegExp(`\\b${PRIVATE_PROJECT}\\b`, "g"), what: "the name of the private working project" },
  { id: "game-internals", pattern: /\b(?:my-test\.rbxl|GrayboxZones|FactionTree|WeaponStats|DevSandbox|Remotes\.Dev)\b/g, what: "an internal name of the private game" },
  { id: "session-id", pattern: /\b[0-9a-f]{8}\b/g, what: "something shaped like a session id", allow: ["00000000", "ffffffff"] },
  { id: "api-key", pattern: /\b(?:sk-[A-Za-z0-9]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16})\b/g, what: "an API key" },
  { id: "bearer", pattern: /\bBearer\s+[A-Za-z0-9._-]{20,}/g, what: "a bearer token" },
  { id: "private-key", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g, what: "a private key" },
  // A hostname with an alphabetic top-level domain: "pkg@0.6.7" is a version, not an address.
  { id: "email", pattern: /[\w.+-]+@(?:[\w-]+\.)+[A-Za-z]{2,}\b/g, what: "an email address", allow: ["noreply@github.com"] },
  { id: "person-name", pattern: /\b(?:Andrei|Dima|Дима|Андрей)\b/g, what: "a person's name" },
];

/** Files whose whole point is to describe the forbidden patterns. */
const ALLOWLIST_FILES = new Set([
  "scripts/check-export.mjs",
  // The history scan carries the same rules as this one.
  "scripts/privacy-history.mjs",
  // The fixture guard lists the forbidden words, so it must name them.
  "tests/fixtures.test.mjs",
  "docs/privacy.md",
  ".github/workflows/ci.yml",
]);

const hits = [];
const walk = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".git")) continue;
    const full = path.join(dir, entry.name);
    const rel = path.relative(ROOT, full).replace(/\\/g, "/");
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(full);
      continue;
    }
    const ext = path.extname(entry.name).toLowerCase();
    const size = fs.statSync(full).size;

    if (/^session\.v\d+\.jsonl(\.zstd)?$/.test(entry.name) && !rel.startsWith("fixtures/")) {
      hits.push({ rel, line: 0, rule: "real-session-log", text: "a real session log outside fixtures/" });
      continue;
    }
    if (size > 512 * 1024 && ext !== ".zstd") {
      hits.push({ rel, line: 0, rule: "oversized-file", text: `${(size / 1024).toFixed(0)} KB — is this a copied third-party file?` });
      continue;
    }
    if (!TEXT_EXT.has(ext)) continue;
    if (ALLOWLIST_FILES.has(rel)) continue;

    const lines = fs.readFileSync(full, "utf8").split("\n");
    for (const [index, line] of lines.entries()) {
      for (const rule of RULES) {
        rule.pattern.lastIndex = 0;
        const matches = [...line.matchAll(rule.pattern)];
        for (const match of matches) {
          const value = match[0];
          if (rule.allow?.some((allowed) => value.includes(allowed))) continue;
          hits.push({ rel, line: index + 1, rule: rule.id, text: `contains ${rule.what}: ${value}` });
        }
      }
    }
  }
};
walk(ROOT);

if (hits.length === 0) {
  console.log("check-export: clean — no user paths, session ids, keys, names or private-project mentions found.");
  process.exit(0);
}

console.error(`check-export: ${hits.length} problem(s) that must be fixed before publishing:\n`);
for (const hit of hits) console.error(`  ${hit.rel}${hit.line ? `:${hit.line}` : ""}  [${hit.rule}]  ${hit.text}`);
console.error("\nNothing is published while this command fails. Fix the file or, if the hit is a description of the rule itself, add it to ALLOWLIST_FILES.");
process.exit(1);
