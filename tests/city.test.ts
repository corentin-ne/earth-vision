import { beforeEach, describe, expect, it } from 'vitest';
import type { Polygon } from 'geojson';
import { strFromU8, strToU8, zipSync } from 'fflate';
import type { WorldBundle } from '../src/types';
import { useWorld, loadWorld, undo, redo, deleteCity, currentBundle, select } from '../src/world/store';
import {
  addDistrict,
  addLine,
  addStop,
  createPlan,
  commonUnit,
  deleteDistrict,
  deleteLine,
  deleteStation,
  districtsPop,
  fromArea,
  hasLine,
  hasPlan,
  leadingNumber,
  lineKm,
  numberDistricts,
  planAt,
  planBox,
  planOf,
  planOutline,
  removePlan,
  removeStop,
  ringGeom,
  setLinesHidden,
  setPlanHidden,
  sharePopulation,
  shortName,
  sortedDistricts,
  toggleArea,
  transitFeatures,
  importLines,
  addDistricts,
  clearDistricts,
  clearLines,
  densityColors,
  lineMinutes,
  transitIn,
  updateLine,
  updateDistrict,
  updateStation,
  withLines,
} from '../src/world/city';
import { coreTown, offeredAreas, planBack, startingAreas, stopEditing, usePlanUi } from '../src/world/planActions';
import { migrateDoc } from '../src/world/migrate';
import { FINEST, MAIN, shownAreas, parseRoutes, joinRings, parseOverpass, relationGeom, simplify, townOf, townQuery, transitQuery, type Candidate } from '../src/io/osm';
import { exportAmap, importAmap, unzipAmap } from '../src/io/amap';
import { pointInGeom } from '../src/geo/engine';

/** A small square around a point near Bordeaux, `s` degrees wide. */
const sq = (x: number, y: number, s = 0.02): Polygon => ({ type: 'Polygon', coordinates: [[[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]]] });
const X = -0.58;
const Y = 44.84;
const CITY = 0;

function world(): WorldBundle {
  return {
    doc: {
      meta: { id: 't', title: 'T', created: 0, modified: 0, source: 'blank' },
      settings: { stats: [{ key: 'Population', scale: true }], fields: [], palette: ['#ff0000'] },
      countries: { FRA: { cid: 'FRA', name: 'France', color: '#ff0000', stats: {}, fields: {} } },
      regions: { 0: { id: 0, name: 'Gironde', cid: 'FRA', area: 10000, cx: X, cy: Y } },
      cities: { [CITY]: { id: CITY, name: 'Bordeaux', lng: X + 0.01, lat: Y + 0.01, capital: false, pop: 1_200_000 } },
      water: [],
      alliances: [],
    },
    geoms: { 0: sq(X - 1, Y - 1, 2) },
    flags: {},
  };
}

const plan = () => planOf(CITY);
const names = () => sortedDistricts(plan()).map((d) => d.name);
const area = (id: string, level: number, x: number, y: number, s: number, name = id): Candidate => ({ id, name, level, geom: sq(x, y, s), area: s * s * 8000 });

