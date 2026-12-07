// budget.mjs reads the three numbers nothing else in the meter reads: the prompt
// a turn started from, whether a fold actually happened, and the cached share of
// the prompt. The thresholds and the verdict of the internal script are gone, so
// the tests hold the marker classification, the de-duplication and the prompt
// accounting, not the verdict.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { summarize } from '../src/lib/budget.mjs';

let clock = Date.UTC(2026, 0, 1);
const at = (ms) => (clock += ms);
const ev = (type, ms, data = {}) => ({ type, time: at(ms), data });

const usage = (uncached, cached, output = 10) => ({
  type: 'assistant/message',
  data: { usage: { inputTokens: uncached, cacheReadTokens: cached, outputTokens: output } },
});

// The shape the billion-context client writes into a tool result.
const foldOk = (stamp, blocks, range) => ({
  type: 'tool/result',
  data: {
    content: [
      {
        type: 'text',
        text: '[Compressed ' + range + ' -> ' + blocks + ' block(s), ~1 tokens saved.] folded at ' + stamp,
      },
    ],
  },
});

test('counts turns and calls, and one native compaction per summary', () => {
  const events = [
    ev('turn/start', 0),
    ev('tool/call', 10, { callId: 'a', name: 'read' }),
    ev('compaction/summary', 20, { usage: { inputTokens: 5, outputTokens: 1 } }),
    ev('turn/start', 30),
    ev('compaction/start', 40),
  ];
  const r = summarize(events);
  assert.equal(r.turns, 2);
  assert.equal(r.calls, 1, 'compaction/start is a compaction, not a call');
  assert.equal(r.nativeCompactions, 1);
});

test('classifies a fold, a no-op, a refusal and a failure separately', () => {
  const r = summarize([
    foldOk('2026-01-01 10:00:00', 2, 'm1-m2'),
    { type: 'tool/result', data: { content: '[Compression no-op ...] nothing to fold' } },
    { type: 'tool/result', data: { content: '[Compression refused by policy]' } },
    { type: 'tool/result', data: { content: '[Compression FAILED ...] boom' } },
  ]);
  assert.equal(r.acpCompressions, 1);
  assert.equal(r.acpCompressionNoops, 1);
  assert.equal(r.acpCompressionRefused, 1);
  assert.equal(r.acpCompressionFailed, 1);
  assert.equal(r.promptUsageSource, 'post-acp', 'a fold makes later prompt sizes post-compression numbers');
});

test('the same fold reported twice is counted once', () => {
  const once = foldOk('2026-01-01 10:00:00', 3, 'm001-m003');
  const again = foldOk('2026-01-01 10:00:00', 3, 'm001-m003');
  assert.equal(summarize([once, again]).acpCompressions, 1);
  const other = foldOk('2026-01-01 10:05:00', 3, 'm004-m006');
  assert.equal(summarize([once, other]).acpCompressions, 2, 'a different fold is counted');
});

test('prompt sizes are per request, and the turn row keeps the largest', () => {
  const r = summarize([
    ev('turn/start', 0),
    usage(1000, 4000),
    usage(2000, 5000),
    ev('turn/start', 10),
    usage(500, 1500),
  ]);
  assert.equal(r.promptFirst, 5000);
  assert.equal(r.promptLast, 2000, 'the last request, not the last turn');
  assert.equal(r.promptPeak, 7000);
  assert.deepEqual(r.promptByTurn, [
    { turn: 1, promptTokens: 7000 },
    { turn: 2, promptTokens: 2000 },
  ]);
  assert.equal(r.cachedTokens, 10500);
  assert.equal(r.uncachedTokens, 3500);
  assert.equal(r.usageRequests, 3);
});

test('a session without usage says so instead of reporting zero', () => {
  const r = summarize([ev('turn/start', 0), ev('tool/call', 5, { callId: 'x', name: 'read' })]);
  assert.equal(r.promptFirst, null);
  assert.equal(r.promptPeak, null);
  assert.ok(r.warnings.some((w) => /no assistant usage/.test(w)));
});

test('there is no verdict: the thresholds belong to whoever runs the session', () => {
  const r = summarize([ev('turn/start', 0), usage(500000, 0)]);
  assert.equal(r.verdict, null);
  assert.equal('repeats' in r, false);
});
