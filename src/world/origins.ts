// Where a world's land lies in the real world. Every region is looked up by its label point in
// the bundled Natural Earth divisions: which real division (and which of today's countries) it
// sits in. It works for any world drawn over the real Earth — Real or Blank Earth, A+ maps made
// from Natural Earth — however its regions were renamed, cut or merged since, and needs no network.
import type { FeatureCollection } from 'geojson';
import type { Region, RegionGeom, WorldDoc } from '../types';
import { bbox, pointInGeom } from '../geo/engine';

/** A real-world division: "Rheinland-Pfalz", in DEU. */
export interface RealPlace {
  name: string;
  /** Today's country, as Natural Earth codes it (ISO 3166 alpha-3 for most). */
  country: string;
}

/** A real-world division and how much of a region lies in it (0–1). */
export interface RealShare extends RealPlace {
  share: number;
}

export interface EarthIndex {
  places: { name: string; cid: string; geom: RegionGeom; box: [number, number, number, number] }[];
  /** 2° cells → indexes of the places whose box overlaps the cell. */
  cells: Map<number, number[]>;
  /** Natural Earth's own name of each country, by code. */
  countryNames: Record<string, string>;
  /** Today's big cities, to rank a world's cities that have no population of their own. */
  cities: { lng: number; lat: number; pop: number; capital?: boolean }[];
}

const CELL = 2;
const cellKey = (x: number, y: number) => (Math.floor((y + 90) / CELL) * 1000 + Math.floor((x + 180) / CELL)) | 0;

export function buildEarthIndex(data: {
  regions: FeatureCollection<RegionGeom | null, { name: string; cid: string }>;
  countries: { cid: string; name: string }[];
  cities?: { lng: number; lat: number; pop: number; capital?: boolean }[];
}): EarthIndex {
  const places: EarthIndex['places'] = [];
  const cells = new Map<number, number[]>();
  data.regions.features.forEach((f, i) => {
    const geom = f.geometry;
    // Keep the template's numbering: a region of a world made from it has the same id.
    places[i] = { name: f.properties.name, cid: f.properties.cid, geom: geom!, box: geom ? bbox(geom) : [0, 0, -1, -1] };
    if (!geom) return;
    const [x0, y0, x1, y1] = places[i].box;
    for (let y = Math.floor((y0 + 90) / CELL); y <= Math.floor((y1 + 90) / CELL); y++)
      for (let x = Math.floor((x0 + 180) / CELL); x <= Math.floor((x1 + 180) / CELL); x++) {
        const k = y * 1000 + x;
        const list = cells.get(k);
        if (list) list.push(i);
        else cells.set(k, [i]);
      }
  });
  return { places, cells, countryNames: Object.fromEntries(data.countries.map((c) => [c.cid, c.name])), cities: data.cities ?? [] };
}

const inBox = (b: [number, number, number, number], x: number, y: number) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3];

/** The index of the real division a point lies in; `hint` (a region id) is tried first. -1 at sea. */
export function realPlaceAt(ix: EarthIndex, x: number, y: number, hint?: number): number {
  const h = hint != null ? ix.places[hint] : undefined;
  if (h?.geom && inBox(h.box, x, y) && pointInGeom([x, y], h.geom)) return hint!;
  for (const i of ix.cells.get(cellKey(x, y)) ?? []) {
    const p = ix.places[i];
    if (p.geom && inBox(p.box, x, y) && pointInGeom([x, y], p.geom)) return i;
  }
  return -1;
}

const cache = new WeakMap<EarthIndex, Map<string, RealShare[]>>();
const SAMPLES = 5;

/**
 * The real divisions a region lies over, biggest share first (empty for land raised from the
 * sea). With its shape, the region is sampled on a grid, so a region merged from two real ones
 * names both; without it, only the place under its label point is known.
 */