describe('city districts', () => {
  beforeEach(() => loadWorld(world()));

  it('adds districts side by side and undoes them', () => {
    const a = addDistrict(CITY, sq(X, Y), { name: 'Centre' })!;
    const b = addDistrict(CITY, sq(X + 0.02, Y), { name: 'Bastide' })!;
    expect(names()).toEqual(['Bastide', 'Centre']);
    // Neighbours that only share a border are left exactly as they were.
    expect(plan().districts[a].geom).toEqual(sq(X, Y));
    expect(plan().districts[a].area).toBeGreaterThan(3);
    expect(plan().districts[a].color).not.toBe(plan().districts[b].color);
    undo();
    expect(names()).toEqual(['Centre']);
    redo();
    expect(names()).toEqual(['Bastide', 'Centre']);
  });

  it('a district drawn over another takes its ground from it', () => {
    const big = addDistrict(CITY, sq(X, Y, 0.04), { name: 'Bordeaux Maritime', pop: 40_000 })!;
    const before = plan().districts[big].area;
    // Bassins à flot, carved out of a corner of it.
    const id = addDistrict(CITY, sq(X, Y, 0.02), { name: 'Bassins à flot', num: 7 })!;
    const rest = plan().districts[big];
    const mine = plan().districts[id];
    expect(mine.num).toBe(7);
    expect(rest.area + mine.area).toBeCloseTo(before, 3);
    expect(rest.area / before).toBeCloseTo(0.75, 2);
    // Its people come with the ground.
    expect(rest.pop! / 30_000).toBeCloseTo(1, 3);
    expect(rest.pop! + mine.pop!).toBe(40_000);
    expect(pointInGeom([X + 0.01, Y + 0.01], rest.geom)).toBe(false);
    expect(pointInGeom([X + 0.03, Y + 0.03], rest.geom)).toBe(true);
    // A district entirely covered disappears.
    addDistrict(CITY, sq(X - 0.01, Y - 0.01, 0.1), { name: 'Everything' });
    expect(names()).toEqual(['Everything']);
  });

  it('turns clicked points into a shape', () => {
    const g = ringGeom([[X, Y], [X + 0.02, Y], [X + 0.02, Y + 0.02], [X, Y + 0.02]])!;
    expect(pointInGeom([X + 0.01, Y + 0.01], g)).toBe(true);
    expect(ringGeom([[X, Y], [X + 0.02, Y]])).toBeNull();
  });

  it('shares the city population exactly, by area then in proportion', () => {
    const a = addDistrict(CITY, sq(X, Y, 0.02), { name: 'Small' })!;
    const b = addDistrict(CITY, sq(X + 0.02, Y, 0.04), { name: 'Big' })!;
    sharePopulation(CITY, 1_200_000);
    expect(districtsPop(plan())).toBe(1_200_000);
    expect(plan().districts[b].pop! / plan().districts[a].pop!).toBeCloseTo(4, 1);
    // Once they have figures, a new total keeps each one's share.
    updateDistrict(CITY, a, { pop: 300_000 });
    updateDistrict(CITY, b, { pop: 100_000 });
    sharePopulation(CITY, 1_000_001);
    expect(districtsPop(plan())).toBe(1_000_001);
    expect(plan().districts[a].pop).toBe(750_001);
    expect(plan().districts[b].pop).toBe(250_000);
    // A district without a figure counts for its area, at the density of the others.
    const c = addDistrict(CITY, sq(X + 0.06, Y, 0.02), { name: 'New' })!;
    sharePopulation(CITY, 2_000_000);
    expect(districtsPop(plan())).toBe(2_000_000);
    expect(plan().districts[c].pop).toBeGreaterThan(100_000);
    expect(plan().districts[a].pop! / plan().districts[b].pop!).toBeCloseTo(3, 2);
  });

  it('numbers districts from the centre outwards', () => {
    addDistrict(CITY, sq(X + 0.06, Y), { name: 'Far' });
    addDistrict(CITY, sq(X, Y), { name: 'Centre' });
    addDistrict(CITY, sq(X + 0.03, Y), { name: 'Near' });
    numberDistricts(CITY);
    expect(sortedDistricts(plan()).map((d) => `${d.num} ${d.name}`)).toEqual(['1 Centre', '2 Near', '3 Far']);
  });

  it('adds many districts, or removes them all, in one undo step', () => {
    const n = addDistricts(CITY, [0, 1, 2].map((i) => ({ geom: sq(X + i * 0.02, Y), props: { name: `D${i}`, pop: 1000 * (i + 1) } })));
    expect(n).toBe(3);
    expect(names()).toEqual(['D0', 'D1', 'D2']);
    clearDistricts(CITY);
    expect(names()).toEqual([]);
    undo();
    expect(names()).toEqual(['D0', 'D1', 'D2']);
    undo();
    expect(names()).toEqual([]);
  });

  it('colours districts by density, leaving out those without people', () => {
    const a = addDistrict(CITY, sq(X, Y), { name: 'Dense', pop: 90_000 })!;
    const b = addDistrict(CITY, sq(X + 0.02, Y), { name: 'Sparse', pop: 1_000 })!;
    const c = addDistrict(CITY, sq(X + 0.04, Y), { name: 'Empty' })!;
    const d = densityColors(plan())!;
    expect(d.colors[a]).not.toBe(d.colors[b]);
    expect(d.colors[c]).toBeUndefined();
    expect(d.max / d.min).toBeCloseTo(90, 0);
    clearDistricts(CITY);
    expect(densityColors(plan())).toBeNull();
  });

  it('forgets the plan with the city, and brings it back on undo', () => {
    const a = addDistrict(CITY, sq(X, Y), { name: 'A' })!;
    deleteDistrict(CITY, a);
    expect(names()).toEqual([]);
    undo();
    deleteCity(CITY);
    expect(useWorld.getState().doc!.cityPlans?.[CITY]).toBeUndefined();
    undo();
    expect(names()).toEqual(['A']);
  });
});

