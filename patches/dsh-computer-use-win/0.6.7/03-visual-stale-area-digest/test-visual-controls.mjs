// Deterministic checks for the local WCU_VISUAL_STALE patch (no desktop, no models).
// Run: node test-visual-controls.mjs
import { createHash } from 'node:crypto';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';

const MODULE = process.env.WCU_VISUAL_CONTROLS
  ?? `${process.env.WCU_INSTALL ?? `${process.env.USERPROFILE ?? ''}\\.dsh\\profiles\\desktop\\node_modules\\dsh-computer-use-win`}/mcp/visual-controls.mjs`;

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, body) {
  const len = Buffer.alloc(4); len.writeUInt32BE(body.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), body]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
// 8-bit RGB PNG, filter 0 on every row.
function encodePng(width, height, pixel) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixel(x, y);
      const o = row + 1 + x * 3;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const BOUNDS = { x: 1920, y: 102, width: 1920, height: 1080 };
const IMG_W = 1280, IMG_H = 720;              // capture is scaled to maxWidth 1280
const K = IMG_W / BOUNDS.width;               // 0.6667
const REGION = [0, 0, 1, 0.25];
const HOME = { x: 1990, y: 150, width: 80, height: 26 };
const AVATAR = { x: 2090, y: 150, width: 80, height: 26 };

function picture({ noiseBand = 0, homeColor = [200, 60, 60], avatarColor = [60, 120, 200], extraButton = null, homeColor2 = null } = {}) {
  return encodePng(IMG_W, IMG_H, (x, y) => {
    if (noiseBand && y > IMG_H * 0.4) return [noiseBand % 255, 40, 130];
    const inside = (b, colour) => {
      const l = (b.x - BOUNDS.x) * K, t = (b.y - BOUNDS.y) * K, r = l + b.width * K, bo = t + b.height * K;
      if (x >= l && x < r && y >= t && y < bo) return colour;
      return null;
    };
    const home = inside(HOME, homeColor);
    if (home) return home;
    const avatar = inside(AVATAR, avatarColor);
    if (avatar) return avatar;
    if (extraButton) { const e = inside(extraButton.box, extraButton.colour); if (e) return e; }
    return [30, 30, 35];
  });
}

const module = await import(pathToFileURL(MODULE).href);
const { VisualControls } = module;

function frameFor(png, { occluded = false, bounds = BOUNDS, hwnd = 853974, pid = 4280 } = {}) {
  return {
    screenshot: { method: 'printwindow', bounds: { ...bounds }, base64: png.toString('base64'), occludedPossible: occluded },
    windowObservation: { hwnd, processId: pid, token: 'a'.repeat(32) },
    targetResponsive: true,
  };
}

function controlFor(box, name, id) {
  const area = { x: BOUNDS.x, y: BOUNDS.y, width: BOUNDS.width, height: BOUNDS.height * (REGION[3] - REGION[1]) };
  return {
    id, name, source: 'vision', controlType: 'Custom', labelSource: 'caption',
    boundingBox: { ...box },
    bbox: [(box.x - area.x) / area.width, (box.y - area.y) / area.height,
      (box.x + box.width - area.x) / area.width, (box.y + box.height - area.y) / area.height],
  };
}

async function scenario(name, { first, second, expect, parser = [] , moveBy = 0, hwnd2 = 853974, pid2 = 4280, occluded2 = false }) {
  const calls = [];
  const frames = [first, second];
  let index = 0;
  const controls = [controlFor(HOME, 'Home', 'id-home'), controlFor(AVATAR, 'Avatar', 'id-avatar')];
  const fakeParser = {
    async parse() { calls.push('parse'); return { controls: (parser.length && calls.length > 1) ? parser : controls, device: 'fake' }; },
  };
  const vc = new VisualControls(fakeParser, async () => {
    const png = frames[Math.min(index++, frames.length - 1)];
    const bounds = moveBy ? { ...BOUNDS, x: BOUNDS.x + moveBy } : BOUNDS;
    return frameFor(png, { bounds, hwnd: hwnd2, pid: pid2, occluded: occluded2 && index > 1 });
  }, { localPath: p => p });

  const observed = await vc.observe({ tree: null }, { nativeWindowHandle: hwnd2, processId: pid2 }, undefined, REGION, false, true);
  if (observed.status !== 'ready') throw new Error(`${name}: observe failed ${JSON.stringify(observed)}`);
  const target = observed.controls.find(c => c.name === 'Home');
  const expiresBefore = [...vc.frames.values()][0].expires;
  let result, error;
  const started = process.hrtime.bigint();
  try { result = await vc.resolve('click', { elementId: target.id, nativeWindowHandle: hwnd2, processId: pid2 }, undefined); }
  catch (err) { error = err.message; }
  const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
  const ok = expect === 'click' ? !!result : !!error && /WCU_VISUAL_STALE/.test(error);
  const expiresAfter = [...vc.frames.values()][0].expires;
  return {
    name, expected: expect, passed: ok, stale: !!error, error,
    x: result?.args?.x, y: result?.args?.y, parses: calls.length, ms: Math.round(elapsedMs * 10) / 10,
    ttlUnchanged: expiresBefore === expiresAfter,
    guard: result?.args?._visualGuard ? { areaDigest: !!result.args._visualGuard.areaDigest, box: result.args._visualGuard.box } : null,
  };
}

