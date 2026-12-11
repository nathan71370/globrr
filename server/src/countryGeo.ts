// Where to look at a country: a box around its main landmass and a point inside it. Worked out once from the
// bundled outlines (countries.ts). Pure functions on [lng, lat] rings.

export type Ring = [number, number][];
/** [[west, south], [east, north]]; `east` may exceed 180 for a landmass cut by the antimeridian. */
export type Box = [[number, number], [number, number]];

const rad = (d: number) => (d * Math.PI) / 180;

/**
 * Area of a ring on a local equal-area projection, in degrees² (winding ignored): each vertex is projected first
 * (x = longitude offset from the ring's first vertex, taken the short way round, times cos(its latitude); y =
 * latitude), then the plain shoelace. Recentring keeps it exact wherever the ring sits, across ±180 too.
 */
export function ringArea(ring: Ring): number {
  if (ring.length < 3) return 0;
  const lng0 = ring[0][0];
  const xy = ring.map(([lng, lat]) => {
    let d = lng - lng0;
    if (d > 180) d -= 360;
    else if (d < -180) d += 360;
    return [d * Math.cos(rad(lat)), lat] as const;
  });
  let sum = 0;
  for (let i = 0, j = xy.length - 1; i < xy.length; j = i++) sum += xy[j][0] * xy[i][1] - xy[i][0] * xy[j][1];
  return Math.abs(sum) / 2;
}

function bounds(ring: Ring): Box {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const [x, y] of ring) {
    if (x < w) w = x;
    if (x > e) e = x;
    if (y < s) s = y;
    if (y > n) n = y;
  }
  return [[w, s], [e, n]];
}

/** Natural Earth cuts outlines at ±180: a piece touching that edge. */
const EDGE = 179.999;
const overlaps = (a: Box, b: Box) => a[0][1] <= b[1][1] && b[0][1] <= a[1][1];

/**
 * The box of the largest polygon (by outer ring). If it touches the antimeridian, the pieces of the same country on
 * the other side of it that share its latitudes are joined, with their longitudes unwrapped past ±180.
 */
export function mainBox(polygons: Ring[][]): Box {
  const outers = polygons.map((p) => p[0]).filter((r) => r && r.length > 2);
  let main = outers[0];
  let best = -1;
  for (const r of outers) {
    const a = ringArea(r);
    if (a > best) { best = a; main = r; }
  }
  const box = bounds(main);
  let [[w, s], [e, n]] = box;
  const eastEdge = e >= EDGE;
  const westEdge = w <= -EDGE;
  if (eastEdge === westEdge) return box;
  let joinedWest: number | null = null;
  for (const r of outers) {
    if (r === main) continue;
    const b = bounds(r);
    if (!overlaps(b, box)) continue;
    if (eastEdge && b[0][0] <= -EDGE) e = Math.max(e, b[1][0] + 360); // continues the landmass eastwards
    else if (westEdge && b[1][0] >= EDGE) joinedWest = Math.min(joinedWest ?? Infinity, b[0][0]); // westwards
    else continue;
    s = Math.min(s, b[0][1]);
    n = Math.max(n, b[1][1]);
  }
  // Joined westwards: the box is written from that piece on, the main one unwrapped past 180.
  if (joinedWest !== null) { w = joinedWest; e += 360; }
  return [[w, s], [e, n]];
}

function inRing(ring: Ring, x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Distance from a point to the nearest edge of any ring, longitude scaled by `k`. */
function edgeDistance(rings: Ring[], x: number, y: number, k: number): number {
  let best = Infinity;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const ax = (ring[j][0] - x) * k, ay = ring[j][1] - y;
      const bx = (ring[i][0] - x) * k, by = ring[i][1] - y;
      const dx = bx - ax, dy = by - ay;
      const len2 = dx * dx + dy * dy;
      const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
      const d = Math.hypot(ax + t * dx, ay + t * dy);
      if (d < best) best = d;
    }
  }
  return best;
}

/**
 * A point well inside a polygon (outer ring then holes): the grid point farthest from every edge, refined around the
 * best one a few times. Unlike the centroid it never falls outside a concave shape (Chile, Croatia) or in a hole.
 */
export function interiorPoint(rings: Ring[]): [number, number] {
  const [[w, s], [e, n]] = bounds(rings[0]);
  const k = Math.cos(rad((s + n) / 2));
  const inside = (x: number, y: number) => inRing(rings[0], x, y) && !rings.slice(1).some((h) => inRing(h, x, y));
  let best: [number, number] | null = null;
  let bestD = -1;
  let cx = (w + e) / 2, cy = (s + n) / 2;
  let hw = (e - w) / 2, hh = (n - s) / 2;
  const N = 16;
  for (let round = 0; round < 5; round++) {
    for (let i = 0; i <= N; i++) {
      for (let j = 0; j <= N; j++) {
        const x = cx - hw + (2 * hw * i) / N;
        const y = cy - hh + (2 * hh * j) / N;
        if (!inside(x, y)) continue;
        const d = edgeDistance(rings, x, y, k);
        if (d > bestD) { bestD = d; best = [x, y]; }
      }
    }
    if (!best) break;
    [cx, cy] = best;
    hw /= 3;
    hh /= 3;
  }
  // A sliver too thin for the grid: a vertex-adjacent point is still on the outline.
  return best ?? rings[0][0];
}
