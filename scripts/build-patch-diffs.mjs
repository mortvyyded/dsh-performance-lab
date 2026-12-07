/**
 * Build the publishable diffs for the dsh-computer-use-win patches.
 *
 * Only diffs are published: the package's own files are MIT, and shipping a
 * whole 160 KB or 290 KB third-party file would mean redistributing somebody
 * else's work with our changes inside it. The scripts below read the original
 * and patched copies that live outside this repository, produce a unified diff
 * with repository-relative `a/` and `b/` names, and write it here.
 *
 * Usage:
 *   node scripts/build-patch-diffs.mjs --backups <dir with the patch sets>
 *     where <dir> is the `backups` directory of the working repository that
 *     holds wcu-keyboard-patch/, visual-stale-patch/ and (optionally) a
 *     dsh-wcu-ondemand tools directory given with --ondemand.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASE = path.join(ROOT, "patches", "dsh-computer-use-win", "0.6.7");
const arg = (name) => {
  const index = process.argv.indexOf(name);
  return index > 0 ? process.argv[index + 1] : null;
};
const BACKUPS = arg("--backups");
const ONDEMAND = arg("--ondemand");

const read = (file) => fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");

/** One unified diff for one file, with `a/<rel>` and `b/<rel>` headers. */
function diffOne(beforeFile, afterFile, rel) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "patchdiff-"));
  const before = path.join(tmp, "before");
  const after = path.join(tmp, "after");
  fs.writeFileSync(before, read(beforeFile));
  fs.writeFileSync(after, read(afterFile));
  let out = "";
  try {
    out = execFileSync("git", ["diff", "--no-index", "--no-color", "--text", "--unified=3", before, after], {
      encoding: "utf8",
    });
  } catch (error) {
    if (error.status !== 1) throw error;
    out = error.stdout;
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  const lines = out.split("\n");
  const head = lines.findIndex((line) => line.startsWith("@@"));
  const body = lines.slice(head).join("\n");
  const indexLine = lines.find((line) => line.startsWith("index ")) ?? "";
  return `diff --git a/${rel} b/${rel}\n${indexLine ? `${indexLine}\n` : ""}--- a/${rel}\n+++ b/${rel}\n${body}`;
}

const writeDiff = (target, chunks) => {
  const text = chunks.filter(Boolean).join("");
  fs.writeFileSync(target, text.endsWith("\n") ? text : `${text}\n`);
  console.log(`wrote ${path.relative(ROOT, target)} (${Buffer.byteLength(text)} bytes)`);
};

if (BACKUPS) {
  const keyboard = path.join(BACKUPS, "wcu-keyboard-patch");
  writeDiff(path.join(BASE, "01-keyboard-and-verifyvalue", "keyboard-and-verifyvalue.diff"), [
    diffOne(path.join(keyboard, "orig", "server.mjs"), path.join(keyboard, "patched", "server.mjs"), "mcp/server.mjs"),
    diffOne(
      path.join(keyboard, "orig", "windows-uia.ps1"),
      path.join(keyboard, "patched", "windows-uia.ps1"),
      "scripts/windows-uia.ps1",
    ),
  ]);

  const visual = path.join(BACKUPS, "visual-stale-patch");
  writeDiff(path.join(BASE, "03-visual-stale-area-digest", "visual-controls.mjs.diff"), [
    diffOne(path.join(visual, "visual-controls.mjs.orig"), path.join(visual, "visual-controls.mjs"), "mcp/visual-controls.mjs"),
  ]);
  writeDiff(path.join(BASE, "03-visual-stale-area-digest", "windows-uia.ps1.diff"), [
    diffOne(path.join(visual, "windows-uia.ps1.orig"), path.join(visual, "windows-uia.ps1"), "scripts/windows-uia.ps1"),
  ]);
}

if (ONDEMAND) {
  writeDiff(path.join(BASE, "04-mcp-tool-on-demand", "dsh-plugin.diff"), [
    diffOne(path.join(ONDEMAND, "original", "dsh-plugin.mjs"), path.join(ONDEMAND, "patched", "dsh-plugin.mjs"), "mcp/dsh-plugin.mjs"),
  ]);
}