const results = [];
const base = picture({ noiseBand: 90 });
const sameOutside = picture({ noiseBand: 200 });

results.push(await scenario('1 unchanged frame', { first: base, second: picture({ noiseBand: 90 }), expect: 'click' }));
results.push(await scenario('2 change outside visualRegion', { first: base, second: sameOutside, expect: 'click' }));
// Identity of the target is the observed area, byte for byte. Any repaint inside it -
// a hover highlight, a new label, another glyph - asks for a new snapshot and a new ID.
results.push(await scenario('3 repaint inside the region (hover)', {
  first: base, second: picture({ noiseBand: 90, homeColor: [215, 90, 90] }), expect: 'stale',
  parser: [controlFor(HOME, 'Home', 'id-home'), controlFor(AVATAR, 'Avatar', 'id-avatar')],
}));
results.push(await scenario('4 another label inside the region', {
  first: base, second: picture({ noiseBand: 90, homeColor: [10, 200, 20] }), expect: 'stale',
  parser: [controlFor(HOME, 'Duplicate', 'id-home'), controlFor(AVATAR, 'Avatar', 'id-avatar')],
}));
results.push(await scenario('5 another glyph inside the region', {
  first: base, second: picture({ noiseBand: 90, homeColor: [250, 250, 250] }), expect: 'stale',
  parser: [controlFor(HOME, 'Home', 'id-home'), controlFor(AVATAR, 'Avatar', 'id-avatar')],
}));
results.push(await scenario('6 window moved, content identical', { first: base, second: picture({ noiseBand: 90 }), expect: 'click', moveBy: 40 }));
results.push(await scenario('7 occluded window', { first: base, second: base, expect: 'stale', occluded2: true }));

// 9: the same window with a different process id, and an expired entry.
{
  const calls = [];
  const controls = [controlFor(HOME, 'Home', 'id-home')];
  const fakeParser = { async parse() { calls.push('parse'); return { controls, device: 'fake' }; } };
  const vc = new VisualControls(fakeParser, async () => frameFor(picture(), { hwnd: 1, pid: 2 }), { localPath: p => p });
  const observed = await vc.observe({ tree: null }, { nativeWindowHandle: 1, processId: 2 }, undefined, REGION, false, true);
  if (observed.status !== 'ready') { console.log('scenario 9 observe ->', JSON.stringify(observed)); }
  const target = observed.controls[0];
  let foreign = false, expired = false;
  try { await vc.resolve('click', { elementId: target.id, nativeWindowHandle: 1, processId: 999 }, undefined); }
  catch (err) { foreign = /WCU_VISUAL_STALE/.test(err.message); }
  for (const entry of vc.frames.values()) entry.expires = Date.now() - 1;
  try { await vc.resolve('click', { elementId: target.id }, undefined); }
  catch (err) { expired = /WCU_VISUAL_STALE/.test(err.message); }
  results.push({ name: '8 foreign pid is refused', expected: 'stale', passed: foreign });
  results.push({ name: '9 expired ID is refused', expected: 'stale', passed: expired });
}

let failed = 0;
for (const r of results) {
  if (!r.passed) failed++;
  console.log(JSON.stringify(r));
}
console.log(failed ? `FAILED ${failed}/${results.length}` : `ALL ${results.length} CHECKS PASSED`);
process.exitCode = failed ? 1 : 0;