describe('city transit', () => {
  beforeEach(() => loadWorld(world()));

  it('grows a line from the nearer end and inserts stops on it', () => {
    const l = addLine(CITY);
    expect(plan().lines[l].name).toBe('M1');
    const a = addStop(CITY, l, [X, Y], { name: 'Quinconces' })!;
    const b = addStop(CITY, l, [X + 0.02, Y])!;
    // Beyond the first stop: it becomes the new start. Beyond the last: the new end.
    const before = addStop(CITY, l, [X - 0.02, Y])!;
    const after = addStop(CITY, l, [X + 0.04, Y])!;
    expect(plan().lines[l].stops).toEqual([before, a, b, after]);
    const mid = addStop(CITY, l, [X + 0.01, Y], { index: 2 })!;
    expect(plan().lines[l].stops).toEqual([before, a, mid, b, after]);
    expect(plan().stations[a].name).toBe('Quinconces');
    expect(new Set(Object.values(plan().stations).map((s) => s.name)).size).toBe(5);
    expect(lineKm(plan(), plan().lines[l])).toBeCloseTo(4.73, 1);
    undo();
    expect(plan().lines[l].stops).toEqual([before, a, b, after]);
  });

  it('shares stations between lines and drops the orphans', () => {
    const m1 = addLine(CITY);
    const m2 = addLine(CITY, 'tram');
    expect(plan().lines[m2].name).toBe('T1');
    expect(plan().lines[m2].color).not.toBe(plan().lines[m1].color);
    const a = addStop(CITY, m1, [X, Y])!;
    const b = addStop(CITY, m1, [X + 0.02, Y])!;
    const c = addStop(CITY, m2, [X, Y + 0.02])!;
    // An existing station joins the other line: an interchange, not a copy.
    expect(addStop(CITY, m2, a)).toBe(a);
    expect(addStop(CITY, m2, a)).toBeNull();
    expect(Object.keys(plan().stations)).toHaveLength(3);
    const f = transitFeatures(plan());
    expect(f.stations.features.find((s) => s.properties!.id === a)!.properties!.hub).toBe(true);
    expect(f.stations.features.find((s) => s.properties!.id === b)!.properties!.hub).toBe(false);

    removeStop(CITY, m1, a);
    expect(plan().stations[a]).toBeDefined();
    deleteLine(CITY, m2);
    expect(Object.keys(plan().stations)).toEqual([b]);
    undo();
    expect(Object.keys(plan().stations).sort()).toEqual([a, b, c].sort());
    deleteStation(CITY, a);
    expect(plan().lines[m2].stops).toEqual([c]);
  });

  it('draws lines that share a stretch side by side', () => {
    const m1 = addLine(CITY);
    const m2 = addLine(CITY);
    const a = addStop(CITY, m1, [X, Y])!;
    const b = addStop(CITY, m1, [X + 0.02, Y])!;
    addStop(CITY, m1, [X + 0.04, Y]);
    // The second line runs the shared stretch the other way round.
    addStop(CITY, m2, b);
    addStop(CITY, m2, a, { index: 1 });
    const f = transitFeatures(plan()).lines.features;
    const shared = f.filter((x) => JSON.stringify(x.geometry.coordinates) === JSON.stringify(f.find((y) => y.properties!.line === m2)!.geometry.coordinates));
    expect(shared).toHaveLength(2);
    expect(shared.map((x) => x.properties!.offset).sort()).toEqual([-0.5, 0.5]);
    expect(f.filter((x) => x.properties!.line === m1 && x.properties!.offset === 0)).toHaveLength(1);
  });

  it('closes a circle line, and tells how long the ride is', () => {
    const l = addLine(CITY);
    const a = addStop(CITY, l, [X, Y])!;
    addStop(CITY, l, [X + 0.02, Y]);
    const c = addStop(CITY, l, [X + 0.02, Y + 0.02])!;
    const open = lineKm(plan(), plan().lines[l]);
    expect(transitFeatures(plan()).lines.features).toHaveLength(2);
    expect(transitFeatures(plan()).ends.features.map((f) => f.properties!.id).sort()).toEqual([`${l}:${a}`, `${l}:${c}`].sort());
    // A metro at 38 km/h, half a minute at the one stop on the way.
    expect(lineMinutes(plan(), plan().lines[l])).toBeCloseTo((open / 38) * 60 + 0.5, 5);
    updateLine(CITY, l, { loop: true });
    expect(transitFeatures(plan()).lines.features).toHaveLength(3);
    expect(transitFeatures(plan()).ends.features).toHaveLength(1);
    expect(lineKm(plan(), plan().lines[l])).toBeGreaterThan(open * 1.5);
    // Which district it serves.
    const d = addDistrict(CITY, sq(X - 0.005, Y - 0.005, 0.01), { name: 'Centre' })!;
    expect(transitIn(plan(), plan().districts[d])).toMatchObject({ stations: 1, lines: [{ id: l }] });
    const far = addDistrict(CITY, sq(X + 0.1, Y, 0.01), { name: 'Far' })!;
    expect(transitIn(plan(), plan().districts[far])).toEqual({ lines: [], stations: 0 });
  });

  it('removes the whole network at once', () => {
    const l = addLine(CITY);
    addStop(CITY, l, [X, Y]);
    addStop(CITY, l, [X + 0.02, Y]);
    clearLines(CITY);
    expect(plan().lines).toEqual({});
    expect(plan().stations).toEqual({});
    undo();
    expect(plan().lines[l].stops).toHaveLength(2);
  });

  it('moves a station in one undo step', () => {
    const l = addLine(CITY);
    const a = addStop(CITY, l, [X, Y])!;
    for (let i = 1; i <= 5; i++) updateStation(CITY, a, { lng: X + i * 0.001, lat: Y }, 'Move station', 'move:1');
    expect(plan().stations[a].lng).toBeCloseTo(X + 0.005, 6);
    undo();
    expect(plan().stations[a].lng).toBe(X);
  });
});

