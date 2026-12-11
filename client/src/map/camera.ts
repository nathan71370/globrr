export type Box = [[number, number], [number, number]];

/**
 * The smallest box around some points, as [[west, south], [east, north]].
 * It goes the short way round the globe: a trip from Tokyo to Los Angeles spans the Pacific,
 * so `east` may then exceed 180 (MapLibre accepts unwrapped longitudes). `null` without points.
 */
export function tripBounds(points: { lat: number; lng: number }[]): Box | null {
  if (!points.length) return null;
  const lngs = [...new Set(points.map((p) => p.lng))].sort((a, b) => a - b);
  const lats = points.map((p) => p.lat);
  const south = Math.min(...lats);
  const north = Math.max(...lats);
  // The widest empty stretch of longitude is left outside the box.
  let gap = lngs[0] + 360 - lngs[lngs.length - 1];
  let cut = -1; // -1: the widest gap is the one across the antimeridian
  for (let i = 0; i + 1 < lngs.length; i++) {
    const g = lngs[i + 1] - lngs[i];
    if (g > gap) { gap = g; cut = i; }
  }
  if (cut === -1) return [[lngs[0], south], [lngs[lngs.length - 1], north]];
  return [[lngs[cut + 1], south], [lngs[cut] + 360, north]];
}

const CURVE_MARGIN = 0.3;

/**
 * Centre and zoom showing a box in a view of `w`×`h` px (padding already taken off).
 * Worked out on the sphere's tangent plane, which keeps whole oceans in view on the globe
 * where MapLibre's own `cameraForBounds` (made for flat maps) zooms in too far.
 */
export function fitBox([[w0, s], [e, n]]: Box, w: number, h: number, maxZoom: number): { center: [number, number]; zoom: number } {
  const lat = (s + n) / 2;
  let lng = (w0 + e) / 2;
  if (lng > 180) lng -= 360;
  const spanX = Math.max((e - w0) * Math.cos((lat * Math.PI) / 180), 1e-6);
  const spanY = Math.max(n - s, 1e-6);
  // At zoom z, one degree of the equator is 512 * 2^z / 360 px. MapLibre's globe keeps the Mercator scale
  // of the centre's latitude (1 / cos(lat) larger), and the sphere's curve pushes far points outwards: a margin.
  const flat = Math.log2(Math.min((w * 360) / (512 * spanX), (h * 360) / (512 * spanY)));
  const zoom = flat + Math.log2(Math.cos((lat * Math.PI) / 180)) - CURVE_MARGIN;
  return { center: [lng, lat], zoom: Math.max(0, Math.min(maxZoom, zoom)) };
}
