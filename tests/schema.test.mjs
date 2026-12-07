/**
 * The published JSON schema has to describe what the tool actually writes.
 *
 * A tiny validator rather than a schema library: the project has no runtime
 * dependencies and adding one for a test would be a strange place to start.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const schema = JSON.parse(fs.readFileSync(path.join(ROOT, "schema", "report.schema.json"), "utf8"));

function validate(value, node, at = "$") {
  const errors = [];
  if (node.$ref) {
    const name = node.$ref.replace("#/$defs/", "");
    assert.ok(schema.$defs[name], `unknown $ref ${node.$ref}`);
    return validate(value, schema.$defs[name], at);
  }
  if (node.const !== undefined && value !== node.const) errors.push(`${at}: expected const ${node.const}, got ${value}`);
  if (node.enum && !node.enum.includes(value)) errors.push(`${at}: ${value} is not one of ${node.enum.join(", ")}`);
  if (node.type) {
    const types = Array.isArray(node.type) ? node.type : [node.type];
    const actual = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
    const ok = types.some((type) => type === actual || (type === "object" && actual === "object"));
    if (!ok) errors.push(`${at}: expected ${types.join("|")}, got ${actual}`);
  }
  if (value !== null && Array.isArray(value) && node.items) {
    value.forEach((item, index) => errors.push(...validate(item, node.items, `${at}[${index}]`)));
  }
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    for (const key of node.required ?? []) {
      if (!(key in value)) errors.push(`${at}: missing required "${key}"`);
    }
    if (node.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!(node.properties ?? {})[key]) errors.push(`${at}: unexpected property "${key}"`);
      }
    }
    for (const [key, child] of Object.entries(node.properties ?? {})) {
      if (key in value) {
        if (child.$ref) {
          const name = child.$ref.replace("#/$defs/", "");
          errors.push(...validate(value[key], schema.$defs[name], `${at}.${key}`));
        } else {
          errors.push(...validate(value[key], child, `${at}.${key}`));
        }
      }
    }
  }
  return errors;
}

function reportFor(command, spec, extra = []) {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "dsh-schema-")), "report.json");
  const res = spawnSync(
    process.execPath,
    [path.join(ROOT, "bin", "dsh-meter.mjs"), command, spec, ...extra, "--json", out],
    { cwd: ROOT, encoding: "utf8" },
  );
  assert.equal(res.status, 0, res.stderr);
  return JSON.parse(fs.readFileSync(out, "utf8"));
}

test("a session report satisfies schema/report.schema.json", () => {
  const report = reportFor("session", path.join(ROOT, "fixtures", "01-basic"));
  assert.deepEqual(validate(report, schema), []);
});

test("a group report satisfies the schema and keeps the envelope", () => {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "dsh-schema-")), "group.json");
  const res = spawnSync(
    process.execPath,
    [
      path.join(ROOT, "bin", "dsh-meter.mjs"),
      "group",
      path.join(ROOT, "fixtures", "01-basic"),
      path.join(ROOT, "fixtures", "05-studio-gaps"),
      "--json",
      out,
    ],
    { cwd: ROOT, encoding: "utf8" },
  );
  assert.equal(res.status, 0, res.stderr);
  const report = JSON.parse(fs.readFileSync(out, "utf8"));
  assert.deepEqual(validate(report, schema), []);
  assert.equal(report.command, "group");
  assert.equal(report.sessions.length, 2);
  assert.ok(report.aggregate);
});

test("the schema rejects a payload with a missing required field", () => {
  const report = reportFor("session", path.join(ROOT, "fixtures", "03-ptc"));
  const broken = structuredClone(report);
  delete broken.sessions[0].role;
  assert.ok(validate(broken, schema).some((error) => error.includes('missing required "role"')));
});

test("the schema never declares a field for message text, arguments or deltas", () => {
  const session = schema.$defs.session;
  for (const forbidden of ["content", "stream", "arguments", "text"]) {
    assert.equal(forbidden in (session.properties ?? {}), false, `session schema declares "${forbidden}"`);
  }
  const serialised = JSON.stringify(schema.properties);
  assert.equal(serialised.includes('"content"'), false);
});

test("schemaVersion is pinned to 1 and a change would be a breaking one", () => {
  assert.equal(schema.properties.schemaVersion.const, 1);
});