describe('real rail network', () => {
  beforeEach(() => loadWorld(world()));
  const node = (id: number, name: string, dx: number, dy = 0) => ({ type: 'node', id, lon: X + dx, lat: Y + dy, tags: { name } });
  const route = (id: number, tags: Record<string, string>, stops: number[], role = 'stop') => ({
    type: 'relation',
    id,
    tags: { type: 'route', ...tags },
    members: [{ type: 'way', ref: 1, role: '' }, ...stops.map((ref) => ({ type: 'node', ref, role }))],
  });
  const answer = {
    elements: [
      node(1, 'Quinconces', 0),
      node(2, 'Hôtel de Ville', 0.01),
      node(3, 'Gare', 0.02),
      // The other platform of the same station, a few metres away.
      node(4, 'Hôtel de Ville', 0.0101, 0.0001),
      node(5, 'Mériadeck', 0.01, 0.01),
      route(10, { route: 'tram', ref: 'A', colour: '#81197f' }, [1, 2, 3]),
      // The way back, and a short working: one line all the same.
      route(11, { route: 'tram', ref: 'A' }, [3, 2, 1]),
      route(12, { route: 'tram', ref: 'A' }, [1, 2]),
      route(13, { route: 'subway', ref: '1' }, [5, 4], 'platform'),
      route(14, { route: 'bus', ref: '9' }, [1, 2]),
      route(15, { route: 'train', name: 'RER C' }, [3]),
    ],
  };

  it('reads metros, trams and buses once each, with their stops in order', () => {
    const lines = parseRoutes(answer);
    // Rail first, then buses; a "line" with a single stop is no line.
    expect(lines.map((l) => `${l.mode} ${l.name}`)).toEqual(['metro 1', 'tram A', 'bus 9']);
    expect(lines[1].route).toBe('Quinconces → Gare');
    expect(lines[1].color).toBe('#81197F');
    expect(lines[1].stops.map((s) => s.name)).toEqual(['Quinconces', 'Hôtel de Ville', 'Gare']);
    expect(lines[0].stops.map((s) => s.name)).toEqual(['Mériadeck', 'Hôtel de Ville']);
  });

  it('brings them in as one undo step, meeting in interchanges', () => {
    const mine = addLine(CITY);
    const gare = addStop(CITY, mine, [X + 0.02, Y], { name: 'Gare' })!;
    addStop(CITY, mine, [X + 0.03, Y]);
    const rail = parseRoutes(answer).filter((l) => l.mode !== 'bus');
    expect(importLines(CITY, rail)).toBe(2);
    const p = plan();
    const tram = Object.values(p.lines).find((l) => l.name === 'A')!;
    const metro = Object.values(p.lines).find((l) => l.name === '1')!;
    // The existing Gare is reused; both platforms of Hôtel de Ville are one station.
    expect(tram.stops[2]).toBe(gare);
    expect(metro.stops[1]).toBe(tram.stops[1]);
    expect(Object.keys(p.stations)).toHaveLength(5);
    expect(metro.color).not.toBe(p.lines[mine].color);
    // Importing again adds nothing; each line remembers where it came from.
    expect(importLines(CITY, rail)).toBe(0);
    expect(tram.src).toBe('r10');
    expect(hasLine(p, { name: 'a', mode: 'tram' })).toBe(true);
    expect(hasLine(p, { name: 'A', mode: 'metro' })).toBe(false);
    undo();
    expect(Object.keys(plan().lines)).toEqual([mine]);
  });
});

