import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// Run from anywhere: `node scripts/privacy-history.mjs [repo-root]`.
const root = process.argv[2] ?? process.cwd();
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });

const RULES = [
  ['windows-user-path', /[A-Za-z]:\\Users\\/i],
  ['windows-user-path-posix', /\/Users\/[a-z]/i],
  ['unix-home', /\/home\/[a-z0-9_-]+\//i],
  ['private-project', /\bGunsmith\b/],
  ['game-internals', /\b(?:my-test\.rbxl|GrayboxZones|FactionTree|WeaponStats|DevSandbox|Remotes\.Dev)\b/],
  ['session-uuid', /\bsession-[0-9a-f]{8}-[0-9a-f]{4}/i],
  ['hex-id-8', /\b[0-9a-f]{8}\b(?=[^\n]{0,40}(?:session|SID))/i],
  ['api-key', /\bsk-[A-Za-z0-9]{16,}/],
  ['bearer', /Bearer\s+[A-Za-z0-9._-]{20,}/],
  ['private-key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['email', /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/],
  // The copyright holder's public handle is part of the licence, not a secret.
];

// Addresses in reserved domains cannot reach a real person: CI placeholders and
// the GitHub noreply form are not a leak.
const PLACEHOLDER_EMAIL = /@(?:[A-Za-z0-9.-]+\.(?:invalid|example)|users\.noreply\.github\.com)$/i;

function scan(label, text) {
  const hits = [];
  for (const [name, re] of RULES) {
    const m = text.match(re);
    if (!m) continue;
    if (name === 'email' && PLACEHOLDER_EMAIL.test(m[0])) continue;
    hits.push(`${label}: ${name} -> ${JSON.stringify(m[0]).slice(0, 60)}`);
  }
  return hits;
}

let problems = [];

// 1. every commit, every touched file, with the file path kept so the allowlist works
const log = git('log', '-p', '--all', '--format=commit %H %s');
const commits = log.split(/^commit /m).filter(Boolean);
for (const chunk of commits) {
  const head = chunk.split('\n', 1)[0].slice(0, 70);
  for (const part of chunk.split(/^diff --git /m).slice(1)) {
    const pathMatch = part.match(/^\+\+\+ b\/(.+)$/m);
    const path = pathMatch ? pathMatch[1].trim() : '(unknown)';
    problems.push(...scan(`history ${head} ${path}`, part));
  }
}
const byCommit = commits;

// 2. everything tracked, plus untracked files check-export also sees
const files = git('ls-files').split('\n').filter(Boolean);
for (const file of files) {
  if (/\.(png|jpg|tgz|zst|zstd)$/.test(file)) continue;
  problems.push(...scan(`tracked ${file}`, readFileSync(`${root}/${file}`, 'utf8')));
}

// 3. what the npm package would contain
const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const pack = JSON.parse(execFileSync(npmBin, ['pack', '--dry-run', '--json'], { cwd: root, encoding: 'utf8', shell: process.platform === 'win32' }));
const packed = pack[0].files.map((f) => f.path);
for (const file of packed) {
  problems.push(...scan(`npm ${file}`, readFileSync(`${root}/${file}`, 'utf8')));
}

// Files that exist to name the forbidden patterns, plus the licence files that carry
// the copyright holder's public handle on purpose.
const allowed = (line) =>
  /docs\/privacy\.md|scripts\/check-export\.mjs|scripts\/privacy-history\.mjs|tests\/fixtures\.test\.mjs|(?:^|\s|\/)LICENSE(?:\s|$)|\/LICENSE-DOCS|LICENSE-DOCS$/.test(
    line,
  );
problems = problems.filter((line) => !allowed(line));

console.log(`commits scanned: ${byCommit.length}`);
console.log(`tracked files: ${files.length}, npm files: ${packed.length}`);
if (problems.length === 0) {
  console.log('privacy-history: clean');
} else {
  for (const line of problems) console.log('FINDING ' + line);
  process.exitCode = 1;
}
