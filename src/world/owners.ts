// Which country each city belongs to. Kept apart from the dossier so the editor can use it
// without loading the real-world index.
import type { Region, RegionGeom, WorldDoc } from '../types';
import { bbox, pointInGeom } from '../geo/engine';

/** How far off the coast a city point may stand and still belong to the land next to it. */
const SHORE_KM = 15;

/** Distance in km from a point to the outline of a shape (flat approximation, fine at a few km). */
export function distanceToEdgeKmForTest(p: [number, number], g: RegionGeom): number {
  return distanceToEdgeKm(p, g);
}

export function distanceToEdgeKm(p: [number, number], g: RegionGeom): number {
  const kx = 111.32 * Math.cos((p[1] * Math.PI) / 180);
  const ky = 110.57;
  let best = Infinity;
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
  for (const poly of polys)
    for (const ring of poly)
      for (let i = 1; i < ring.length; i++) {
        const ax = (ring[i - 1][0] - p[0]) * kx;
        const ay = (ring[i - 1][1] - p[1]) * ky;
        const bx = (ring[i][0] - p[0]) * kx;
        const by = (ring[i][1] - p[1]) * ky;
        const dx = bx - ax;
        const dy = by - ay;
        const len = dx * dx + dy * dy;
        const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
        const x = ax + t * dx;
        const y = ay + t * dy;
        best = Math.min(best, x * x + y * y);
      }
  return Math.sqrt(best);
}

/**
 * Which country each city stands in. A point a little off the coast (island capitals, ports drawn
 * on the water's edge) belongs to the nearest land within a few km, and a country's capital is
 * always its own.
 */
export function cityOwnersOf(doc: WorldDoc, geoms: Record<number, RegionGeom>): Record<number, string> {
  const CELL = 1;
  const cells = new Map<number, Region[]>();
  const key = (x: number, y: number) => Math.floor((y + 90) / CELL) * 1000 + Math.floor((x + 180) / CELL);
  const boxes = new Map<number, [number, number, number, number]>();
  for (const r of Object.values(doc.regions)) {
    const g = geoms[r.id];
    if (!g) continue;
    const b = bbox(g);
    boxes.set(r.id, b);
    for (let y = Math.floor((b[1] + 90) / CELL); y <= Math.floor((b[3] + 90) / CELL); y++)
      for (let x = Math.floor((b[0] + 180) / CELL); x <= Math.floor((b[2] + 180) / CELL); x++) {
        const k = y * 1000 + x;
        const l = cells.get(k);
        if (l) l.push(r);
        else cells.set(k, [r]);
      }
  }
  const out: Record<number, string> = {};
  const slack = SHORE_KM / 100; // degrees, generous
  for (const c of Object.values(doc.cities)) {
    let found = false;
    for (const r of cells.get(key(c.lng, c.lat)) ?? []) {
      const b = boxes.get(r.id)!;
      if (c.lng >= b[0] && c.lng <= b[2] && c.lat >= b[1] && c.lat <= b[3] && pointInGeom([c.lng, c.lat], geoms[r.id])) {
        if (r.cid) out[c.id] = r.cid;
        found = true;
        break;
      }
    }
    if (found) continue;
    // In the water: the nearest region within reach, looking into the cells around too.
    let best = SHORE_KM;
    const seen = new Set<number>();
    for (const dy of [-1, 0, 1])
      for (const dx of [-1, 0, 1])
        for (const r of cells.get(key(c.lng + dx * CELL, c.lat + dy * CELL)) ?? []) {
          if (seen.has(r.id) || !r.cid) continue;
          seen.add(r.id);
          const b = boxes.get(r.id)!;
          if (c.lng < b[0] - slack || c.lng > b[2] + slack || c.lat < b[1] - slack || c.lat > b[3] + slack) continue;
          const d = distanceToEdgeKm([c.lng, c.lat], geoms[r.id]);
          if (d < best) {
            best = d;
            out[c.id] = r.cid;
          }
        }
  }
  for (const k of Object.values(doc.countries)) if (k.capital != null && doc.cities[k.capital]) out[k.capital] = k.cid;
  return out;
}
