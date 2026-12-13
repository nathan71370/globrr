import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rig, T0 } from './apptest.ts';
import { calendarFileName, tripCalendar } from './calendar.ts';

async function japan(r: ReturnType<typeof rig>) {
  const id = (await r.post('/api/trips', { title: 'Japan, spring; 2027', startDate: '2027-04-01', endDate: '2027-04-10', notePublic: 'Temples\nand trains' })).body.trip.id as number;
  await r.post(`/api/trips/${id}/steps`, { name: 'Tokyo', lat: 35.68, lng: 139.76, arriveDate: '2027-04-01', leaveDate: '2027-04-05' });
  const steps = (await r.post(`/api/trips/${id}/steps`, { name: 'Kyoto', lat: 35.01, lng: 135.77 })).body.trip.steps;
  await r.post(`/api/trips/${id}/bookings`, { title: 'Ryokan', type: 'lodging', stepId: steps[1].id, startDate: '2027-04-05', endDate: '2027-04-08', url: 'https://example.com/r?a=1', note: 'Late check-in' });
  await r.post(`/api/trips/${id}/bookings`, { title: 'Undated' });
  return id;
}

test('the calendar file: the trip, dated steps and dated bookings as all-day events', async () => {
  const r = rig();
  const id = await japan(r);
  const res = await r.get(`/api/trips/${id}/calendar.ics`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type')!, /^text\/calendar/);
  assert.equal(res.headers.get('content-disposition'), 'attachment; filename="Japan-spring-2027.ics"');
  assert.equal(res.headers.get('cache-control'), 'private, no-store');
  const ics = res.body as string;
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n'));
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
  assert.equal(ics.match(/BEGIN:VEVENT/g)!.length, 3);   // the trip, Tokyo, the ryokan: Kyoto and the other booking have no date
  assert.ok(ics.includes('SUMMARY:Japan\\, spring\\; 2027\r\n'));
  assert.ok(ics.includes('DESCRIPTION:Temples\\nand trains\r\n'));
  assert.ok(ics.includes(`UID:trip-${id}@globrr\r\nDTSTAMP:20261203T100000Z\r\nDTSTART;VALUE=DATE:20270401\r\nDTEND;VALUE=DATE:20270411\r\n`));   // the end is the day after
  assert.ok(ics.includes('SUMMARY:Tokyo\r\n'));
  assert.ok(ics.includes('DTSTART;VALUE=DATE:20270405\r\nDTEND;VALUE=DATE:20270409\r\nSUMMARY:Ryokan\r\n'));
  assert.ok(ics.includes('URL:https://example.com/r?a=1\r\n'));
  assert.ok(!ics.includes('Undated'));
  for (const line of ics.split('\r\n')) assert.ok(new TextEncoder().encode(line).length <= 75, line);
});

test('the calendar file is the owner\'s alone', async () => {
  const r = rig();
  const id = await japan(r);
  r.as(2);
  assert.equal((await r.get(`/api/trips/${id}/calendar.ics`)).status, 404);
  assert.equal((await r.get('/api/trips/999/calendar.ics')).status, 404);
});

test('long lines fold without cutting a character; a month end rolls over; names without letters fall back', () => {
  const trip = { id: 1, userId: 1, title: 'é'.repeat(100), startDate: '2027-01-31', endDate: null, state: 'planned' as const, notePublic: '', albumUrl: null, steps: [] };
  const ics = tripCalendar(trip, [], T0);
  assert.ok(ics.includes('DTSTART;VALUE=DATE:20270131\r\nDTEND;VALUE=DATE:20270201\r\n'));
  const unfolded = ics.replace(/\r\n /g, '');
  assert.ok(unfolded.includes(`SUMMARY:${'é'.repeat(100)}\r\n`));
  for (const line of ics.split('\r\n')) assert.ok(new TextEncoder().encode(line).length <= 75);
  assert.equal(calendarFileName('日本 !!'), 'globrr.ics');
  assert.equal(tripCalendar({ ...trip, startDate: null }, [], T0).includes('VEVENT'), false);
});
