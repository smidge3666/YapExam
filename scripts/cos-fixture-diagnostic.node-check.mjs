import test from 'node:test';
import assert from 'node:assert/strict';
import { createCosFixtureDiagnostic as create } from './cos-fixture-diagnostic.mjs';

const request = { role: 'grader', syntheticText: 'Synthetic rubric and answer' };
test('explicit opt-in and strict bounded configuration', () => {
  assert.throws(() => create(), /disabled/);
  assert.throws(() => create({ enabled: 1 }), /disabled/);
  assert.throws(() => create({ enabled: true, timeoutMs: Infinity }), /deadline/);
});
test('review, explicit approval and one-shot response with fixture provenance', async () => {
  const bridge = create({ enabled: true });
  const result = bridge.request(request);
  const review = bridge.review();
  assert.equal(review.syntheticText, request.syntheticText);
  assert.ok(Object.isFrozen(review));
  assert.throws(() => bridge.reply(review.id, 'fixture'), /approval/);
  assert.throws(() => bridge.approve('wrong'), /unknown/);
  bridge.approve(review.id);
  assert.throws(() => bridge.approve(review.id), /approval/);
  assert.throws(() => bridge.reply(review.id, '界'.repeat(30_000)), /invalid/);
  bridge.reply(review.id, '{"score":1}');
  assert.deepEqual(await result, { text: '{"score":1}', source: 'offline-fixture', usage: null });
  assert.equal(bridge.review(), null);
  assert.throws(() => bridge.reply(review.id, 'again'), /unknown/);
});
test('single outstanding request and bounded UTF-8 input', async () => {
  const bridge = create({ enabled: true });
  assert.throws(() => bridge.request({ ...request, role: 'other' }), /invalid/);
  assert.throws(() => bridge.request({ ...request, syntheticText: '界'.repeat(30_000) }), /invalid/);
  const result = bridge.request(request);
  assert.throws(() => bridge.request(request), /pending/);
  const rejected = assert.rejects(result, /cancelled/);
  bridge.cancel(bridge.review().id);
  await rejected;
});
test('abort before and after review, stale IDs cannot affect later work', async () => {
  const bridge = create({ enabled: true });
  const control = new AbortController();
  const result = bridge.request({ ...request, signal: control.signal });
  const id = bridge.review().id;
  bridge.approve(id);
  const rejected = assert.rejects(result, /cancelled/);
  control.abort();
  await rejected;
  await assert.rejects(bridge.request({ ...request, signal: control.signal }), /cancelled/);
  const second = bridge.request(request);
  const next = bridge.review().id;
  assert.notEqual(next, id);
  assert.throws(() => bridge.reply(id, 'late'), /unknown/);
  bridge.approve(next);
  bridge.reply(next, 'fixture');
  assert.equal((await second).text, 'fixture');
});
test('deadline clears even an approved request', async () => {
  const bridge = create({ enabled: true, timeoutMs: 10 });
  const result = bridge.request(request);
  const id = bridge.review().id;
  bridge.approve(id);
  await assert.rejects(result, /deadline/);
  assert.equal(bridge.review(), null);
  assert.throws(() => bridge.reply(id, 'late'), /unknown/);
});
