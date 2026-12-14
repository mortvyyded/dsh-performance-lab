// Repairs cp1252-read-as-cp1251 mojibake that crept into the patch READMEs when they
// were written through PowerShell. The sequences are built from code points so the
// script never depends on the encoding it is saved in. Run with --check to only
// report the files and counts (exit 1 when anything is still damaged).
import fs from "node:fs";
import path from "node:path";

const v = String.fromCharCode(0x432); // Cyrillic ve
const br = String.fromCharCode(0x402); // Cyrillic capital DJE
const map = [
  [v + br + String.fromCharCode(0x201d), String.fromCharCode(0x2014)], // em dash
  [v + br + String.fromCharCode(0x201c), String.fromCharCode(0x2013)], // en dash
  [v + br + String.fromCharCode(0xa6), String.fromCharCode(0x2026)],   // ellipsis
  [v + String.fromCharCode(0x2020) + String.fromCharCode(0x2019), String.fromCharCode(0x2192)], // right arrow
  [String.fromCharCode(0x412) + String.fromCharCode(0xa9), String.fromCharCode(0xa9)], // copyright
];

const root = process.cwd();
const check = process.argv.includes("--check");
let damaged = 0;
let fixed = 0;

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".git" || entry.name === "node_modules") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
      continue;
    }
    if (!/\.(md|mjs|json|yml|txt|ps1|diff|patch)$/.test(entry.name)) continue;
    const text = fs.readFileSync(full, "utf8");
    let next = text;
    const counts = [];
    for (const [from, to] of map) {
      const n = next.split(from).length - 1;
      if (n) counts.push(n);
      next = next.split(from).join(to);
    }
    if (next !== text) {
      damaged++;
      if (check) {
        console.log(counts.join(",") + "\t" + path.relative(root, full));
      } else {
        fs.writeFileSync(full, next, "utf8");
        console.log("fixed " + path.relative(root, full) + " (" + counts.join(",") + ")");
        fixed++;
      }
    }
  }
}

walk(root);
if (check) {
  console.log("files damaged: " + damaged);
  process.exit(damaged ? 1 : 0);
}
console.log("files fixed: " + fixed);
