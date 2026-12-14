// Relative Markdown links must resolve. GitHub renders a broken one as plain text,
// which is how a reader silently loses the document that explains a number.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function markdownFiles(dir = ROOT, found = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    // Untracked scratch (see .gitignore): third-party copies and local checkpoints
    // whose own links are not this repository's documentation.
    if ([".git", "node_modules", ".dsh-audit", "backups", "diag"].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) markdownFiles(full, found);
    else if (entry.name.endsWith(".md")) found.push(full);
  }
  return found;
}

test("every relative Markdown link points at something that exists", () => {
  const missing = [];
  let checked = 0;
  for (const file of markdownFiles()) {
    const text = fs.readFileSync(file, "utf8");
    for (const match of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      const target = match[1];
      if (/^(https?:|mailto:|#)/.test(target)) continue;
      // A link to a directory may end with a slash; `fs.existsSync` on Windows
      // rejects "dir/" even when the directory exists, so the slash is stripped.
      const withoutAnchor = decodeURI(target.split("#")[0]).replace(/\/+$/, "");
      if (!withoutAnchor) continue;
      checked++;
      if (!fs.existsSync(path.resolve(path.dirname(file), withoutAnchor))) {
        missing.push(`${path.relative(ROOT, file)} -> ${target}`);
      }
    }
  }
  assert.ok(checked > 50, `expected to check the documentation links, checked ${checked}`);
  assert.deepEqual(missing, [], "broken relative links:\n" + missing.join("\n"));
});
