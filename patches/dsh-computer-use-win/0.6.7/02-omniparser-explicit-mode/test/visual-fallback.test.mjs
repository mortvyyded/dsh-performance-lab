// Tests for the OmniParser explicit-mode patch. They run against the patched
// module plus a substitute visual worker, so no model is ever loaded and no
// window is captured: the worker only counts its calls and returns canned rows,
// exactly the shape visual-controls.mjs produces ({status:'ready', controls}).
import test from 'node:test';
import assert from 'node:assert/strict';
import { visionFallbackAllowed, visualFallbackMode } from '../patch/visual-fallback.mjs';

const window = { hwnd: 264172, processId: 13060 };

// Substitute for VisualControls: records observe() calls, returns fixed rows.
function stubWorker(rows = [{ name: 'Очистить', controlType: 'Button' }]) {
  const calls = [];
  return {
    calls,
    async observe(result, target, request, region, ocr, explicit) {
      calls.push({ target, region, ocr, explicit });
      return { status: 'ready', device: 'stub', controls: rows };
    }
  };
}

// The post-processing block of server.mjs:observationText, reproduced against a
// stub worker so the test can assert what a call costs and what it returns.
async function simulate(result, args, state) {
  const allowed = visionFallbackAllowed(args, state);
  result.vision = result.vision ?? undefined;
  if (!allowed) {
    result.visionCalled = false;
    return result;
  }
  const worker = state.visualControls;
  const seen = await worker.observe(result, { nativeWindowHandle: Number(state.window.hwnd), processId: Number(state.window.processId) }, null, args.visualRegion, true, args.vision === true);
  result.vision = { status: seen.status, device: seen.device, controls: seen.controls };
  result.visionCalled = true;
  if (args.query) result.results = seen.controls.filter(row => row.name.toLowerCase().includes(String(args.query).toLowerCase()));
  return result;
}

const sparseResult = () => ({ ok: true, nodeCount: 0, results: [] });

test('mode parsing keeps unknown values on auto', () => {
  assert.equal(visualFallbackMode('explicit'), 'explicit');
  assert.equal(visualFallbackMode('auto'), 'auto');
  assert.equal(visualFallbackMode(undefined), 'auto');
  assert.equal(visualFallbackMode('EXPLICIT'), 'auto');
});

test('auto mode: sparse UI Automation still falls back by itself (stock behaviour)', () => {
  assert.equal(visionFallbackAllowed({ query: 'x' }, { visualControls: {}, automaticVision: true, mode: 'auto', action: 'find', missing: true, window }), true);
});

test('explicit mode: no vision flag means no parser, so no cold model load', async () => {
  const worker = stubWorker();
  const args = { query: 'Очистить' };
  const state = { visualControls: worker, automaticVision: true, mode: 'explicit', action: 'find', missing: true, window };
  assert.equal(visionFallbackAllowed(args, state), false);
  const result = await simulate(sparseResult(), args, state);
  assert.equal(worker.calls.length, 0);
  assert.equal(result.visionCalled, false);
  assert.deepEqual(result.results, []);
});

test('explicit mode: vision:true runs the parser once and filters find results', async () => {
  const worker = stubWorker([{ name: 'Очистить', controlType: 'Button' }, { name: 'Равно', controlType: 'Button' }]);
  const args = { query: 'очист', vision: true };
  const state = { visualControls: worker, automaticVision: true, mode: 'explicit', action: 'find', missing: true, window };
  const result = await simulate(sparseResult(), args, state);
  assert.equal(worker.calls.length, 1);
  assert.equal(worker.calls[0].explicit, true);
  assert.deepEqual(result.results.map(row => row.name), ['Очистить']);
  assert.equal(result.vision.status, 'ready');
});

test('vision:false blocks the parser in both modes', () => {
  for (const mode of ['auto', 'explicit']) {
    assert.equal(visionFallbackAllowed({ vision: false, query: 'x' }, { visualControls: {}, automaticVision: true, mode, action: 'find', missing: true, window }), false);
  }
});

test('Local visual controls Off (no parser) blocks everything, even vision:true', () => {
  assert.equal(visionFallbackAllowed({ vision: true, query: 'x' }, { visualControls: null, automaticVision: false, mode: 'explicit', action: 'find', missing: true, window }), false);
});

test('guards that exist in 0.6.7 keep their meaning', () => {
  const base = { visualControls: {}, automaticVision: true, mode: 'auto', action: 'find', missing: true, window };
  assert.equal(visionFallbackAllowed({ vision: true, controlType: 'Button' }, base), false, 'controlType needs a UIA type');
  assert.equal(visionFallbackAllowed({ vision: true, scope: 'desktop' }, base), false, 'desktop scope has no window');
  assert.equal(visionFallbackAllowed({ vision: true }, { ...base, window: {} }), false, 'no hwnd');
  assert.equal(visionFallbackAllowed({ vision: true }, { ...base, targetResponsive: false }), false, 'unresponsive target');
  assert.equal(visionFallbackAllowed({ vision: true }, { ...base, cancelled: true }), false, 'cancelled request');
});

test('visualRegion stays an implicit signal in auto and is not one in explicit', () => {
  assert.equal(visionFallbackAllowed({ visualRegion: [0, 0, 1, 1] }, { visualControls: {}, automaticVision: false, mode: 'auto', action: 'snapshot', missing: false, window }), true);
  assert.equal(visionFallbackAllowed({ visualRegion: [0, 0, 1, 1] }, { visualControls: {}, automaticVision: false, mode: 'explicit', action: 'snapshot', missing: false, window }), false);
});

test('find never triggers on visualRegion alone (unchanged from 0.6.7)', () => {
  assert.equal(visionFallbackAllowed({ visualRegion: [0, 0, 1, 1] }, { visualControls: {}, automaticVision: false, mode: 'auto', action: 'find', missing: false, window }), false);
});