export function realSharesOf(ix: EarthIndex, r: Region, geom?: RegionGeom | null): RealShare[] {
  let memo = cache.get(ix);
  if (!memo) cache.set(ix, (memo = new Map()));
  const key = `${r.id}:${r.cx.toFixed(4)},${r.cy.toFixed(4)}:${Math.round(r.area)}:${geom ? 1 : 0}`;
  const hit = memo.get(key);
  if (hit) return hit;
  const counts = new Map<number, number>();
  let n = 0;
  const at = (x: number, y: number, w = 1) => {
    const i = realPlaceAt(ix, x, y, r.id);
    n += w;
    if (i >= 0) counts.set(i, (counts.get(i) ?? 0) + w);
  };
  at(r.cx, r.cy);
  if (geom) {
    const [x0, y0, x1, y1] = bbox(geom);
    for (let a = 0; a < SAMPLES; a++)
      for (let b = 0; b < SAMPLES; b++) {
        const x = x0 + ((a + 0.5) / SAMPLES) * (x1 - x0);
        const y = y0 + ((b + 0.5) / SAMPLES) * (y1 - y0);
        if (pointInGeom([x, y], geom)) at(x, y);
      }
  }
  const out = [...counts]
    .map(([i, c]) => ({ name: ix.places[i].name, country: ix.places[i].cid, share: c / n }))
    .sort((a, b) => b.share - a.share);
  memo.set(key, out);
  return out;
}

/** The real place most of a region lies over (null for land raised from the sea or off the real map). */
export function realPlaceOf(ix: EarthIndex, r: Region, geom?: RegionGeom | null): RealPlace | null {
  const s = realSharesOf(ix, r, geom)[0];
  return s ? { name: s.name, country: s.country } : null;
}

/** Every region's real place. */
export function realPlaces(ix: EarthIndex, doc: WorldDoc, geoms?: Record<number, RegionGeom>): Record<number, RealPlace | null> {
  const out: Record<number, RealPlace | null> = {};
  for (const r of Object.values(doc.regions)) out[r.id] = realPlaceOf(ix, r, geoms?.[r.id]);
  return out;
}

/** The population of the real city at a point (within ~20 km), to rank cities that have none. */
export function realCityPop(ix: EarthIndex, lng: number, lat: number): number {
  let best = 0;
  for (const c of ix.cities) if (Math.abs(c.lat - lat) < 0.2 && Math.abs(c.lng - lng) < 0.25 && c.pop > best) best = c.pop;
  return best;
}

/** The world is drawn over the real Earth: most regions sit where real divisions are. */
export function overRealEarth(ix: EarthIndex, doc: WorldDoc): boolean {
  const rs = Object.values(doc.regions);
  if (!rs.length) return false;
  const step = Math.max(1, Math.floor(rs.length / 60));
  let n = 0;
  let hit = 0;
  for (let i = 0; i < rs.length; i += step, n++) if (realPlaceOf(ix, rs[i])) hit++;
  return hit / n > 0.6;
}

/**
 * A readable name for one of today's countries: in the reader's language when the browser knows
 * it ("DEU" → "Allemagne"), else Natural Earth's own name.
 */
export function realCountryName(ix: EarthIndex, code: string, lang: string, iso2: Record<string, string>): string {
  const two = iso2[code]?.toUpperCase();
  if (two) {
    try {
      const n = new Intl.DisplayNames([lang], { type: 'region' }).of(two);
      if (n && n !== two) return n;
    } catch {
      /* no Intl.DisplayNames: fall back */
    }
  }
  return ix.countryNames[code] ?? code;
}

let loading: Promise<EarthIndex> | null = null;
/** The index over the bundled template, built once (the template is ~2 MB, shipped with the app). */
export function loadEarthIndex(): Promise<EarthIndex> {
  loading ??= import('../io/earth').then(({ loadEarthData }) => loadEarthData()).then((d) => buildEarthIndex(d));
  loading.catch(() => (loading = null));
  return loading;
}
