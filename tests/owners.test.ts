import { describe, expect, it } from 'vitest';
import type { Polygon } from 'geojson';
import type { WorldDoc } from '../src/types';
import { GeoEngine } from '../src/geo/engine';
import { cityOwnersOf } from '../src/world/owners';

const sq = (x: number, y: number, s = 1): Polygon => ({
  type: 'Polygon',
  coordinates: [[[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]]],
});

const doc = (cities: Record<number, [number, number]>, capitals: Record<string, number> = {}) =>
  ({
    countries: { A: { cid: 'A', name: 'A', capital: capitals.A }, B: { cid: 'B', name: 'B', capital: capitals.B } },
    regions: { 1: { id: 1, cid: 'A', name: 'a' }, 2: { id: 2, cid: 'B', name: 'b' } },
    cities: Object.fromEntries(Object.entries(cities).map(([id, [lng, lat]]) => [id, { id: +id, name: id, lng, lat }])),
  }) as unknown as WorldDoc;

describe('city owners', () => {
  const geoms = { 1: sq(0, 0), 2: sq(3, 0) };

  it('gives a city a few km off the coast to the land next to it', () => {
    // 1: inside A; 2: ~5 km east of A's shore; 3: ~110 km out at sea.
    const own = cityOwnersOf(doc({ 1: [0.5, 0.5], 2: [1.045, 0.5], 3: [2, 0.5] }), geoms);
    expect(own[1]).toBe('A');
    expect(own[2]).toBe('A');
    expect(own[3]).toBeUndefined();
  });

  it("always gives a country its declared capital", () => {
    const own = cityOwnersOf(doc({ 7: [2, 0.5] }, { B: 7 }), geoms);
    expect(own[7]).toBe('B');
  });
});

// A rectangle drawn like real data: a vertex every 0.005°.
const dense = (x: number, y: number, w: number, h: number): Polygon => {
  const ring: [number, number][] = [];
  const side = (ax: number, ay: number, bx: number, by: number) => {
    const n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / 0.005));
    for (let i = 0; i < n; i++) ring.push([+(ax + ((bx - ax) * i) / n).toFixed(4), +(ay + ((by - ay) * i) / n).toFixed(4)]);
  };
  side(x, y, x + w, y);
  side(x + w, y, x + w, y + h);
  side(x + w, y + h, x, y + h);
  side(x, y + h, x, y);
  ring.push(ring[0]);
  return { type: 'Polygon', coordinates: [ring] };
};

// A (1) and B (2) side by side with a gap between them; a country C (3, 4) above and below,
// so that the facing sides are arcs of their own.
const world = (gap: number) => ({
  1: dense(0, 0, 1, 1),
  2: dense(1 + gap, 0, 1, 1),
  3: dense(0, -1, 2 + gap, 1),
  4: dense(0, 1, 2 + gap, 1),
});
const owner = (id: number) => (id === 1 ? 'A' : id === 2 ? 'B' : 'C');

describe('frontier across data seams', () => {
  it('counts a hairline gap between two countries as border, not coast', () => {
    const e = new GeoEngine();
    e.build(world(0.005)); // ~0.5 km: a seam in the data, not a strait
    const f = e.frontier('A', owner);
    expect(f.with.get('B')?.km ?? 0).toBeGreaterThan(100);
    expect(f.coastKm).toBeLessThan(130); // only the west side
  });

  it('keeps a real strait as coast', () => {
    const e = new GeoEngine();
    e.build(world(0.5));
    const f = e.frontier('A', owner);
    expect(f.with.has('B')).toBe(false);
    expect(f.coastKm).toBeGreaterThan(200);
  });
});
