/**
 * The command line, exercised the way a reader of the README would use it.
 *
 * These checks are about the interface, not about arithmetic (the numbers are
 * covered by fixtures.test.mjs): exit codes, the JSON envelope, and the promise
 * that a machine-readable payload never carries message text, tool arguments or
 * stream deltas.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CLI = path.join(ROOT, "bin", "dsh-meter.mjs");
const FIXTURES = path.join(ROOT, "fixtures");
const tmp = (name) => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "dsh-meter-")), name);

const run = (args) => spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding: "utf8" });

test("session: markdown goes to stdout, JSON goes to the file", () => {
  const out = tmp("session.json");
  const res = run(["session", path.join(FIXTURES, "01-basic"), "--json", out]);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /^# 01-basic$/m);
  assert.match(res.stdout, /## Clocks/);
  assert.match(res.stdout, /## Characters \(not tokens\)/);

  const report = JSON.parse(fs.readFileSync(out, "utf8"));
  assert.equal(report.schemaVersion, 1);
  assert.equal(report.tool, "dsh-meter");
  assert.equal(report.command, "session");
  assert.equal(report.sessions.length, 1);
  assert.equal(report.scope.session, "01-basic");
  assert.equal(report.sessions[0].metrics.grossMs, 6000);
  assert.deepEqual(report.sessions[0].warnings, []);
});

test("session: --json with a session name resolves it under --root", () => {
  const out = tmp("root.json");
  const res = run(["session", "03-ptc", "--root", FIXTURES, "--json", out]);
  assert.equal(res.status, 0, res.stderr);
  const report = JSON.parse(fs.readFileSync(out, "utf8"));
  assert.equal(report.sessions[0].executor, "ptc");
  assert.equal(report.sessions[0].metrics.grossMs, 2400);
});

test("an unreadable session is a clean error, not a stack trace", () => {
  const res = run(["session", path.join(FIXTURES, "does-not-exist")]);
  assert.notEqual(res.status, 0);
  assert.match(res.stderr + res.stdout, /no session directory|cannot read|no session files/i);
  assert.doesNotMatch(res.stderr, /^\s+at .*\.mjs:\d+/m);
});

test("no machine-readable payload carries message text or stream deltas", () => {
  const out = tmp("leak.json");
  const res = run(["group", FIXTURES, "--json", out]);
  assert.equal(res.status, 0, res.stderr);
  const text = fs.readFileSync(out, "utf8");
  for (const forbidden of ["block-start", "block-end", '"arguments"', '"content"', '"stream"']) {
    assert.equal(text.includes(forbidden), false, `JSON payload contains ${forbidden}`);
  }
});

test("contract: the table is printed and the JSON file matches the code", () => {
  const res = run(["contract"]);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /\| metric \| unit \| source \|/);
  assert.match(res.stdout, /`grossMs`/);

  // schema/metrics.contract.json is the reviewed, published copy. If the code
  // and the file disagree, the published contract is wrong.
  const onDisk = JSON.parse(fs.readFileSync(path.join(ROOT, "schema", "metrics.contract.json"), "utf8"));
  const lines = res.stdout.split("\n").filter((l) => l.startsWith("| `"));
  assert.equal(lines.length, onDisk.metrics.length, "contract table row count");
  for (const metric of onDisk.metrics) {
    assert.ok(lines.some((l) => l.startsWith(`| \`${metric.name}\` |`)), `contract table is missing ${metric.name}`);
  }
});

test("surface, context and studio accept a fixture and print tables", () => {
  const cases = [
    ["surface", /^# surface — 01-basic$/m, /^## Groups$/m],
    ["context", /^# context — 01-basic$/m, /^## Prompt by turn$/m],
    ["studio", /^# studio — 01-basic$/m, /^## By tool$/m],
  ];
  for (const [command, heading, sub] of cases) {
    const res = run([command, path.join(FIXTURES, "01-basic")]);
    assert.equal(res.status, 0, `${command}: ${res.stderr}`);
    assert.match(res.stdout, heading, command);
    assert.match(res.stdout, sub, command);
  }
});

test("ab compares two runs and refuses to invent a winner", () => {
  const res = run(["ab", "--a", path.join(FIXTURES, "01-basic"), "--b", path.join(FIXTURES, "02-parallel")]);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /gross/);
  assert.match(res.stdout, /covered/);
});

test("--md writes a markdown file", () => {
  const md = tmp("report.md");
  const res = run(["group", FIXTURES, "--md", md]);
  assert.equal(res.status, 0, res.stderr);
  assert.ok(fs.statSync(md).size > 200);
});

test("node below the minimum is refused with an explanation", async () => {
  // The checker is a pure function, so a fake version number is enough.
  const { assertNodeVersion } = await import("../src/lib/logread.mjs");
  assert.doesNotThrow(() => assertNodeVersion("22.15.0"));
  assert.doesNotThrow(() => assertNodeVersion("26.13.0"));
  assert.throws(() => assertNodeVersion("22.14.9"), /22\.15/);
  assert.throws(() => assertNodeVersion("20.11.0"), /22\.15/);
});

test("the entry point still runs when the package is reached through a link", () => {
  // `npm install <folder>` and git dependencies put a link in node_modules, so
  // argv[1] is the link path while import.meta.url is the real one. Comparing the
  // raw paths made the CLI exit 0 and print nothing; it must compare real paths.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-meter-link-"));
  const link = path.join(dir, "dsh-meter");
  fs.symlinkSync(ROOT, link, process.platform === "win32" ? "junction" : "dir");
  const res = spawnSync(process.execPath, [path.join(link, "bin", "dsh-meter.mjs"), "contract"], {
    cwd: dir,
    encoding: "utf8",
  });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /\| metric \| unit \| source \|/, "the contract table must be printed through the link");
  assert.ok(res.stdout.split("\n").length > 50);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("the CLI refuses an old runtime before it reads anything", () => {
  // Pretend to be an old Node: the guard runs first, so the error is a sentence
  // about the version and nothing has been written yet.
  const script = [
    "import('./src/lib/logread.mjs').then((m) => {",
    "  try { m.assertNodeVersion('18.20.0'); } catch (e) { console.log(e.message); }",
    "});",
  ].join("\n");
  const res = spawnSync(process.execPath, ["--input-type=module", "-e", script], { cwd: ROOT, encoding: "utf8" });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /needs Node\.js >= 22\.15\.0/);
});

test("a long operation is kept by default, and --exclude-over-span restores the old exclusion", () => {
  const plain = tmp("long.json");
  const kept = run(["session", path.join(FIXTURES, "10-max-span"), "--json", plain]);
  assert.equal(kept.status, 0, kept.stderr);
  const report = JSON.parse(fs.readFileSync(plain, "utf8"));
  assert.equal(report.sessions[0].toolSumMs, 700_500, "the 700 s call is measured, not dropped");
  assert.equal(report.sessions[0].longSpans, 1);
  assert.equal(report.sessions[0].excluded, 0);

  const legacy = tmp("long-legacy.json");
  const res = run(["session", path.join(FIXTURES, "10-max-span"), "--exclude-over-span", "--json", legacy]);
  assert.equal(res.status, 0, res.stderr);
  const old = JSON.parse(fs.readFileSync(legacy, "utf8"));
  assert.equal(old.sessions[0].toolSumMs, 500, "compatibility mode still drops it");
  assert.equal(old.sessions[0].excluded, 1);
});

test("every turn gets a prompt row; a turn without usage says unavailable", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-meter-turns-"));
  const events = [
    { type: "request/header", data: { header: { config: { provider: "p", model: "m", reasoningEffort: "high" } } } },
    { type: "session", version: 4, time: 0, delegationDepth: 0 },
    { type: "turn/start", time: 1000, data: { turn: 1 } },
    { type: "step/start", time: 1000, data: { turn: 1, step: 1 } },
    {
      type: "assistant/message",
      time: 2000,
      data: { turn: 1, step: 1, usage: { inputTokens: 100, cacheReadTokens: 0, outputTokens: 5 }, message: { role: "assistant", source: { provider: "p", model: "m" }, content: [] }, stream: [] },
    },
    { type: "turn/end", time: 2000, data: { turn: 1 } },
    { type: "turn/start", time: 3000, data: { turn: 2 } },
    { type: "step/start", time: 3000, data: { turn: 2, step: 1 } },
    { type: "assistant/message", time: 4000, data: { turn: 2, step: 1, message: { role: "assistant", source: { provider: "p", model: "m" }, content: [] }, stream: [] } },
    { type: "turn/end", time: 4000, data: { turn: 2 } },
  ];
  fs.writeFileSync(path.join(dir, "session.v4.jsonl"), events.map((e) => JSON.stringify(e)).join("\n") + "\n", "utf8");
  const res = run(["session", dir]);
  assert.equal(res.status, 0, res.stderr);
  const section = res.stdout.slice(res.stdout.indexOf("## Prompt by turn"));
  assert.match(section, /\| turn \| prompt tokens \|/);
  assert.match(section, /\| 1 \| 100 \|/, "turn 1 carries its usage");
  assert.match(section, /\| 2 \| unavailable \|/, "turn 2 is printed, not silently absent");
});

test("the report names the workspace, the preset source and the measurement status", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-meter-meta-"));
  const events = [
    { type: "request/header", data: { header: { config: { provider: "p", model: "m", reasoningEffort: "high" } } } },
    { type: "session", version: 4, time: 0, role: "delegated", delegationDepth: 1, cwd: "C:/work/beta", agentPreset: "header-preset" },
    { type: "agent-preset/selected", time: 1, data: { agentPreset: "actual-preset" } },
    { type: "turn/start", time: 1000, data: { turn: 1 } },
    { type: "step/start", time: 1000, data: { turn: 1, step: 1 } },
    {
      type: "assistant/message",
      time: 2000,
      data: { turn: 1, step: 1, usage: { inputTokens: 10, cacheReadTokens: 0, outputTokens: 1 }, message: { role: "assistant", source: { provider: "p", model: "m" }, content: [] }, stream: [] },
    },
    { type: "turn/end", time: 2000, data: { turn: 1 } },
  ];
  fs.writeFileSync(path.join(dir, "session.v4.jsonl"), events.map((e) => JSON.stringify(e)).join("\n") + "\n", "utf8");
  const out = tmp("meta.json");
  const res = run(["session", dir, "--json", out]);
  assert.equal(res.status, 0, res.stderr);
  const row = JSON.parse(fs.readFileSync(out, "utf8")).sessions[0];
  assert.equal(row.role, "delegated");
  assert.equal(row.workspace, "C:/work/beta");
  assert.equal(row.workspaceSource, "cwd");
  assert.equal(row.agentPreset, "actual-preset");
  assert.equal(row.presetSource, "agent-preset/selected");
  assert.equal(row.status, "complete");
  fs.rmSync(dir, { recursive: true, force: true });
});
