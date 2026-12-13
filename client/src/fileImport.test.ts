import { describe, expect, test } from 'vitest';
import { daysOfFile, hasTimes, MAX_FILE_STEPS, parseFile, stepsFrom } from './fileImport.ts';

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
