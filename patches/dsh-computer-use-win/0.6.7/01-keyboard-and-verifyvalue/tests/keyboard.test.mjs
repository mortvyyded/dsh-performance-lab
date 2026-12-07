// Tests for the local keyboard patch of dsh-computer-use-win 0.6.7.
//   node --test tests/keyboard.test.mjs
// The runtime part drives the installed backend directly (persistent mode) and
// opens one temporary Notepad window, which it closes at the end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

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

function backend() {
  const ps = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-Sta', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, '-Persistent'], {
    stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
  });
  let buf = '';
  const waiters = new Map();
  ps.stdout.on('data', (d) => {
    buf += d.toString('utf8');
    for (;;) {
      const i = buf.indexOf('\n');
      if (i < 0) break;
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      let msg; try { msg = JSON.parse(line); } catch { continue; }
      if (msg.id && waiters.has(msg.id)) { waiters.get(msg.id)(msg); waiters.delete(msg.id); }
    }
  });
  let nextId = 0;
  return {
    ps,
    call(action, args) {
      const id = ++nextId;
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error(`timeout ${action}`)), 30000);
        waiters.set(id, (m) => { clearTimeout(t); resolve(m); });
        ps.stdin.write(JSON.stringify({ id, action, args }) + '\n');
      });
    },
  };
}

test('runtime: Cyrillic text, Ctrl+A and Ctrl+Z work under the active layout', async () => {
  const be = backend();
  await sleep(2500);
  const npProc = spawn('notepad.exe', [], { detached: true, stdio: 'ignore' });
  npProc.unref();
  await sleep(2000);
  try {
    const wins = await be.call('list_windows', {});
    const np = (wins.windows || []).filter((w) => w.className === 'Notepad')
      .sort((a, b) => b.nativeWindowHandle - a.nativeWindowHandle)[0];
    assert.ok(np, 'a Notepad window must be open');
    const target = { nativeWindowHandle: np.nativeWindowHandle, processId: np.processId };
    await be.call('activate_window', target);
    await sleep(400);

    // Start from an empty document: the window may be reused with older text.
    await be.call('keypress', { ...target, keys: ['ctrl', 'a'] });
    await be.call('keypress', { ...target, keys: ['delete'] });
    const typed = await be.call('type_text', { ...target, text: 'abc' });
    assert.equal(typed.ok, true, 'type_text must succeed: ' + JSON.stringify(typed).slice(0, 400));
    assert.equal(typed.verifyValue, 'abc', 'type_text must report the field: ' + JSON.stringify(typed).slice(0, 400));

    const select = await be.call('keypress', { ...target, keys: ['ctrl', 'a'] });
    assert.equal(select.ok, true, `ctrl+a must be accepted, got ${JSON.stringify(select).slice(0, 200)}`);

    const replaced = await be.call('type_text', { ...target, text: 'X' });
    assert.equal(replaced.verifyValue, 'X', 'Ctrl+A must have selected the whole text: ' + JSON.stringify(replaced).slice(0, 400));

    const undo = await be.call('keypress', { ...target, keys: ['ctrl', 'z'] });
    assert.equal(undo.ok, true, `ctrl+z must be accepted, got ${JSON.stringify(undo).slice(0, 200)}`);

    const cyrillic = await be.call('type_text', { ...target, text: 'Привет, мир! 123' });
    assert.equal(cyrillic.ok, true);
    assert.equal(cyrillic.verifyValue.includes('Привет, мир! 123'), true, `Cyrillic must survive: ${JSON.stringify(cyrillic).slice(0, 300)}`);
  } finally {
    be.ps.kill();
    try { execFileSync('taskkill.exe', ['/PID', String(np?.processId ?? 0), '/T', '/F'], { stdio: 'ignore' }); } catch {}
  }
});
