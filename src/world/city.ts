// City plans: a city given a plan is drawn up close right on the world map when zoomed in — the
// towns and quarters it is made of, and its transit network. Plans live in the world document
// (`doc.cityPlans`, by city id), so they are saved, exported and undone like everything else.
import { difference, union, type Geom } from 'polyclip-ts';
import type { Feature, FeatureCollection, LineString, Point } from 'geojson';
import type { City, CityPlan, District, LngLat, RegionGeom, Station, TransitLine, TransitMode, WorldDoc } from '../types';
import { commit, toast, undoable, useWorld } from './store';
import { bbox, geomArea, labelPoint, pointInGeom } from '../geo/engine';
import { distanceKm } from '../geo/measure';
import { uid } from '../util';
import type { Candidate } from '../io/osm';

const EMPTY: CityPlan = { districts: {}, stations: {}, lines: {} };

/** Soft colours for quarters: they sit under street names and transit lines. */
export const DISTRICT_COLORS = ['#F2A65A', '#6FB1E8', '#8FCB7C', '#E58FB1', '#B79CE8', '#5CC9B5', '#EBCB5C', '#E8826F', '#7C9BE0', '#A9C95C', '#D99AD6', '#6DC3D9'];
/** Strong colours for lines, in the order new lines take them. */
export const LINE_COLORS = ['#E3242B', '#0A6FD6', '#16A34A', '#F59E0B', '#8B3FD9', '#EC4899', '#0EA5A4', '#92501C', '#84CC16', '#475569', '#F97316', '#06B6D4'];

export const MODES: Record<TransitMode, { label: string; plural: string; prefix: string }> = {
  metro: { label: 'Metro', plural: 'Metro', prefix: 'M' },
  tram: { label: 'Tram', plural: 'Tram', prefix: 'T' },
  train: { label: 'Train', plural: 'Suburban trains', prefix: 'R' },
  bus: { label: 'Bus', plural: 'Buses', prefix: 'B' },
};
export const MODE_LIST = Object.keys(MODES) as TransitMode[];

const newId = () => uid().slice(0, 8);

export function planOf(cityId: number | null | undefined): CityPlan {
  return (cityId != null && useWorld.getState().doc?.cityPlans?.[cityId]) || EMPTY;
}

export const hasPlan = (cityId: number | null | undefined): boolean => cityId != null && !!useWorld.getState().doc?.cityPlans?.[cityId];

function put(cityId: number, label: string, plan: CityPlan, group?: string) {
  if (!useWorld.getState().doc?.cities[cityId]) return;
  commit(label, { cityPlans: { [cityId]: plan } }, { group });
}

const cityName = (cityId: number) => useWorld.getState().doc?.cities[cityId]?.name ?? 'the city';

/** Gives a city a plan (empty: its quarters and lines come next). False when it already had one. */
export function createPlan(cityId: number): boolean {
  if (hasPlan(cityId) || !useWorld.getState().doc?.cities[cityId]) return false;
  put(cityId, `Make a plan of ${cityName(cityId)}`, { districts: {}, stations: {}, lines: {} });
  return true;
}

/** Takes a city's plan away (one undo brings it back). */
export function removePlan(cityId: number) {
  if (!hasPlan(cityId)) return;
  const s = useWorld.getState();
  commit(`Remove the plan of ${cityName(cityId)}`, { cityPlans: { [cityId]: null } });
  if (s.planSel?.city === cityId) useWorld.setState({ planSel: null });
  if (s.planEdit?.city === cityId) useWorld.setState({ planEdit: null });
  undoable(`Plan of ${cityName(cityId)} removed`);
}

export function setPlanHidden(cityId: number, hidden: boolean) {
  const plan = planOf(cityId);
  if (!hasPlan(cityId) || !!plan.hidden === hidden) return;
  put(cityId, hidden ? `Hide the plan of ${cityName(cityId)}` : `Show the plan of ${cityName(cityId)}`, { ...plan, hidden: hidden || undefined });
}

// ── Shapes ───────────────────────────────────────────────────────────────────

type Ring = [number, number][];

function ringAreaDeg(r: Ring): number {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]);
  return Math.abs(a / 2);
}

/** Polyclip output as a shape, without the slivers clipping leaves (below `minDeg2`, degrees²). */
function toGeom(mp: Ring[][], minDeg2 = 2e-9): RegionGeom | null {
  const polys = mp.filter((p) => p.length && ringAreaDeg(p[0]) > minDeg2).map((p) => p.filter((r, i) => i === 0 || ringAreaDeg(r) > minDeg2));
  if (!polys.length) return null;
  return polys.length === 1 ? { type: 'Polygon', coordinates: polys[0] } : { type: 'MultiPolygon', coordinates: polys };
}