describe('city plans on the world map', () => {
  beforeEach(() => loadWorld(world()));

  it('is made for the cities that ask for one, and taken away in one undo step', () => {
    expect(hasPlan(CITY)).toBe(false);
    expect(createPlan(CITY)).toBe(true);
    expect(createPlan(CITY)).toBe(false);
    expect(hasPlan(CITY)).toBe(true);
    addDistrict(CITY, sq(X, Y), { name: 'Centre' });
    removePlan(CITY);
    expect(hasPlan(CITY)).toBe(false);
    // The toast says it, with the way back.
    const t = useWorld.getState().toast!;
    expect(t.action?.label).toBe('Undo');
    t.action!.run();
    expect(names()).toEqual(['Centre']);
  });

  it('tells which plan is under a spot, leaving out hidden ones', () => {
    createPlan(CITY);
    const doc = () => useWorld.getState().doc!;
    // While empty: a few km around the city.
    expect(planAt(doc(), [X + 0.01, Y + 0.01])).toBe(CITY);
    expect(planAt(doc(), [X + 1, Y])).toBeNull();
    addDistrict(CITY, sq(X, Y), { name: 'A' });
    addDistrict(CITY, sq(X + 0.02, Y), { name: 'B' });
    expect(planAt(doc(), [X + 0.03, Y + 0.01])).toBe(CITY);
    expect(planAt(doc(), [X - 0.01, Y + 0.01])).toBeNull();
    // The outline is the quarters as one shape, and the box is theirs: a suburban line running
    // far out does not stretch it.
    const out = planOutline(plan())!;
    expect(pointInGeom([X + 0.019, Y + 0.01], out) && pointInGeom([X + 0.021, Y + 0.01], out)).toBe(true);
    const l = addLine(CITY);
    addStop(CITY, l, [X + 0.1, Y]);
    addStop(CITY, l, [X + 0.9, Y]);
    expect(planBox(plan(), doc().cities[CITY])[2]).toBeCloseTo(X + 0.04, 6);
    // Without quarters, the stations near the city make the box.
    clearDistricts(CITY);
    expect(planBox(plan(), doc().cities[CITY])[2]).toBeCloseTo(X + 0.1, 6);
    undo();
    setPlanHidden(CITY, true);
    expect(planAt(doc(), [X + 0.03, Y + 0.01])).toBeNull();
    undo();
    expect(planAt(doc(), [X + 0.03, Y + 0.01])).toBe(CITY);
  });

  it('hides lines without losing them, many at once in one undo step', () => {
    const a = addLine(CITY);
    const b = addLine(CITY, 'tram');
    for (const l of [a, b]) {
      addStop(CITY, l, [X, Y + (l === a ? 0 : 0.01)]);
      addStop(CITY, l, [X + 0.02, Y + (l === a ? 0 : 0.01)]);
    }
    setLinesHidden(CITY, [a, b], true);
    expect(Object.values(plan().lines).every((l) => l.hidden)).toBe(true);
    // Hidden lines are not drawn, and their stations go with them.
    const f = transitFeatures(plan(), CITY);
    expect(f.lines.features).toHaveLength(0);
    expect(f.stations.features).toHaveLength(0);
    undo();
    expect(transitFeatures(plan(), 7).lines.features.map((x) => x.properties!.city)).toEqual([7, 7]);
    setLinesHidden(CITY, [b], true);
    expect(new Set(transitFeatures(plan()).lines.features.map((x) => x.properties!.line))).toEqual(new Set([a]));
  });

  it('brings in a circle line as a loop, and the same real line only once', () => {
    const stop = (name: string, dx: number, dy = 0) => ({ name, lng: X + dx, lat: Y + dy });
    const ring = { id: 'r5', name: '2', mode: 'metro' as const, stops: [stop('A', 0), stop('B', 0.02), stop('C', 0.02, 0.02), stop('D', 0, 0.02), stop('A', 0)] };
    const { plan: p, added } = withLines(plan(), [ring, { ...ring, name: 'Two' }]);
    expect(added).toBe(1);
    const l = Object.values(p.lines)[0];
    expect(l).toMatchObject({ loop: true, src: 'r5' });
    expect(l.stops).toHaveLength(4);
  });

  it('puts down the work on Esc or back, then lets go of the picked part', () => {
    createPlan(CITY);
    useWorld.setState({ planEdit: { city: CITY, mode: 'draw' } });
    expect(planBack()).toBe(true);
    expect(useWorld.getState().planEdit).toBeNull();
    // Back on the plan's page, where the work started.
    expect(useWorld.getState().selection.city).toBe(CITY);
    expect(useWorld.getState().detailsOpen).toBe(true);
    useWorld.setState({ planSel: { city: CITY, kind: 'district', id: 'x' } });
    expect(planBack()).toBe(true);
    expect(useWorld.getState().planSel).toBeNull();
    expect(planBack()).toBe(false);
    stopEditing();
    // Picking something else on the map lets go of the plan's part.
    useWorld.setState({ planSel: { city: CITY, kind: 'line', id: 'y' } });
    select({ cid: 'FRA' });
    expect(useWorld.getState().planSel).toBeNull();
  });

  it('travels in the .map file, and only for cities that still exist', async () => {
    const d = addDistrict(CITY, sq(X, Y), { name: 'Bassins à flot', num: 7, pop: 12_000 })!;
    const l = addLine(CITY);
    addStop(CITY, l, [X, Y], { name: 'Cité du Vin' });
    addStop(CITY, l, [X + 0.02, Y]);
    setLinesHidden(CITY, [l], true);
    const again = importAmap(await exportAmap(currentBundle()), 'city.map');
    const p = again.doc.cityPlans![CITY];
    expect(p.districts[d]).toMatchObject({ name: 'Bassins à flot', num: 7, pop: 12_000 });
    expect(p.districts[d].geom).toEqual(sq(X, Y));
    expect(p.lines[l]).toMatchObject({ hidden: true });
    expect(p.lines[l].stops).toHaveLength(2);
    expect(Object.values(p.stations).map((s) => s.name)).toContain('Cité du Vin');
    // An empty plan is still a plan: the city was given one.
    loadWorld(world());
    createPlan(CITY);
    expect(importAmap(await exportAmap(currentBundle()), 'city.map').doc.cityPlans?.[CITY]).toEqual({ districts: {}, stations: {}, lines: {} });
    // A world without plans writes none.
    loadWorld(world());
    expect(importAmap(await exportAmap(currentBundle()), 'city.map').doc.cityPlans).toBeUndefined();
  });
});

