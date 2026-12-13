import { describe, expect, test } from 'vitest';
import { countryOf, daysOfFile, hasTimes, MAX_FILE_STEPS, modeOf, parseFile, stepsFrom, tripsFrom } from './fileImport.ts';

const GPX = `<?xml version="1.0"?><gpx version="1.1" creator="t"><metadata><name>Tour du Mont &amp; Blanc</name></metadata>
<wpt lat="45.9237" lon="6.8694"><name>Chamonix</name><time>2025-07-01T08:00:00Z</time></wpt>
<wpt lat="45.7910" lon="6.9730"><name><![CDATA[Courmayeur <Italie>]]></name></wpt>
<wpt lat="999" lon="6"><name>Nowhere</name></wpt>
<trk><name>Jour 1</name><trkseg><trkpt lat="45.92" lon="6.86"><time>2025-07-01T08:00:00Z</time></trkpt><trkpt lat="45.80" lon="6.97"/></trkseg></trk></gpx>`;

describe('GPX', () => {
  test('named waypoints are the steps, in order; the track is left aside', () => {
    const p = parseFile(GPX, 'tmb.gpx')!;
    expect(p.format).toBe('gpx');
    expect(p.title).toBe('Tour du Mont & Blanc');
    expect(p.places.map((x) => x.name)).toEqual(['Chamonix', 'Courmayeur']);
    expect(stepsFrom(p)).toEqual([
      { name: 'Chamonix', lat: 45.9237, lng: 6.8694, arriveDate: '2025-07-01', leaveDate: '2025-07-01' },
      { name: 'Courmayeur', lat: 45.791, lng: 6.973, arriveDate: null, leaveDate: null },
    ]);
  });
  test('a route gives its points; a track alone gives where it starts, stops and ends', () => {
    const rte = parseFile('<gpx><rte><rtept lat="48.85" lon="2.35"><name>Paris</name></rtept><rtept lat="45.76" lon="4.83"><name>Lyon</name></rtept></rte></gpx>')!;
    expect(stepsFrom(rte).map((s) => s.name)).toEqual(['Paris', 'Lyon']);
    const at = (lat: number, lng: number, t: string) => `<trkpt lat="${lat}" lon="${lng}"><time>${t}</time></trkpt>`;
    const trk = parseFile(`<gpx><trk><name>Road trip</name><trkseg>${at(48.85, 2.35, '2025-05-01T08:00:00Z')}${at(47.9, 1.9, '2025-05-01T10:00:00Z')}${at(47.39, 0.69, '2025-05-01T12:00:00Z')}${at(47.391, 0.691, '2025-05-02T09:00:00Z')}${at(46.2, 0.3, '2025-05-02T11:00:00Z')}${at(44.84, -0.58, '2025-05-02T14:00:00Z')}</trkseg></trk></gpx>`, 'x.gpx')!;
    expect(trk.title).toBe('Road trip');
    const steps = stepsFrom(trk);
    // Paris (start), Tours (a night), Bordeaux (end): the places only driven through are not steps
    expect(steps.map((s) => [s.lat, s.arriveDate, s.leaveDate])).toEqual([[48.85, '2025-05-01', '2025-05-01'], [47.39, '2025-05-01', '2025-05-02'], [44.84, '2025-05-02', '2025-05-02']]);
    expect(steps[0].name).toBe('Road trip');
    const bare = parseFile('<gpx><trk><trkseg><trkpt lat="1" lon="1"/><trkpt lat="1.5" lon="1.5"/><trkpt lat="2" lon="2"/></trkseg></trk></gpx>')!;
    expect(stepsFrom(bare).map((s) => s.lat)).toEqual([1, 2]);
  });
});