const asGeom = (g: RegionGeom) => g.coordinates as Geom;

/** A closed ring from the points tapped on the map. */
export function ringGeom(points: LngLat[]): RegionGeom | null {
  if (points.length < 3) return null;
  // Through a union, so a ring that crosses itself still gives a proper shape.
  try {
    return toGeom(union([[[...points, points[0]]]] as Geom) as Ring[][]);
  } catch {
    return null;
  }
}

function freeColor(palette: string[], used: string[]): string {
  const count = (c: string) => used.filter((u) => u.toUpperCase() === c).length;
  return palette.reduce((best, c) => (count(c) < count(best) ? c : best), palette[0]);
}

/**
 * `plan` with `shape` as a quarter. The new quarter takes its ground from those it covers, and
 * the people on it: they are cut back, and the ones entirely under it disappear.
 */
export function withDistrict(plan: CityPlan, shape: RegionGeom, props: Partial<District> = {}): { plan: CityPlan; id: string } {
  const districts: Record<string, District> = {};
  // The people living on the ground it takes come with it.
  let taken = 0;
  for (const d of Object.values(plan.districts)) {
    let rest: RegionGeom | null = d.geom;
    try {
      rest = toGeom(difference(asGeom(d.geom), asGeom(shape)) as Ring[][]);
    } catch {
      /* keep it whole */
    }
    if (!rest) {
      taken += d.pop ?? 0;
      continue;
    }
    const area = geomArea(rest);
    // Barely touched (a shared border): leave it exactly as it was.
    if (Math.abs(area - d.area) < d.area * 1e-4) districts[d.id] = d;
    else if (area > d.area * 0.002) {
      const pop = d.pop != null ? Math.round((d.pop * area) / d.area) : undefined;
      taken += (d.pop ?? 0) - (pop ?? 0);
      districts[d.id] = { ...d, geom: rest, area, pop };
    } else taken += d.pop ?? 0;
  }
  const pop = props.pop || taken;
  const id = newId();
  const n = Object.keys(plan.districts).length;
  districts[id] = {
    id,
    name: props.name ?? `${plan.unit ?? 'Quarter'} ${n + 1}`,
    color: props.color ?? freeColor(DISTRICT_COLORS, Object.values(plan.districts).map((d) => d.color)),
    geom: shape,
    area: geomArea(shape),
    ...(props.num != null ? { num: props.num } : {}),
    ...(pop ? { pop } : {}),
    ...(props.notes ? { notes: props.notes } : {}),
    ...(props.src ? { src: props.src } : {}),
    ...(props.level != null ? { level: props.level } : {}),
    ...(props.joined ? { joined: props.joined } : {}),
  };
  return { plan: { ...plan, districts }, id };
}

export function addDistrict(cityId: number, shape: RegionGeom, props: Partial<District> = {}): string | null {
  if (geomArea(shape) <= 0) return null;
  const { plan, id } = withDistrict(planOf(cityId), shape, props);
  put(cityId, `Add ${plan.districts[id].name}`, plan);
  return id;
}

/** The props of a quarter made from a real area. */
/**
 * A real area's name as said inside its city: "Paris 17e Arrondissement" is "17e Arrondissement"
 * in Paris, "London Borough of Camden" is "Camden".
 */
export function shortName(name: string, city?: string): string {
  let n = name.trim();
  const c = city?.trim().toLowerCase();
  if (c && n.toLowerCase().startsWith(c)) {
    // Only where the city's name is a word of its own ("Paris 17e…", not "Parisis").
    const rest = n.slice(c.length);
    const s = rest.replace(/^[\s,:–—-]+/, '');
    if (s !== rest && s.length >= 2) n = s;
  }
  const s = n.replace(/^(?:(?:London|Royal) )?Borough of /i, '');
  return s.length >= 2 ? s : n;
}

/** The number at the start of a quarter's name, as in "17e Arrondissement" or "3. Bezirk". */
export function leadingNumber(name: string): number | undefined {
  // Up to three digits, not the start of a longer number ("1900", "2.5").
  const m = /^(\d{1,3})(?!\d|[.,]\d)/.exec(name);
  return m ? Number(m[1]) : undefined;
}

