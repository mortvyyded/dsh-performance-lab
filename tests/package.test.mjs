// What npm would publish must be what a reader of the package is promised: an entry
// point the command shim can start, a `files` list whose entries exist, and prose whose
// links leave the package deliberately (absolute URLs) rather than by accident.
//
// Every defect guarded here was invisible to `node bin/dsh-meter.mjs`: the interpreter
// supplies what the missing shebang withheld, and a link to `docs/` resolves in a
// checkout while leading nowhere in `node_modules`.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));

function walk(dir, found) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, found);
    else found.add(path.relative(ROOT, full).split(path.sep).join("/"));
  }
}

// npm: an entry with a trailing slash is a directory and pulls in its whole subtree;
// any other entry is a single path relative to the package root.
function publishedFiles() {
  const found = new Set();
  for (const entry of pkg.files ?? []) {
    const clean = entry.replace(/\/+$/, "");
    const full = path.join(ROOT, clean);
    if (!fs.existsSync(full)) continue;
    if (fs.statSync(full).isDirectory()) walk(full, found);
    else found.add(clean);
  }
  return found;
}

const published = publishedFiles();

test("the entry point starts with a shebang, so the installed command runs", () => {
  const binPath = path.join(ROOT, Object.values(pkg.bin ?? {})[0] ?? "");
  const firstLine = fs.readFileSync(binPath, "utf8").split("\n", 1)[0];
  assert.match(firstLine, /^#!\s*\S+/, `first line is not a shebang: ${JSON.stringify(firstLine)}`);
  assert.match(firstLine, /\bnode\b/, "the shebang must name node");
});

test("every files entry exists", () => {
  const missing = (pkg.files ?? []).filter((entry) => !fs.existsSync(path.join(ROOT, entry)));
  assert.deepEqual(missing, [], "missing files entries:\n" + missing.join("\n"));
});

test("the bin, main and exports targets are inside the package", () => {
  const targets = [
    ...Object.values(pkg.bin ?? {}),
    pkg.main,
    ...Object.values(pkg.exports ?? {}).flatMap((value) =>
      typeof value === "string" ? [value] : Object.values(value),
    ),
  ].filter(Boolean);

  const outside = targets
    .map((target) => target.replace(/^\.\//, ""))
    .filter((target) => !target.includes("*"))
    .filter((target) => !published.has(target));
  assert.deepEqual(outside, [], "targets a consumer cannot reach:\n" + outside.join("\n"));
});

test("repository and bugs point at this repository", () => {
  // The first release named an organisation that does not exist, and nothing caught it:
  // the field is only read by humans and by tooling that never runs offline.
  for (const field of ["repository", "bugs"]) {
    const url = typeof pkg[field] === "string" ? pkg[field] : pkg[field]?.url;
    assert.match(url ?? "", /github\.com\/mortvyyded\/dsh-performance-lab\b/, `${field}.url: ${url}`);
  }
});

test("relative links in published Markdown stay inside the package", () => {
  const stray = [];
  for (const file of [...published].filter((name) => name.endsWith(".md"))) {
    const text = fs.readFileSync(path.join(ROOT, file), "utf8");
    for (const match of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      const target = match[1];
      if (/^(https?:|mailto:|#)/.test(target)) continue;
      const withoutAnchor = decodeURI(target.split("#")[0]);
      if (!withoutAnchor) continue;
      const resolved = path
        .relative(ROOT, path.resolve(path.dirname(path.join(ROOT, file)), withoutAnchor))
        .split(path.sep)
        .join("/");
      if (!published.has(resolved)) stray.push(`${file} -> ${target}`);
    }
  }
  assert.deepEqual(stray, [], "links to files the package does not contain:\n" + stray.join("\n"));
});