describe('KML', () => {
  const KML = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Portugal</name>
<Placemark><name>Lisbonne</name><TimeSpan><begin>2024-04-02T10:00:00Z</begin><end>2024-04-05T09:00:00Z</end></TimeSpan><Point><coordinates>-9.1393,38.7223,0</coordinates></Point></Placemark>
<Folder><name>Nord</name><Placemark><name>Porto</name><Point><coordinates> -8.6291,41.1579 </coordinates></Point></Placemark></Folder>
<Placemark><name>Trace</name><LineString><coordinates>-9.1,38.7,0 -8.9,39.5,0 -8.6,41.1,0</coordinates></LineString></Placemark></Document></kml>`;
  test('placemarks with a point are the steps, with their dates', () => {
    const p = parseFile(KML, 'carte.kml')!;
    expect(p.title).toBe('Portugal');
    expect(stepsFrom(p)).toEqual([
      { name: 'Lisbonne', lat: 38.7223, lng: -9.1393, arriveDate: '2024-04-02', leaveDate: '2024-04-05' },
      { name: 'Porto', lat: 41.1579, lng: -8.6291, arriveDate: null, leaveDate: null },
    ]);
  });
  test('lines alone: their two ends', () => {
    const p = parseFile('<kml><Placemark><name>Vol</name><LineString><coordinates>2.35,48.85 10,50 139.69,35.68</coordinates></LineString></Placemark></kml>', 'vol.kml')!;
    expect(p.title).toBe('vol');
    expect(stepsFrom(p).map((s) => [s.name, s.lat])).toEqual([['Vol', 48.85], [null, 35.68]]);
  });
});

describe('Google Maps Timeline', () => {
  const seg = (lat: number, lng: number, a: string, b: string) => ({ startTime: a, endTime: b, visit: { topCandidate: { placeLocation: { latLng: `${lat}°, ${lng}°` } } } });
  const phone = { semanticSegments: [
    seg(48.85, 2.35, '2025-03-01T08:00:00Z', '2025-03-01T10:00:00Z'),
    { startTime: '2025-03-01T10:00:00Z', endTime: '2025-03-01T22:00:00Z', timelinePath: [{ point: '40°, 60°', time: '2025-03-01T15:00:00Z' }] },
    seg(35.68, 139.69, '2025-03-02T01:00:00Z', '2025-03-02T03:00:00Z'), seg(35.66, 139.70, '2025-03-02T04:00:00Z', '2025-03-04T23:00:00Z'), seg(35.7, 139.77, '2025-03-05T01:00:00Z', '2025-03-05T02:00:00Z'),
    seg(35.01, 135.77, '2025-03-06T03:00:00Z', '2025-03-08T23:00:00Z'),
    seg(48.86, 2.34, '2025-06-10T08:00:00Z', '2025-06-10T20:00:00Z'),
  ] };
  test('the phone export: visits gathered by town, the longest giving the place', () => {
    const p = parseFile(JSON.stringify(phone), 'Timeline.json')!;
    expect(p.format).toBe('google');
    expect(hasTimes(p)).toBe(true);
    expect(daysOfFile(p)).toEqual({ from: '2025-03-01', to: '2025-06-10' });
    const steps = stepsFrom(p, { from: '2025-03-01', to: '2025-03-31' });
    expect(steps.map((s) => [s.lat, s.lng, s.arriveDate, s.leaveDate])).toEqual([[48.85, 2.35, '2025-03-01', '2025-03-01'], [35.66, 139.7, '2025-03-02', '2025-03-05'], [35.01, 135.77, '2025-03-06', '2025-03-08']]);
    expect(stepsFrom(p)).toHaveLength(4);
    expect(stepsFrom(p, { from: '2025-06-01' })).toHaveLength(1);
  });
  test('the iOS list, Takeout months and raw records', () => {
    const ios = parseFile(JSON.stringify([{ startTime: '2025-03-01T08:00:00Z', endTime: '2025-03-01T10:00:00Z', visit: { topCandidate: { placeLocation: 'geo:48.85,2.35' } } }]))!;
    expect(stepsFrom(ios).map((s) => s.lat)).toEqual([48.85]);
    const takeout = parseFile(JSON.stringify({ timelineObjects: [{ activitySegment: {} }, { placeVisit: { location: { latitudeE7: 488500000, longitudeE7: 23500000, name: 'Hôtel du Nord' }, duration: { startTimestamp: '2022-05-01T08:00:00Z', endTimestamp: '2022-05-03T08:00:00Z' } } }] }))!;
    expect(stepsFrom(takeout)).toEqual([{ name: 'Hôtel du Nord', lat: 48.85, lng: 2.35, arriveDate: '2022-05-01', leaveDate: '2022-05-03' }]);
    const records = parseFile(JSON.stringify({ locations: [{ latitudeE7: 488500000, longitudeE7: 23500000, timestamp: '2022-05-01T08:00:00Z' }, { latitudeE7: 457600000, longitudeE7: 48300000, timestamp: '2022-05-01T14:00:00Z' }] }))!;
    expect(stepsFrom(records).map((s) => s.lat)).toEqual([48.85, 45.76]);
  });
});

test('what is not a file of positions is refused; a long file is gathered into at most fifty steps', () => {
  expect(parseFile('hello', 'notes.txt')).toBeNull();
  expect(parseFile('{"a":1}', 'x.json')).toBeNull();
  expect(parseFile('{broken', 'x.json')).toBeNull();
  expect(parseFile('<gpx></gpx>', 'empty.gpx')).toBeNull();
  const many = `<gpx>${Array.from({ length: 180 }, (_, i) => `<wpt lat="${(i * 0.3).toFixed(2)}" lon="10"><name>P${i}</name></wpt>`).join('')}</gpx>`;
  const steps = stepsFrom(parseFile(many)!);
  expect(steps.length).toBeLessThanOrEqual(MAX_FILE_STEPS);
  expect(steps.length).toBeGreaterThan(10);
  expect(steps[0].name).toBe('P0');
});

describe('every trip of a history', () => {
  const PARIS = { lat: 48.85, lng: 2.35 };
  const visit = (lat: number, lng: number, startTime: string, endTime: string) => ({ startTime, endTime, visit: { topCandidate: { placeLocation: { latLng: `${lat}°, ${lng}°` } } } });
  const history = parseFile(JSON.stringify({ semanticSegments: [
    visit(48.85, 2.35, '2025-03-01T08:00:00Z', '2025-04-10T06:00:00Z'),
    // Lisbon then Porto, back home
    visit(38.72, -9.14, '2025-04-10T12:00:00Z', '2025-04-13T08:00:00Z'),
    visit(38.73, -9.15, '2025-04-13T09:00:00Z', '2025-04-13T18:00:00Z'),
    visit(41.15, -8.63, '2025-04-14T10:00:00Z', '2025-04-16T15:00:00Z'),
    visit(48.86, 2.34, '2025-04-16T21:00:00Z', '2025-05-02T07:00:00Z'),
    // a stray position far away, an afternoon in Lyon, a weekend 60 km from home
    visit(40.0, 20.0, '2025-05-02T08:00:00Z', '2025-05-02T08:10:00Z'),
    visit(48.85, 2.35, '2025-05-02T09:00:00Z', '2025-05-10T07:00:00Z'),
    visit(45.76, 4.83, '2025-05-10T11:00:00Z', '2025-05-10T17:00:00Z'),
    visit(48.85, 2.35, '2025-05-10T21:00:00Z', '2025-05-20T07:00:00Z'),
    visit(48.4, 2.7, '2025-05-20T10:00:00Z', '2025-05-22T17:00:00Z'),
    // Tokyo, the history paused for a week, then Rome without a stay at home in between
    visit(35.68, 139.76, '2025-06-01T03:00:00Z', '2025-06-05T03:00:00Z'),
    visit(41.9, 12.5, '2025-06-12T10:00:00Z', '2025-06-14T10:00:00Z'),
  ] }))!;

  test('one trip per period away from home, cut into steps; a day out is minor', () => {
    const trips = tripsFrom(history, [PARIS]);
    expect(trips.map((t) => [t.start, t.end, t.days, t.minor, t.steps.length])).toEqual([
      ['2025-04-10', '2025-04-16', 7, false, 2],
      ['2025-05-10', '2025-05-10', 1, true, 1],
      ['2025-06-01', '2025-06-05', 5, false, 1],
      ['2025-06-12', '2025-06-14', 3, false, 1],
    ]);
    expect(trips[0].steps.map((s) => [s.lat, s.arriveDate, s.leaveDate])).toEqual([[38.72, '2025-04-10', '2025-04-13'], [41.15, '2025-04-14', '2025-04-16']]);
  });
  test('another home takes its stays out; no home, no trip', () => {
    expect(tripsFrom(history, [PARIS, { lat: 45.76, lng: 4.83 }]).map((t) => t.start)).toEqual(['2025-04-10', '2025-06-01', '2025-06-12']);
    expect(tripsFrom(history, [])).toEqual([]);
    // a file without times cannot be cut
    expect(tripsFrom(parseFile('<gpx><wpt lat="1" lon="1"/><wpt lat="30" lon="30"/></gpx>')!, [PARIS])).toEqual([]);
  });
  test('the country of a position, from the outlines of the globe', () => {
    const square = (code: string, x: number, y: number) => ({ properties: { code }, geometry: { type: 'Polygon', coordinates: [[[x, y], [x + 10, y], [x + 10, y + 10], [x, y + 10], [x, y]]] } });
    const shapes = { features: [square('AA', 0, 0), { properties: { code: 'BB' }, geometry: { type: 'MultiPolygon', coordinates: [square('BB', 20, 0).geometry.coordinates] } }] };
    expect(countryOf(shapes, 5, 5)).toBe('AA');
    expect(countryOf(shapes, 5, 25)).toBe('BB');
    expect(countryOf(shapes, 50, 50)).toBeNull();
    expect(countryOf(null, 5, 5)).toBeNull();
  });
});

describe('stopovers and means of transport of a Timeline', () => {
  const PARIS = { lat: 48.85, lng: 2.35 };
  const visit = (lat: number, lng: number, startTime: string, endTime: string) => ({ startTime, endTime, visit: { topCandidate: { placeLocation: { latLng: `${lat}°, ${lng}°` } } } });
  const go = (type: string, km: number, startTime: string, endTime: string) => ({ startTime, endTime, activity: { distanceMeters: km * 1000, topCandidate: { type } } });
  const history = parseFile(JSON.stringify({ semanticSegments: [
    visit(48.85, 2.35, '2025-01-01T08:00:00Z', '2025-02-01T18:00:00Z'),
    go('FLYING', 5200, '2025-02-01T20:00:00Z', '2025-02-02T03:00:00Z'),
    visit(25.25, 55.36, '2025-02-02T03:30:00Z', '2025-02-02T07:00:00Z'), // Dubai, between two planes
    go('FLYING', 5100, '2025-02-02T08:00:00Z', '2025-02-02T14:30:00Z'),
    visit(-20.16, 57.5, '2025-02-02T16:00:00Z', '2025-02-08T08:00:00Z'), // Mauritius, north
    go('WALKING', 2, '2025-02-08T08:10:00Z', '2025-02-08T08:40:00Z'),
    go('IN_PASSENGER_VEHICLE', 60, '2025-02-08T09:00:00Z', '2025-02-08T10:30:00Z'),
    visit(-20.45, 57.33, '2025-02-08T11:00:00Z', '2025-02-14T15:00:00Z'), // Mauritius, south
    go('FLYING', 9400, '2025-02-14T18:00:00Z', '2025-02-15T06:00:00Z'),
    visit(48.85, 2.35, '2025-02-15T08:00:00Z', '2025-03-01T08:00:00Z'),
  ] }))!;

  test('an airport where one changes planes is no step; the trip still starts the day one was there', () => {
    const [trip, ...others] = tripsFrom(history, [PARIS]);
    expect(others).toEqual([]);
    expect([trip.start, trip.end, trip.days]).toEqual(['2025-02-02', '2025-02-14', 13]);
    expect(trip.steps.map((s) => [s.lat, s.arriveDate, s.transport ?? null, s.transportMinutes ?? null])).toEqual([[-20.16, '2025-02-02', null, null], [-20.45, '2025-02-08', 'car', 90]]);
  });
  test('a place come back to between outings is the very same point each time', () => {
    const back = parseFile(JSON.stringify({ semanticSegments: [
      visit(-20.0105, 57.5712, '2025-02-02T16:00:00Z', '2025-02-04T08:00:00Z'), // the hotel
      visit(-20.28, 57.37, '2025-02-04T10:00:00Z', '2025-02-04T16:00:00Z'), // a day out, 35 km away
      visit(-20.0122, 57.5741, '2025-02-04T18:00:00Z', '2025-02-06T08:00:00Z'), // the hotel again, read a street away
    ] }))!;
    expect(tripsFrom(back, [PARIS])[0].steps.map((s) => [s.lat, s.lng])).toEqual([[-20.0105, 57.5712], [-20.28, 57.37], [-20.0105, 57.5712]]);
  });
  test('a short stay is kept when it is the whole trip, or close to the stay before or after', () => {
    const day = parseFile(JSON.stringify({ semanticSegments: [visit(48.85, 2.35, '2025-01-01T08:00:00Z', '2025-02-01T06:00:00Z'), visit(41.9, 12.5, '2025-02-01T10:00:00Z', '2025-02-01T18:00:00Z'), visit(48.85, 2.35, '2025-02-01T22:00:00Z', '2025-02-05T06:00:00Z')] }))!;
    expect(tripsFrom(day, [PARIS]).map((t) => t.steps.length)).toEqual([1]);
    const road = parseFile(JSON.stringify({ semanticSegments: [visit(41.9, 12.5, '2025-02-01T10:00:00Z', '2025-02-03T08:00:00Z'), visit(43.77, 11.25, '2025-02-03T11:00:00Z', '2025-02-03T16:00:00Z'), visit(45.44, 12.33, '2025-02-03T19:00:00Z', '2025-02-06T08:00:00Z')] }))!;
    expect(tripsFrom(road, [PARIS])[0].steps.map((s) => s.lat)).toEqual([41.9, 43.77, 45.44]);
  });
  test('the means that covered the most distance between two steps; the single trip by dates has it too', () => {
    const steps = stepsFrom(history, { from: '2025-02-02', to: '2025-02-14' });
    expect(steps.map((s) => s.transport ?? null)).toEqual([null, 'plane', 'car']);
    expect(steps[1].transportMinutes).toBe(390);
    expect(['FLYING', 'in train', 'IN_SUBWAY', 'IN_BUS', 'IN_FERRY', 'in passenger vehicle', 'MOTORCYCLING', 'WALKING', 'CYCLING', 'UNKNOWN_ACTIVITY_TYPE', 42].map(modeOf)).toEqual(['plane', 'train', 'train', 'bus', 'boat', 'car', 'car', 'walk', null, null, null]);
    const takeout = parseFile(JSON.stringify({ timelineObjects: [
      { placeVisit: { location: { latitudeE7: 488500000, longitudeE7: 23500000, name: 'Paris' }, duration: { startTimestamp: '2022-05-01T08:00:00Z', endTimestamp: '2022-05-01T10:00:00Z' } } },
      { activitySegment: { activityType: 'IN_TRAIN', distance: 465000, duration: { startTimestamp: '2022-05-01T10:30:00Z', endTimestamp: '2022-05-01T12:30:00Z' } } },
      { placeVisit: { location: { latitudeE7: 457600000, longitudeE7: 48300000, name: 'Lyon' }, duration: { startTimestamp: '2022-05-01T13:00:00Z', endTimestamp: '2022-05-02T10:00:00Z' } } },
    ] }))!;
    expect(stepsFrom(takeout).map((s) => [s.name, s.transport ?? null, s.transportMinutes ?? null])).toEqual([['Paris', null, null], ['Lyon', 'train', 120]]);
  });
});