describe('saves from before city plans moved to the map', () => {
  const old = () => {
    const b = world();
    const plans = { [CITY]: { districts: { a: { id: 'a', name: 'Old', color: '#fff', geom: sq(X, Y), area: 3 } }, stations: {}, lines: {} } };
    return { ...b, doc: { ...b.doc, plans, notes: 'kept' } as WorldBundle['doc'] };
  };

  it('drop the old city views and keep everything else', () => {
    const b = old();
    const doc = migrateDoc(b.doc);
    expect('plans' in doc).toBe(false);
    expect(doc.cityPlans).toBeUndefined();
    const { plans: _gone, ...rest } = b.doc as WorldBundle['doc'] & { plans?: unknown };
    expect(doc).toEqual(rest);
    // A world without old plans is passed through as it is.
    const fresh = world().doc;
    expect(migrateDoc(fresh)).toBe(fresh);
  });

  it('open without them, whether loaded or read from a .map file', async () => {
    loadWorld(old());
    const doc = useWorld.getState().doc!;
    expect('plans' in doc).toBe(false);
    expect(doc.cities[CITY].name).toBe('Bordeaux');
    expect(Object.keys(doc.regions)).toEqual(['0']);
    // A .map file written by 2.32 kept the plans under `plans` in its sidecar.
    createPlan(CITY);
    const files = unzipAmap(await exportAmap(currentBundle()));
    const side = JSON.parse(strFromU8(files['earth_vision.json']));
    side.plans = side.cityPlans;
    delete side.cityPlans;
    files['earth_vision.json'] = strToU8(JSON.stringify(side));
    const read = importAmap(zipSync(files), 'old.map');
    expect(read.doc.cityPlans).toBeUndefined();
    expect('plans' in read.doc).toBe(false);
    expect(read.doc.cities[CITY].name).toBe('Bordeaux');
  });
});

