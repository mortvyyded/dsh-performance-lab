// Static checks for the local keyboard patch of dsh-computer-use-win 0.6.7.
//   WCU_INSTALL=<patched package dir> node --test tests/keyboard.test.mjs
//
// These two assertions read the patched sources; they open no window and need no desktop
// session. The live round-trip (type into a real control, read the field back) is a manual
// acceptance step described in README.md — it is deliberately not shipped as an automated
// test, because it would have to borrow a real window and can destroy its contents.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const PLUGIN = process.env.WCU_INSTALL
  ?? `${process.env.USERPROFILE ?? ''}\\.dsh\\profiles\\desktop\\node_modules\\dsh-computer-use-win`;
const SCRIPT = `${PLUGIN}\\scripts\\windows-uia.ps1`;
const SERVER = `${PLUGIN}\\mcp\\server.mjs`;

test('chord builder maps letters and digits to fixed virtual-key codes', () => {
  const text = readFileSync(SCRIPT, 'utf8');
  assert.match(text, /if\(letter>='a'&&letter<='z'\)main=0x41\+\(letter-'a'\);/);
  assert.match(text, /else if\(letter>='0'&&letter<='9'\)main=0x30\+\(letter-'0'\);/);
  // VkKeyScanW stays for the characters that do depend on the layout.
  assert.match(text, /else\{int mapped=VkKeyScanW\(letter\);/);
});

test('type_text verification is not a bare "sent" when the field disagrees', () => {
  const text = readFileSync(SERVER, 'utf8');
  assert.match(text, /result\.verification = "mismatch"/);
  assert.match(text, /if \(echo\.includes\(args\.text\)\)/);
});