/** What the quarters of a city are called, when most of the real ones say it: Arrondissement, Borough, Bezirk… */
export function commonUnit(names: string[]): string | undefined {
  const UNITS = ['Arrondissement', 'Borough', 'Bezirk', 'Stadtbezirk', 'Municipio', 'Distrito', 'District', 'Ward', 'Quartier', 'Quartiere', 'Dzielnica', 'Kerület', 'Okrug', 'Raion', 'Gu', 'Ku'];
  if (names.length < 2) return undefined;
  for (const u of UNITS) {
    const re = new RegExp('(^|[\\s.-])' + u + '($|\\s)', 'i');
    if (names.filter((n) => re.test(n)).length >= names.length * 0.6) return u;
  }
  return undefined;
}

export const fromArea = (a: Candidate, city?: string): Partial<District> => {
  const name = shortName(a.name, city);
  const num = leadingNumber(name);
  return { name, pop: a.pop, src: a.id, level: a.level, ...(num != null ? { num } : {}) };
};

/** Adds several quarters (real areas, all at once) as one undo step. Returns how many. */
export function addDistricts(cityId: number, list: { geom: RegionGeom; props: Partial<District> }[], label?: string, unit?: string): number {
  let plan = planOf(cityId);
  // What they are called comes with them, in the same step (unless the plan already says).
  if (unit && !plan.unit) plan = { ...plan, unit };
  let n = 0;
  for (const { geom, props } of list) {
    if (geomArea(geom) <= 0) continue;
    plan = withDistrict(plan, geom, props).plan;
    n++;
  }
  if (n) put(cityId, label ?? `Add ${n} quarter${n > 1 ? 's' : ''} to ${cityName(cityId)}`, plan);
  return n;
}

/** A real area tapped while growing the city: in when it is out, out when it is in. */
export function toggleArea(cityId: number, area: Candidate): 'added' | 'removed' | null {
  const plan = planOf(cityId);
  const had = Object.values(plan.districts).find((d) => d.src === area.id);
  if (had) {
    deleteDistrict(cityId, had.id);
    return 'removed';
  }
  return absorbArea(cityId, area) ? 'added' : null;
}

/**
 * A real area around the city taken into it (a town, or a quarter of one): a quarter of its own,
 * and its people join the city's — in one undo step. Returns the new quarter.
 */
export function absorbArea(cityId: number, area: Candidate): string | null {
  const city = useWorld.getState().doc?.cities[cityId];
  if (!city || geomArea(area.geom) <= 0) return null;
  const props = fromArea(area, city.name);
  const joined = props.pop && props.pop > 0 ? Math.round(props.pop) : 0;
  const { plan, id } = withDistrict(planOf(cityId), area.geom, joined ? { ...props, joined } : props);
  commit(`${plan.districts[id].name} joins ${city.name}`, { cityPlans: { [cityId]: plan }, ...(joined ? { cities: { [cityId]: { ...city, pop: (city.pop ?? 0) + joined } } } : {}) });
  return id;
}

export function clearDistricts(cityId: number) {
  const plan = planOf(cityId);
  const n = Object.keys(plan.districts).length;
  if (!n) return;
  put(cityId, 'Remove every quarter', { ...plan, districts: {} });
  undoable(`${n} quarter${n > 1 ? 's' : ''} removed`);
}

/** Pale to deep, for people per km². */
export const DENSITY_COLORS = ['#FFF3C4', '#FED98E', '#FDAE61', '#F46D43', '#D7301F', '#8E0B1C'];

/**
 * A colour per quarter for how densely it is lived in (those without a figure are left out), on a
 * scale stretched between the emptiest and the fullest, with the legend's two ends.
 */
export function densityColors(plan: CityPlan): { colors: Record<string, string>; min: number; max: number } | null {
  const ds = Object.values(plan.districts).filter((d) => d.pop && d.area > 0);
  if (!ds.length) return null;
  const dens = ds.map((d) => d.pop! / d.area);
  const min = Math.min(...dens);
  const max = Math.max(...dens);
  const colors: Record<string, string> = {};
  // On square roots: a centre ten times denser than the suburbs does not flatten them all to one colour.
  const lo = Math.sqrt(min);
  const span = Math.sqrt(max) - lo || 1;
  ds.forEach((d, i) => (colors[d.id] = DENSITY_COLORS[Math.min(DENSITY_COLORS.length - 1, Math.floor(((Math.sqrt(dens[i]) - lo) / span) * DENSITY_COLORS.length))]));
  return { colors, min, max };
}

export function updateDistrict(cityId: number, id: string, changes: Partial<District>, label = 'Edit quarter') {
  const plan = planOf(cityId);
  const d = plan.districts[id];
  if (!d) return;
  put(cityId, label, { ...plan, districts: { ...plan.districts, [id]: { ...d, ...changes } } }, `district:${cityId}:${id}:${Object.keys(changes).join(',')}`);
}