describe('growing a city from the real towns around it', () => {
  beforeEach(() => {
    loadWorld(world());
    usePlanUi.setState({ areas: {}, level: MAIN });
  });
  // A town with two arrondissements and quarters inside, and a neighbouring town.
  const areas = [
    area('paris', 8, 0, 0, 4, 'Paris'),
    area('p1', 9, 0, 0, 2, 'Paris 1er Arrondissement'),
    area('p2', 9, 2, 0, 2, 'Paris 2e Arrondissement'),
    area('halles', 10, 0, 0, 1, 'Les Halles'),
    area('montreuil', 8, 4, 0, 2, 'Montreuil'),
  ];

  it('starts with the quarters of the town the city stands in', () => {
    expect(coreTown(areas, [1, 1])?.id).toBe('paris');
    expect(startingAreas(areas, [1, 1]).map((a) => a.id).sort()).toEqual(['p1', 'p2']);
    // A town without arrondissements starts whole.
    expect(startingAreas([areas[0], areas[4]], [1, 1]).map((a) => a.id)).toEqual(['paris']);
    // Nowhere known as a town: whatever lies under the spot.
    expect(coreTown([areas[3]], [0.5, 0.5])).toBeNull();
    expect(startingAreas([areas[3]], [0.5, 0.5], FINEST).map((a) => a.id)).toEqual(['halles']);
  });

  it('names real quarters as they are called in the city', () => {
    expect(shortName('Paris 17e Arrondissement', 'Paris')).toBe('17e Arrondissement');
    expect(shortName('London Borough of Camden', 'London')).toBe('Camden');
    expect(shortName('Parisis', 'Paris')).toBe('Parisis');
    expect(shortName('Paris', 'Paris')).toBe('Paris');
    expect(leadingNumber('17e Arrondissement')).toBe(17);
    expect(leadingNumber('3. Bezirk')).toBe(3);
    expect(leadingNumber('1900 Club')).toBeUndefined();
    expect(leadingNumber('Mitte')).toBeUndefined();
    expect(fromArea(areas[1], 'Paris')).toMatchObject({ name: '1er Arrondissement', num: 1, src: 'p1', level: 9 });
    expect(commonUnit(['1er Arrondissement', '2e Arrondissement', 'Bois'])).toBe('Arrondissement');
    expect(commonUnit(['Mitte', 'Pankow'])).toBeUndefined();
  });

  it('takes a town in with a tap, and out with another', () => {
    usePlanUi.setState({ areas: { [CITY]: areas } });
    expect(offeredAreas(CITY).map((a) => a.id).sort()).toEqual(['montreuil', 'p1', 'p2']);
    expect(toggleArea(CITY, areas[4])).toBe('added');
    expect(names()).toEqual(['Montreuil']);
    expect(plan().districts[Object.keys(plan().districts)[0]]).toMatchObject({ src: 'montreuil', level: 8 });
    expect(offeredAreas(CITY).map((a) => a.id).sort()).toEqual(['p1', 'p2']);
    expect(toggleArea(CITY, areas[4])).toBe('removed');
    expect(names()).toEqual([]);
    // An area whose middle a quarter already covers is not offered again.
    addDistrict(CITY, sq(-0.5, -0.5, 3), { name: 'Drawn' });
    expect(offeredAreas(CITY).map((a) => a.id).sort()).toEqual(['montreuil', 'p2']);
  });

  it('brings the people of a town taken in into the city, and lets them go with it', () => {
    const city = () => useWorld.getState().doc!.cities[CITY];
    const vincennes = { ...area('vincennes', 8, 4, 2, 1, 'Vincennes'), pop: 50_000 };
    // The quarters the plan started with are the city's own: they change nothing.
    addDistricts(CITY, [{ geom: sq(0, 0, 2), props: { name: 'Centre', pop: 400_000 } }]);
    expect(city().pop).toBe(1_200_000);
    expect(toggleArea(CITY, vincennes)).toBe('added');
    expect(city().pop).toBe(1_250_000);
    const id = Object.values(plan().districts).find((d) => d.src === 'vincennes')!.id;
    expect(plan().districts[id]).toMatchObject({ pop: 50_000, joined: 50_000 });
    // One step: undone, the town and its people leave together.
    undo();
    expect(city().pop).toBe(1_200_000);
    expect(names()).toEqual(['Centre']);
    redo();
    expect(city().pop).toBe(1_250_000);
    // Tapped out (or removed from its card), it takes them back.
    expect(toggleArea(CITY, vincennes)).toBe('removed');
    expect(city().pop).toBe(1_200_000);
    deleteDistrict(CITY, Object.keys(plan().districts)[0]);
    expect(city().pop).toBe(1_200_000);
    // A town without a known population joins all the same.
    expect(toggleArea(CITY, area('nowhere', 8, 6, 2, 1))).toBe('added');
    expect(city().pop).toBe(1_200_000);
  });

  it('asks for the rail lines and the buses apart', () => {
    const rail = transitQuery([X, Y, X + 0.1, Y + 0.1], 'rail');
    expect(rail).toContain('subway|tram|light_rail|monorail');
    expect(rail).toContain('RER');
    expect(rail).not.toContain('bus');
    const bus = transitQuery([X, Y, X + 0.1, Y + 0.1], 'bus');
    expect(bus).toContain('bus|trolleybus');
    expect(bus).not.toContain('subway');
  });
});

