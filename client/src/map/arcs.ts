export type LngLat = [number, number];

const RAD = Math.PI / 180;
const EARTH_KM = 6371;
const EDGE = 1e-6; // degrees of longitude within which a point counts as lying on the antimeridian

const toVec = ([lng, lat]: LngLat): [number, number, number] => {
  const cl = Math.cos(lat * RAD);
  return [cl * Math.cos(lng * RAD), cl * Math.sin(lng * RAD), Math.sin(lat * RAD)];
};
const toLngLat = ([x, y, z]: [number, number, number]): LngLat => [Math.atan2(y, x) / RAD, Math.asin(Math.max(-1, Math.min(1, z))) / RAD];

/**
 * Shortest path between two [lng, lat] points, one point about every `segmentKm`, both endpoints included.
 * The result is split into several lines wherever the path crosses the antimeridian, each piece ending
 * (or starting) exactly at lng ±180, so a map never draws a line across the whole world.
 * Identical points give `[]`.
 */
export function greatCircle(a: LngLat, b: LngLat, segmentKm = 150): LngLat[][] {
  const va = toVec(a);
  const vb = toVec(b);
  const dot = Math.max(-1, Math.min(1, va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2]));
  const omega = Math.acos(dot);
  if (omega < 1e-9) return [];

  // Slerp axis; for (nearly) antipodal points any perpendicular direction is a valid shortest path.
  const sin = Math.sin(omega);
  let from = va;
  let to = vb;
  let weights = (t: number): [number, number] => [Math.sin((1 - t) * omega) / sin, Math.sin(t * omega) / sin];
  if (sin < 1e-9) {
    // Pick any direction perpendicular to `va` (crossing it with a fixed axis) and swing from `va` to it.
    const axis: [number, number, number] = Math.abs(va[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    const perp = normalize(cross(va, axis));
    from = va;
    to = perp;
    weights = (t) => [Math.cos(t * Math.PI), Math.sin(t * Math.PI)];
  }

  const steps = Math.max(1, Math.ceil((omega * EARTH_KM) / segmentKm));
  const points: LngLat[] = [a];
  for (let i = 1; i < steps; i++) {
    const [wa, wb] = weights(i / steps);
    points.push(toLngLat([wa * from[0] + wb * to[0], wa * from[1] + wb * to[1], wa * from[2] + wb * to[2]]));
  }
  points.push(b);

  // Cut at the antimeridian.
  const lines: LngLat[][] = [[points[0]]];
  for (let i = 1; i < points.length; i++) {
    const prev = lines.at(-1)!.at(-1)!;
    let cur = points[i];
    // Along the antimeridian itself atan2 flips between +180 and -180: keep the side we are already on.
    if (Math.abs(prev[0]) > 180 - EDGE && Math.abs(cur[0]) > 180 - EDGE) cur = [Math.sign(prev[0]) * 180, cur[1]];
    if (Math.abs(cur[0] - prev[0]) > 180) {
      const eastward = prev[0] > 0; // from +side to -side
      const edge = eastward ? 180 : -180;
      // Unwrap `cur` next to `prev` to interpolate the latitude where lng reaches the edge.
      const curUnwrapped = eastward ? cur[0] + 360 : cur[0] - 360;
      const t = (edge - prev[0]) / (curUnwrapped - prev[0]);
      const lat = prev[1] + t * (cur[1] - prev[1]);
      lines.at(-1)!.push([edge, lat]);
      lines.push([[-edge, lat]]);
    }
    lines.at(-1)!.push(cur);
  }
  // An endpoint exactly on ±180 can leave a piece made of one repeated point: drop it.
  return lines.filter((line) => line.some(([lng, lat]) => lng !== line[0][0] || lat !== line[0][1]));
}

function cross(p: [number, number, number], q: [number, number, number]): [number, number, number] {
  return [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
}
function normalize(v: [number, number, number]): [number, number, number] {
  const n = Math.hypot(...v);
  return [v[0] / n, v[1] / n, v[2] / n];
}
