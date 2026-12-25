import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FAULTS } from '../lib/faults.ts';
import { rightSpan } from '../lib/judge.ts';
import type { SpanRow } from '../lib/sentry-read.ts';
import { oddities, redSpans, shapeOf } from '../lib/signals.ts';
import { connections } from '../lib/timetable.ts';
import { grade, rightAnswer, TRAVELLERS, TRIPS, World } from '../lib/world.ts';

const span = (o: Partial<SpanRow>): SpanRow => ({ id: 'a', parent: null, op: 'gen_ai.chat', name: 'chat m', status: 'ok', ms: 1, start: 0, attributes: {}, ...o });
const chat = (id: string, tokens: number, more = {}) => span({ id, attributes: { 'gen_ai.usage.input_tokens': tokens, 'gen_ai.request.model': 'm', 'gen_ai.response.model': 'm', ...more } });

test('24 faults, unique ids, every one credits a source post', () => {
  assert.equal(FAULTS.length, 24);
  assert.equal(new Set(FAULTS.map((f) => f.id)).size, 24);
  for (const f of FAULTS) assert.ok(f.sources.length > 0 && f.truth.length > 20, f.id);
});

test('every trip has one best train and a later one that breaks the transfer limit', async () => {
  for (const trip of TRIPS) {
    const best = await rightAnswer(trip);
    const limit = TRAVELLERS.find((t) => t.name === trip.traveller)!.max_transfers;
    const rows = await connections({ from: trip.from, to: trip.to, date: trip.date, time: trip.arriveBy, isArrivalTime: true, limit: 6 });
    assert.ok(best.transfers <= limit);
    assert.ok(rows.some((r) => r.departure > best.departure && r.transfers > limit), trip.id);
  }
});

test('an empty desk is graded wrong', async () => {
  const out = await grade(TRIPS[0], new World(), 'All done!');
  assert.equal(out.right, false);
  assert.ok(out.problems.length >= 3);
});

test('red means a failing status and nothing else', () => {
  assert.equal(redSpans([span({}), span({ id: 'b', status: 'already_exists' })]).length, 1);
});

test('odd compares counts, models and finish reasons with healthy runs', () => {
  const healthy = [shapeOf([chat('a', 1000), chat('b', 1000)])];
  assert.deepEqual(oddities([chat('a', 1000), chat('b', 1010)], healthy), []);
  assert.equal(oddities([chat('a', 1000), chat('b', 9000)], healthy).length, 1);
  assert.match(oddities([chat('a', 1000), chat('b', 1000, { 'gen_ai.response.model': 'other' })], healthy)[0], /asked for m, got other/);
  assert.match(oddities([chat('a', 1000), chat('b', 1000, { 'gen_ai.response.finish_reasons': '["length"]' })], healthy)[0], /token limit/);
});

test('an accusation may land on the guilty tool or on a request inside it', () => {
  const fault = FAULTS.find((f) => f.guilty === 'hold_seat')!;
  const spans = [span({ id: 't', op: 'gen_ai.execute_tool', name: 'execute_tool hold_seat' }), span({ id: 'h', parent: 't', op: 'http.client', name: 'POST desk.internal/holds' }), chat('c', 1)];
  assert.ok(rightSpan(fault, 't', spans) && rightSpan(fault, 'h', spans));
  assert.ok(!rightSpan(fault, 'c', spans) && !rightSpan(fault, 'zzz', spans));
});