describe('real districts from OpenStreetMap', () => {
  const way = (pts: [number, number][], role = 'outer') => ({ type: 'way', role, geometry: pts.map(([lon, lat]) => ({ lon, lat })) });

  it('joins ways into rings whatever their order and direction', () => {
    const rings = joinRings([
      [[0, 0], [1, 0]],
      [[1, 1], [1, 0]],
      [[1, 1], [0, 1], [0, 0]],
      [[5, 5], [6, 5]],
    ]);
    expect(rings).toHaveLength(1);
    expect(rings[0][0]).toEqual(rings[0][rings[0].length - 1]);
    expect(rings[0]).toHaveLength(5);
  });

  it('simplifies a shared border the same way for both neighbours', () => {
    // A wiggly border between two areas, listed in opposite directions.
    const border: [number, number][] = Array.from({ length: 40 }, (_, i) => [X + 0.02 + Math.sin(i) * 1e-4, Y + i * 0.0005]);
    const top = border[border.length - 1];
    const left = { type: 'relation', id: 1, tags: { admin_level: '10', name: 'Left' }, members: [way(border), way([top, [X, top[1]], [X, Y], border[0]])] };
    const right = { type: 'relation', id: 2, tags: { admin_level: '10', name: 'Right', population: '2500' }, members: [way([...border].reverse()), way([border[0], [X + 0.04, Y], [X + 0.04, top[1]], top])] };
    const a = relationGeom(left)! as Polygon;
    const b = relationGeom(right)! as Polygon;
    const pts = (g: Polygon) => new Set(g.coordinates[0].map((p) => p.join(',')));
    const shared = [...pts(a)].filter((p) => pts(b).has(p));
    expect(shared.length).toBeGreaterThan(2);
    expect(shared.length).toBeLessThan(40);
    expect(simplify([[0, 0], [1, 1e-7], [2, 0]], 1e-5)).toEqual([[0, 0], [2, 0]]);

    const found = parseOverpass({ elements: [left, right, { type: 'relation', id: 3, tags: { admin_level: '8' }, members: [] }] });
    expect(found.map((c) => c.name)).toEqual(['Left', 'Right']);
    expect(found[1]).toMatchObject({ id: 'r2', level: 10, pop: 2500 });
    expect(found[0].area).toBeGreaterThan(1);

    // Added one after the other, neither bites into its neighbour.
    loadWorld(world());
    const l = addDistrict(CITY, found[0].geom, { name: 'Left', src: found[0].id })!;
    addDistrict(CITY, found[1].geom, { name: 'Right', src: found[1].id });
    expect(plan().districts[l].geom).toEqual(found[0].geom);
  });

  it('asks only for the town, its quarters and its neighbours', () => {
    const rel = (id: number, level: string) => ({ type: 'relation', id, tags: { admin_level: level } });
    // Around a point in Paris: the country down to a quarter. The town is the commune, not its arrondissement.
    const town = townOf([rel(1, '2'), rel(2, '4'), rel(3, '6'), rel(7444, '8'), rel(5, '9'), rel(6, '10')])!;
    expect(town).toEqual({ id: 7444, level: 8 });
    const q = townQuery(town);
    expect(q).toContain('rel(7444)->.t;');
    expect(q).toContain('["admin_level"="8"]');
    expect(q).toContain('"^(9|10)$"');
    // A city-state like Berlin (level 4): its boroughs and localities, whatever their levels.
    expect(townQuery(townOf([rel(1, '2'), rel(62422, '4'), rel(9, '9')])!)).toContain('"^(5|6|7|8|9|10)$"');
    expect(townOf([rel(1, '2'), rel(9, '10')])).toBeNull();
    // Growing past the first ring asks for a town's neighbours only, not its quarters again.
    const more = townQuery(town, false);
    expect(more).toContain('["admin_level"="8"]');
    expect(more).not.toContain('map_to_area');
  });

  it('offers arrondissements and neighbouring towns before the quarters inside them', () => {
    const areas = [
      area('Paris', 8, 0, 0, 4),
      area('1er', 9, 0, 0, 2),
      area('2e', 9, 2, 0, 2),
      area('Halles', 10, 0, 0, 1),
      area('Palais-Royal', 10, 1, 0, 1),
      area('Montreuil', 8, 4, 0, 2),
    ];
    const ids = (level: number) => shownAreas(areas, level).map((a) => a.id).sort();
    expect(ids(MAIN)).toEqual(['1er', '2e', 'Montreuil']);
    expect(ids(FINEST)).toEqual(['2e', 'Halles', 'Montreuil', 'Palais-Royal']);
    expect(ids(8)).toEqual(['Montreuil', 'Paris']);
  });

  it('keeps holes and drops what is too big to be a district', () => {
    const outer = way([[X, Y], [X + 0.1, Y], [X + 0.1, Y + 0.1], [X, Y + 0.1], [X, Y]]);
    const inner = way([[X + 0.04, Y + 0.04], [X + 0.06, Y + 0.04], [X + 0.06, Y + 0.06], [X + 0.04, Y + 0.06], [X + 0.04, Y + 0.04]], 'inner');
    const g = relationGeom({ type: 'relation', id: 1, members: [outer, inner] })!;
    expect(g.type).toBe('Polygon');
    expect((g as Polygon).coordinates).toHaveLength(2);
    const huge = { type: 'relation', id: 9, tags: { admin_level: '6', name: 'County' }, members: [way([[0, 40], [2, 40], [2, 42], [0, 42], [0, 40]])] };
    expect(parseOverpass({ elements: [huge] })).toEqual([]);
  });
});