export function deleteDistrict(cityId: number, id: string) {
  const plan = planOf(cityId);
  const d = plan.districts[id];
  if (!d) return;
  const districts = { ...plan.districts };
  delete districts[id];
  // A town taken in while growing takes its people back with it.
  const city = useWorld.getState().doc?.cities[cityId];
  const back = d.joined && city ? { cities: { [cityId]: { ...city, pop: Math.max(0, (city.pop ?? 0) - d.joined) } } } : {};
  if (!city) return;
  commit(`Remove ${d.name}`, { cityPlans: { [cityId]: { ...plan, districts } }, ...back });
  const sel = useWorld.getState().planSel;
  if (sel?.city === cityId && sel.id === id) useWorld.setState({ planSel: null });
  undoable(`${d.name} removed`);
}

/** Numbers every quarter 1, 2, 3… from the centre of the city outwards. */
export function numberDistricts(cityId: number) {
  const plan = planOf(cityId);
  const city = useWorld.getState().doc?.cities[cityId];
  if (!city) return;
  const centre: LngLat = [city.lng, city.lat];
  const sorted = Object.values(plan.districts)
    .map((d) => ({ d, km: pointInGeom(centre, d.geom) ? 0 : distanceKm(centre, labelPoint(d.geom) ?? centre) }))
    .sort((a, b) => a.km - b.km);
  const districts: Record<string, District> = {};
  sorted.forEach(({ d }, i) => (districts[d.id] = { ...d, num: i + 1 }));
  put(cityId, 'Number the quarters', { ...plan, districts });
}

export function setUnit(cityId: number, unit: string) {
  const plan = planOf(cityId);
  put(cityId, 'Rename the quarters', { ...plan, unit: unit.trim() || undefined }, `unit:${cityId}`);
}

export const districtsPop = (plan: CityPlan) => Object.values(plan.districts).reduce((t, d) => t + (d.pop ?? 0), 0);
export const districtsArea = (plan: CityPlan) => Object.values(plan.districts).reduce((t, d) => t + d.area, 0);

/** "7 · Palais-Bourbon", or just the name. */
export const districtTitle = (d: District) => (d.num != null ? `${d.num} · ${d.name}` : d.name);

/** By number, then the unnumbered ones by name. */
export function sortedDistricts(plan: CityPlan): District[] {
  return Object.values(plan.districts).sort((a, b) => (a.num ?? Infinity) - (b.num ?? Infinity) || a.name.localeCompare(b.name));
}

/**
 * Shares `total` people among the quarters, in the proportions they already have. A quarter
 * without a figure counts for its area, at the density of those that have one (so by area alone
 * when none has). The shares add up to `total` exactly.
 */
export function sharePopulation(cityId: number, total: number) {
  const plan = planOf(cityId);
  const ds = Object.values(plan.districts);
  if (!ds.length || !(total > 0)) return;
  const counted = ds.filter((d) => d.pop);
  const density = counted.length ? districtsPop(plan) / counted.reduce((t, d) => t + d.area, 0) : 1;
  const weight = (d: District) => d.pop || d.area * density;
  const sum = ds.reduce((t, d) => t + weight(d), 0) || 1;
  const districts: Record<string, District> = {};
  let given = 0;
  ds.forEach((d) => {
    const pop = Math.floor((total * weight(d)) / sum);
    given += pop;
    districts[d.id] = { ...d, pop };
  });
  // The people lost to rounding go to the biggest quarter.
  const top = ds.reduce((a, b) => (weight(b) > weight(a) ? b : a));
  districts[top.id] = { ...districts[top.id], pop: (districts[top.id].pop ?? 0) + (total - given) };
  put(cityId, 'Share the population among the quarters', { ...plan, districts });
}

/** The quarter a point lies in. */
export function districtAt(plan: CityPlan, at: LngLat): District | null {
  return Object.values(plan.districts).find((d) => pointInGeom(at, d.geom)) ?? null;
}

// ── Outline ──────────────────────────────────────────────────────────────────

const outlines = new WeakMap<object, RegionGeom | null>();

/** The whole city: all its quarters as one shape (null while it has none). */
export function planOutline(plan: CityPlan): RegionGeom | null {
  if (outlines.has(plan.districts)) return outlines.get(plan.districts)!;
  const ds = Object.values(plan.districts);
  let out: RegionGeom | null = null;
  if (ds.length === 1) out = ds[0].geom;
  else if (ds.length) {
    try {
      out = toGeom(union(asGeom(ds[0].geom), ...ds.slice(1).map((d) => asGeom(d.geom))) as Ring[][]);
    } catch {
      out = { type: 'MultiPolygon', coordinates: ds.flatMap((d) => (d.geom.type === 'Polygon' ? [d.geom.coordinates] : d.geom.coordinates)) };
    }
  }
  outlines.set(plan.districts, out);
  return out;
}

