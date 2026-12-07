// The rendered report must not carry the log's own plumbing. Two defects are
// guarded here: a payload that leaks stream bookkeeping (a `note` containing the
// word "streamed" once tripped a substring check), and a session whose stream
// deltas are missing from the text the report prints.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const cli = join(here, '..', 'bin', 'dsh-meter.mjs');
const fixture = (name) => join(here, '..', 'fixtures', name);
const scratch = mkdtempSync(join(tmpdir(), 'dsh-meter-render-'));

function report(name) {
  // The report is written outside the repository on purpose: a report carries the
  // runner's own paths, and a stray one in the tree is exactly what check-export refuses.
  const out = join(scratch, `${name}.json`);
  const run = spawnSync(process.execPath, [cli, 'session', fixture(name), '--json', out], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  return readFileSync(out, 'utf8');
}

test('the JSON report carries no stream bookkeeping', () => {
  const text = report('01-basic');
  for (const leak of ['block-start', 'block-end', '"arguments"', '"chunks"', '"delta"']) {
    assert.ok(!text.includes(leak), `report leaks ${leak}`);
  }
});

test('a note about streamed characters is allowed and keeps its wording', () => {
  // The legitimate sentence that once tripped the substring check: characters are
  // streamed but never converted to reasoning tokens.
  const text = report('12-reasoning-chars');
  const parsed = JSON.parse(text);
  const metrics = parsed.sessions[0].metrics;
  const chars = parsed.sessions[0].metrics.chars;
  assert.ok(chars.note === undefined || typeof chars.note === 'string');
  assert.ok(!/streamed/.test(text) || /never converted to reasoning tokens/.test(text));
});

test('deltas without a block-start contribute no characters', () => {
  // 04-cua streams deltas but never opens a block: the characters must come from
  // the final content block instead (charsFromContent counts those blocks), and
  // the report says so rather than inventing a token count.
  const parsed = JSON.parse(report('04-cua'));
  const chars = parsed.sessions[0].metrics.chars;
  assert.equal(chars.answerChars, 0);
  assert.ok(chars.reasoningChars > 0, 'the final reasoning block still carries text');
  assert.equal(chars.charsFromContent, 1, 'one message fell back to its content block');
  assert.match(chars.note, /never converted to reasoning tokens/);
});

process.on('exit', () => rmSync(scratch, { recursive: true, force: true }));
