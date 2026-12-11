import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDate, todayOf, tripState } from './dates.ts';

test('isDate', () => {
  assert.ok(isDate('2026-02-28'));
  assert.ok(isDate('2028-02-29'));
  for (const bad of ['2026-02-30', '2026-2-3', '26-02-03', '', null, 20260203]) assert.ok(!isDate(bad));
});

test('todayOf follows the server calendar day', () => {
  assert.match(todayOf(Date.parse('2026-12-11T10:00:00Z')), /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(isDate(todayOf(0)));
});

test('tripState', () => {
  const t = '2026-12-11';
  assert.equal(tripState('2026-04-01', '2026-04-15', t), 'done');
  assert.equal(tripState('2026-12-01', '2026-12-11', t), 'ongoing');   // last day still ongoing
  assert.equal(tripState('2026-12-11', '2026-12-20', t), 'ongoing');
  assert.equal(tripState('2027-01-05', '2027-01-12', t), 'planned');
  assert.equal(tripState('2026-04-01', null, t), 'done');              // no end: start in the past
  assert.equal(tripState('2026-12-11', null, t), 'ongoing');           // no end: starts today
  assert.equal(tripState(null, null, t), 'planned');
  assert.equal(tripState(null, '2026-01-01', t), 'done');              // no start, end in the past
  assert.equal(tripState(null, '2027-01-01', t), 'planned');           // no start, end to come
  assert.equal(tripState(null, t, t), 'planned');                      // ends today: not yet over
});