/**
 * What a plan covers, [west, south, east, north]: its quarters — or, without any, its stations near
 * the city — or a few km around the city while empty. Suburban lines running far out into the
 * country are left out: the box is the city, where the plan is framed and its lines looked for.
 */
export function planBox(plan: CityPlan, city: Pick<City, 'lng' | 'lat'>): [number, number, number, number] {
  const boxes: [number, number, number, number][] = Object.values(plan.districts).map((d) => bbox(d.geom));
  const st = boxes.length ? [] : Object.values(plan.stations).filter((s) => distanceKm([s.lng, s.lat], [city.lng, city.lat]) < 25);
  if (st.length) boxes.push([Math.min(...st.map((s) => s.lng)), Math.min(...st.map((s) => s.lat)), Math.max(...st.map((s) => s.lng)), Math.max(...st.map((s) => s.lat))]);
  if (!boxes.length) {
    const dx = 0.04 / Math.max(0.3, Math.cos((city.lat * Math.PI) / 180));
    return [city.lng - dx, city.lat - 0.04, city.lng + dx, city.lat + 0.04];
  }
  return [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])), Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))];
}

/** The city whose plan covers a point (its quarters, or close to its spot while it has none), among those shown. */
export function planAt(doc: WorldDoc, at: LngLat): number | null {
  let best: number | null = null;
  let bestKm = Infinity;
  for (const [k, plan] of Object.entries(doc.cityPlans ?? {})) {
    const city = doc.cities[Number(k)];
    if (!city || plan.hidden) continue;
    const [w, s, e, n] = planBox(plan, city);
    if (at[0] < w || at[0] > e || at[1] < s || at[1] > n) continue;
    const km = distanceKm(at, [city.lng, city.lat]);
    const inside = Object.keys(plan.districts).length ? !!districtAt(plan, at) : km < 6;
    if (inside && km < bestKm) [best, bestKm] = [Number(k), km];
  }
  return best;
}

// ── Transit ──────────────────────────────────────────────────────────────────

export function addLine(cityId: number, mode: TransitMode = 'metro'): string {
  const plan = planOf(cityId);
  const lines = Object.values(plan.lines);
  const id = newId();
  let n = lines.filter((l) => l.mode === mode).length + 1;
  const names = new Set(lines.map((l) => l.name));
  while (names.has(MODES[mode].prefix + n)) n++;
  const line: TransitLine = { id, name: MODES[mode].prefix + n, color: freeColor(LINE_COLORS, lines.map((l) => l.color)), mode, stops: [] };
  put(cityId, `New line ${line.name}`, { ...plan, lines: { ...plan.lines, [id]: line } });
  return id;
}

export function updateLine(cityId: number, id: string, changes: Partial<TransitLine>, label = 'Edit line') {
  const plan = planOf(cityId);
  const l = plan.lines[id];
  if (!l) return;
  put(cityId, label, { ...plan, lines: { ...plan.lines, [id]: { ...l, ...changes } } }, `line:${cityId}:${id}:${Object.keys(changes).join(',')}`);
}

/** Shows or hides several lines at once (they stay in the plan). */
export function setLinesHidden(cityId: number, ids: string[], hidden: boolean) {
  const plan = planOf(cityId);
  const lines = { ...plan.lines };
  let n = 0;
  for (const id of ids) {
    const l = lines[id];
    if (!l || !!l.hidden === hidden) continue;
    lines[id] = { ...l, hidden: hidden || undefined };
    n++;
  }
  if (!n) return;
  const one = n === 1 ? plan.lines[ids.find((id) => lines[id] !== plan.lines[id])!].name : `${n} lines`;
  put(cityId, `${hidden ? 'Hide' : 'Show'} ${one}`, { ...plan, lines });
}

/** Drops the stations no line calls at any more. */
function prune(plan: CityPlan): CityPlan {
  const used = new Set(Object.values(plan.lines).flatMap((l) => l.stops));
  if (Object.keys(plan.stations).every((id) => used.has(id))) return plan;
  return { ...plan, stations: Object.fromEntries(Object.entries(plan.stations).filter(([id]) => used.has(id))) };
}

export function deleteLine(cityId: number, id: string) {
  const plan = planOf(cityId);
  const l = plan.lines[id];
  if (!l) return;
  const lines = { ...plan.lines };
  delete lines[id];
  put(cityId, `Remove line ${l.name}`, prune({ ...plan, lines }));
  const s = useWorld.getState();
  if (s.planSel?.city === cityId && s.planSel.kind === 'line' && s.planSel.id === id) useWorld.setState({ planSel: null });
  if (s.planEdit?.city === cityId && s.planEdit.line === id) useWorld.setState({ planEdit: null });
  undoable(`Line ${l.name} removed`);
}

export function clearLines(cityId: number) {
  const plan = planOf(cityId);
  const n = Object.keys(plan.lines).length;
  if (!n) return;
  put(cityId, 'Remove every line', { ...plan, lines: {}, stations: {} });
  undoable(`${n} line${n > 1 ? 's' : ''} removed`);
}

/** Where a stop at `at` joins the line: before its first stop when that end is the nearer one, else after its last. */
export function nearerEnd(plan: CityPlan, line: TransitLine, at: LngLat): number {
  if (line.stops.length < 2) return line.stops.length;
  const first = plan.stations[line.stops[0]];
  const last = plan.stations[line.stops[line.stops.length - 1]];
  if (!first || !last) return line.stops.length;
  return distanceKm(at, [first.lng, first.lat]) < distanceKm(at, [last.lng, last.lat]) ? 0 : line.stops.length;
}

/**
 * Adds a stop to a line: a new station at `at` (a point), or an existing station (its id) — which
 * makes it an interchange. `index` puts it between two stops; otherwise it extends the nearer end.
 * Returns the station's id.
 */
export function addStop(cityId: number, lineId: string, at: LngLat | string, opts: { index?: number; name?: string } = {}): string | null {
  const plan = planOf(cityId);
  const line = plan.lines[lineId];
  if (!line) return null;
  let stations = plan.stations;
  let sid: string;
  if (typeof at === 'string') {
    if (!stations[at] || line.stops.includes(at)) return null;
    sid = at;
  } else {
    sid = newId();
    const taken = new Set(Object.values(stations).map((s) => s.name));
    let name = opts.name?.trim() || '';
    if (!name || taken.has(name)) {
      let n = Object.keys(stations).length + 1;
      while (taken.has(`Station ${n}`)) n++;
      name = name ? `${name} ${n}` : `Station ${n}`;
    }
    stations = { ...stations, [sid]: { id: sid, name, lng: +at[0].toFixed(6), lat: +at[1].toFixed(6) } };
  }
  const s = stations[sid];
  const index = opts.index ?? nearerEnd(plan, line, [s.lng, s.lat]);
  const stops = [...line.stops.slice(0, index), sid, ...line.stops.slice(index)];
  put(cityId, `Add ${s.name} to ${line.name}`, { ...plan, stations, lines: { ...plan.lines, [lineId]: { ...line, stops } } });
  return sid;
}

export function updateStation(cityId: number, id: string, changes: Partial<Station>, label = 'Edit station', group = `station:${cityId}:${id}:${Object.keys(changes).join(',')}`) {
  const plan = planOf(cityId);
  const s = plan.stations[id];
  if (!s) return;
  put(cityId, label, { ...plan, stations: { ...plan.stations, [id]: { ...s, ...changes } } }, group);
}

/** Takes a station off one line (it disappears with its last line). */
export function removeStop(cityId: number, lineId: string, sid: string) {
  const plan = planOf(cityId);
  const line = plan.lines[lineId];
  const s = plan.stations[sid];
  if (!line || !s) return;
  put(cityId, `Remove ${s.name} from ${line.name}`, prune({ ...plan, lines: { ...plan.lines, [lineId]: { ...line, stops: line.stops.filter((x) => x !== sid) } } }));
}

/** Removes a station from every line. */
export function deleteStation(cityId: number, sid: string) {
  const plan = planOf(cityId);
  const s = plan.stations[sid];
  if (!s) return;
  const lines = Object.fromEntries(Object.entries(plan.lines).map(([id, l]) => [id, l.stops.includes(sid) ? { ...l, stops: l.stops.filter((x) => x !== sid) } : l]));
  put(cityId, `Remove ${s.name}`, prune({ ...plan, lines }));
  const sel = useWorld.getState().planSel;
  if (sel?.city === cityId && sel.kind === 'station' && sel.id === sid) useWorld.setState({ planSel: null });
}

/** A line to bring in from elsewhere (the real network): its name, look and stops in order. */
export interface LineDraft {
  name: string;
  mode: TransitMode;
  color?: string;
  /** Where it comes from (an OpenStreetMap id): the same real line is never brought in twice. */
  id?: string;
  stops: { name: string; lng: number; lat: number }[];
}

const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');

/** Whether a real line is already in the plan (brought in before, or one of the same name and kind). */
export function hasLine(plan: CityPlan, d: Pick<LineDraft, 'name' | 'mode' | 'id'>): boolean {
  return Object.values(plan.lines).some((l) => (d.id && l.src === d.id) || (l.mode === d.mode && plain(l.name) === plain(d.name)));
}

/**
 * `plan` with the given lines added. Stops of the same name close to one another are one station
 * (so lines meet in interchanges, with each other and with the lines already there); a line the
 * plan already has is left alone. `added` counts the new lines.
 */
export function withLines(plan: CityPlan, drafts: LineDraft[]): { plan: CityPlan; added: number } {
  const stations = { ...plan.stations };
  const lines = { ...plan.lines };
  const byName = new Map<string, Station[]>();
  for (const s of Object.values(stations)) byName.set(plain(s.name), [...(byName.get(plain(s.name)) ?? []), s]);
  const used = Object.values(lines).map((l) => l.color);
  let added = 0;
  for (const d of drafts) {
    if (hasLine({ ...plan, lines }, d)) continue;
    const stops: string[] = [];
    for (const p of d.stops) {
      const same = byName.get(plain(p.name)) ?? [];
      let st = same.find((s) => distanceKm([s.lng, s.lat], [p.lng, p.lat]) < 0.6);
      if (!st) {
        st = { id: newId(), name: p.name, lng: p.lng, lat: p.lat };
        stations[st.id] = st;
        byName.set(plain(p.name), [...same, st]);
      }
      if (stops[stops.length - 1] !== st.id) stops.push(st.id);
    }
    if (stops.length < 2) continue;
    const id = newId();
    const color = d.color ?? freeColor(LINE_COLORS, used);
    used.push(color);
    // A line that comes back to where it started is a circle line.
    const loop = stops.length > 3 && stops[0] === stops[stops.length - 1];
    lines[id] = { id, name: d.name, color, mode: d.mode, stops: loop ? stops.slice(0, -1) : stops, ...(loop ? { loop } : {}), ...(d.id ? { src: d.id } : {}) };
    added++;
  }
  return { plan: added ? prune({ ...plan, stations, lines }) : plan, added };
}

/** Adds lines brought in from elsewhere, as one undo step. Returns how many were new. */
export function importLines(cityId: number, drafts: LineDraft[]): number {
  const { plan, added } = withLines(planOf(cityId), drafts);
  if (added) put(cityId, `Add ${added} real line${added > 1 ? 's' : ''}`, plan);
  return added;
}

/** Where to look for the real network of a city: what its plan covers, and some 6 km around its centre at least. */
export function transitBox(cityId: number): [number, number, number, number] | null {
  const city = useWorld.getState().doc?.cities[cityId];
  if (!city) return null;
  const dx = 0.055 / Math.max(0.3, Math.cos((city.lat * Math.PI) / 180));
  const b = planBox(planOf(cityId), city);
  return [Math.min(b[0], city.lng - dx), Math.min(b[1], city.lat - 0.055), Math.max(b[2], city.lng + dx), Math.max(b[3], city.lat + 0.055)];
}

export const linesAt = (plan: CityPlan, sid: string): TransitLine[] => Object.values(plan.lines).filter((l) => l.stops.includes(sid));

/** The stretches of a line as pairs of stop indexes, with the one closing a loop. */
function stretches(line: TransitLine): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 1; i < line.stops.length; i++) out.push([i - 1, i]);
  if (line.loop && line.stops.length > 2) out.push([line.stops.length - 1, 0]);
  return out;
}

export function lineKm(plan: CityPlan, line: TransitLine): number {
  let km = 0;
  for (const [i, j] of stretches(line)) {
    const a = plan.stations[line.stops[i]];
    const b = plan.stations[line.stops[j]];
    if (a && b) km += distanceKm([a.lng, a.lat], [b.lng, b.lat]);
  }
  return km;
}

/** Usual speeds between stops, km/h. */
const SPEED: Record<TransitMode, number> = { metro: 38, tram: 24, train: 60, bus: 20 };

/** Minutes from one end of a line to the other (once round for a loop): the run, and half a minute at each stop on the way. */
export function lineMinutes(plan: CityPlan, line: TransitLine): number {
  const calls = Math.max(0, line.stops.length - (line.loop ? 0 : 2));
  return (lineKm(plan, line) / SPEED[line.mode]) * 60 + calls * 0.5;
}

/** A line's figures in a few words: "12 stops · 8.4 km · about 14 min". */
export function lineFacts(plan: CityPlan, l: TransitLine): string {
  const km = lineKm(plan, l);
  const min = Math.round(lineMinutes(plan, l));
  return [`${l.stops.length} stop${l.stops.length === 1 ? '' : 's'}`, `${km.toFixed(1)} km`, l.stops.length > 1 ? `${min >= 60 ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}` : `${min} min`}${l.loop ? ' round' : ''}` : null].filter(Boolean).join(' · ');
}

/** The lines with a station in a quarter, and how many stations it has. */
export function transitIn(plan: CityPlan, d: District): { lines: TransitLine[]; stations: number } {
  const inside = new Set(Object.values(plan.stations).filter((s) => pointInGeom([s.lng, s.lat], d.geom)).map((s) => s.id));
  return { lines: Object.values(plan.lines).filter((l) => l.stops.some((s) => inside.has(s))), stations: inside.size };
}

export function networkStats(plan: CityPlan) {
  const lines = Object.values(plan.lines);
  return { lines: lines.length, stations: Object.keys(plan.stations).length, km: lines.reduce((t, l) => t + lineKm(plan, l), 0) };
}

const WIDTH: Record<TransitMode, number> = { metro: 5, train: 5, tram: 3.5, bus: 2.5 };

/**
 * The network as map features (hidden lines left out). Each stretch between two stops is its own
 * feature; where several lines run between the same two stations they are drawn side by side
 * (`offset`, in line widths) instead of on top of one another. Every feature carries its `city`.
 */
export function transitFeatures(plan: CityPlan, city = 0): { lines: FeatureCollection<LineString>; stations: FeatureCollection<Point>; ends: FeatureCollection<Point> } {
  const shown = Object.values(plan.lines).filter((l) => !l.hidden);
  const key = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const shared = new Map<string, string[]>();
  for (const l of shown)
    for (const [i, j] of stretches(l)) {
      const k = key(l.stops[i], l.stops[j]);
      const on = shared.get(k) ?? [];
      if (!on.includes(l.id)) on.push(l.id);
      shared.set(k, on);
    }
  const lines: Feature<LineString>[] = [];
  for (const l of shown)
    for (const [i, j] of stretches(l)) {
      const [x, y] = [l.stops[i], l.stops[j]];
      // Always drawn the same way round, so "left of the line" means the same for every line on it.
      const [a, b] = x < y ? [plan.stations[x], plan.stations[y]] : [plan.stations[y], plan.stations[x]];
      if (!a || !b) continue;
      const on = shared.get(key(x, y))!;
      lines.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: [[a.lng, a.lat], [b.lng, b.lat]] },
        properties: { city, line: l.id, color: l.color, width: WIDTH[l.mode], dashed: l.mode === 'bus', offset: on.indexOf(l.id) - (on.length - 1) / 2, after: i, mode: l.mode },
      });
    }
  // Which lines call where, found once rather than by going through every line for every station.
  const calls = new Map<string, TransitLine[]>();
  for (const l of shown)
    for (const sid of new Set(l.stops)) {
      const on = calls.get(sid);
      if (on) on.push(l);
      else calls.set(sid, [l]);
    }
  const stations: Feature<Point>[] = [];
  for (const s of Object.values(plan.stations)) {
    const on = calls.get(s.id);
    if (!on) continue;
    // Bus-only stops stay small: the rail stations are what a plan is read by.
    const rail = on.some((l) => l.mode !== 'bus');
    stations.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [s.lng, s.lat] },
      properties: { city, id: s.id, name: s.name, hub: on.length > 1, rail, color: on[0].color, end: on.some((l) => l.stops[0] === s.id || l.stops[l.stops.length - 1] === s.id) },
    });
  }
  // The name of each line at its ends (once, at its first stop, for a loop), as on a network map.
  const ends: Feature<Point>[] = [];
  for (const l of shown) {
    const at = l.loop || l.stops.length < 2 ? l.stops.slice(0, 1) : [l.stops[0], l.stops[l.stops.length - 1]];
    for (const sid of new Set(at)) {
      const s = plan.stations[sid];
      if (s) ends.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [s.lng, s.lat] }, properties: { city, id: `${l.id}:${sid}`, name: l.name, color: l.color, line: l.id, bus: l.mode === 'bus' } });
    }
  }
  return { lines: { type: 'FeatureCollection', features: lines }, stations: { type: 'FeatureCollection', features: stations }, ends: { type: 'FeatureCollection', features: ends } };
}

// ── Building a plan from the real city ───────────────────────────────────────

/** Says how a plan was started, for the toast. */
export function startedToast(cityId: number, n: number) {
  if (n) undoable(`${cityName(cityId)}: ${n} quarter${n > 1 ? 's' : ''} from the real city`);
  else toast(`No quarters known around ${cityName(cityId)}: grow it town by town, or draw them`, 'error');
}
