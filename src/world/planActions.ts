// Working on city plans: starting one from the real city, growing it with the towns around,
// drawing quarters and lines right on the world map. What is being done (not saved, not undone)
// is kept in `usePlanUi`; what is made goes into the world through world/city.
import { create } from 'zustand';
import type { LngLat } from '../types';
import { select, toast, undoable, useWorld, type PlanEdit } from './store';
import { absorbArea, addDistricts, commonUnit, createPlan, fromArea, hasPlan, planBox, planOf, setPlanHidden, shortName, startedToast, toggleArea } from './city';
import { fmtCompact } from '../util';
import { areasAround, growAt, growFrom, knownAround } from '../io/areas';
import { MAIN, shownAreas, type Candidate } from '../io/osm';
import { labelPoint, pointInGeom } from '../geo/engine';
import { camera } from '../map/camera';

export interface PlanUi {
  /** Cities whose real areas are being collected, with what is being done. */
  busy: Record<number, string>;
  /** The real areas known around each city being grown. */
  areas: Record<number, Candidate[]>;
  /** Which size of areas is offered: MAIN (arrondissements and whole towns) or FINEST. */
  level: number;
  /** The page of a city plan shown in its details. */
  tab: 'quarters' | 'transit';
  /** Points of the quarter being drawn. */
  draft: number;
}

export const usePlanUi = create<PlanUi>(() => ({ busy: {}, areas: {}, level: MAIN, tab: 'quarters', draft: 0 }));

function setBusy(cityId: number, what: string | null) {
  usePlanUi.setState((s) => {
    const busy = { ...s.busy };
    if (what) busy[cityId] = what;
    else delete busy[cityId];
    return { busy };
  });
}

function setAreas(cityId: number, areas: Candidate[]) {
  usePlanUi.setState((s) => ({ areas: { ...s.areas, [cityId]: areas } }));
}

const city = (cityId: number) => useWorld.getState().doc?.cities[cityId];

/** Frames a city's plan on the map (zoomed in enough for it to show). */
export function flyToPlan(cityId: number, animate = true) {
  const c = city(cityId);
  if (!c) return;
  camera()?.fitBox(planBox(planOf(cityId), c), { minZoom: 10.5, maxZoom: 13.5, animate });
}

/**
 * The town a city stands in, among the areas found around it: the smallest town-sized area (level
 * 8 or bigger) under its spot.
 */
export function coreTown(areas: Candidate[], at: LngLat): Candidate | null {
  const towns = areas.filter((a) => a.level <= 8 && pointInGeom(at, a.geom));
  if (!towns.length) return null;
  return towns.reduce((a, b) => (b.level > a.level || (b.level === a.level && b.area < a.area) ? b : a));
}

/**
 * What a new plan starts with: the quarters of the town the city stands in (its arrondissements,
 * or the town whole when it has none) — or, where no town is known, the areas under its spot.
 */
export function startingAreas(areas: Candidate[], at: LngLat, level = MAIN): Candidate[] {
  const town = coreTown(areas, at);
  const shown = shownAreas(areas, level);
  if (!town) return shown.filter((a) => pointInGeom(at, a.geom));
  const inTown = shown.filter((a) => a.id === town.id || (a.level > town.level && pointInGeom(labelPoint(a.geom) ?? [NaN, NaN], town.geom)));
  return inTown.length ? inTown : [town];
}

/**
 * Gives a city its plan and fills it with the real quarters of its town, collected from
 * OpenStreetMap. The plan shows up right away; the quarters follow when they arrive.
 */
export async function startPlan(cityId: number) {
  const c = city(cityId);
  if (!c) return;
  const fresh = createPlan(cityId);
  select({ city: cityId });
  usePlanUi.setState({ tab: 'quarters' });
  flyToPlan(cityId);
  if (!fresh && Object.keys(planOf(cityId).districts).length) return;
  setBusy(cityId, 'Collecting the quarters of ' + c.name + '…');
  try {
    const areas = await areasAround(c);
    setAreas(cityId, areas);
    // The plan may have been undone or filled by hand meanwhile.
    if (!hasPlan(cityId) || Object.keys(planOf(cityId).districts).length) return;
    const n = fillFrom(cityId, c.name, startingAreas(areas, [c.lng, c.lat], usePlanUi.getState().level));
    startedToast(cityId, n);
    if (n) flyToPlan(cityId);
  } catch {
    toast('Could not reach OpenStreetMap (no connection?): draw the quarters yourself, or try again', 'error');
  } finally {
    setBusy(cityId, null);
  }
}

/** The real quarters a plan starts with, named as in the city (and what they are called, when they agree). */
function fillFrom(cityId: number, cityName: string, areas: Candidate[]): number {
  const list = areas.map((a) => ({ geom: a.geom, props: fromArea(a, cityName) }));
  return addDistricts(cityId, list, `Quarters of ${cityName}`, commonUnit(list.map((l) => l.props.name ?? '')));
}

/** Fills an empty plan from the real city again (after a failed first try). */
export async function refetchQuarters(cityId: number) {
  const c = city(cityId);
  if (!c || !hasPlan(cityId)) return;
  setBusy(cityId, 'Collecting the quarters of ' + c.name + '…');
  try {
    const areas = await areasAround(c);
    setAreas(cityId, areas);
    if (Object.keys(planOf(cityId).districts).length) return;
    const n = fillFrom(cityId, c.name, startingAreas(areas, [c.lng, c.lat], usePlanUi.getState().level));
    startedToast(cityId, n);
  } catch {
    toast('Could not reach OpenStreetMap (no connection?)', 'error');
  } finally {
    setBusy(cityId, null);
  }
}

/** Puts down whatever was being done on a plan. */
export function stopEditing() {
  const e = useWorld.getState().planEdit;
  if (!e) return;
  useWorld.setState({ planEdit: null });
  // Back to the plan's page, where the work started.
  select({ city: e.city });
  useWorld.setState({ detailsOpen: true });
}

/** Esc or the Android back button on a plan: put down the work, else let go of the picked part. False when there was nothing to do. */
export function planBack(): boolean {
  const s = useWorld.getState();
  if (s.planEdit) {
    stopEditing();
    return true;
  }
  if (s.planSel) {
    useWorld.setState({ planSel: null });
    return true;
  }
  return false;
}

/** Working on a plan on the map: it must be in view, close enough to see its quarters. */
function frameFor(cityId: number) {
  const cam = camera();
  const c = city(cityId);
  if (!cam || !c) return;
  if (cam.zoom() < 10.5 || !cam.inView([c.lng, c.lat])) flyToPlan(cityId);
}

/**
 * Growing a city is about its outskirts: the whole city and a ring of the towns around it, unless
 * the map already shows that much.
 */
function frameAround(cityId: number) {
  const cam = camera();
  const c = city(cityId);
  if (!cam || !c) return;
  const z = cam.zoom();
  if (z >= 9 && z <= 11.8 && cam.inView([c.lng, c.lat])) return;
  const [w, s, e, n] = planBox(planOf(cityId), c);
  const dx = Math.max(0.05, (e - w) * 0.15);
  const dy = Math.max(0.035, (n - s) * 0.15);
  cam.fitBox([w - dx, s - dy, e + dx, n + dy], { minZoom: 9, maxZoom: 11.8 });
}

/** Panels make way for the map while working on it. */
function onMap(cityId: number, edit: Omit<PlanEdit, 'city'>) {
  if (useWorld.getState().tool !== 'select') useWorld.setState({ tool: 'select' });
  useWorld.setState({ planEdit: { city: cityId, ...edit }, detailsOpen: false, worldOpen: false, layersOpen: false, planSel: null });
  const layers = useWorld.getState().layers;
  // What is worked on must be seen.
  const need = edit.mode === 'line' ? { cityPlans: true, planTransit: true } : { cityPlans: true, planQuarters: true };
  if (Object.entries(need).some(([k, v]) => layers[k as keyof typeof layers] !== v)) useWorld.setState({ layers: { ...layers, ...need } });
  if (planOf(cityId).hidden) setPlanHidden(cityId, false);
}

/**
 * Grows the city: the towns around it are offered on the map, to be tapped in (or out). Each town
 * taken brings its own neighbours within reach.
 */
export async function growPlan(cityId: number) {
  const c = city(cityId);
  if (!c) return;
  onMap(cityId, { mode: 'grow' });
  frameAround(cityId);
  const known = usePlanUi.getState().areas[cityId] ?? knownAround(c);
  if (known) setAreas(cityId, known);
  if (known?.length) return void growFromTowns(cityId);
  setBusy(cityId, 'Collecting the towns around ' + c.name + '…');
  try {
    setAreas(cityId, await areasAround(c));
    void growFromTowns(cityId);
  } catch {
    toast('Could not reach OpenStreetMap (no connection?)', 'error');
  } finally {
    setBusy(cityId, null);
  }
}

/** The towns already in the plan bring their own neighbours within reach (one after the other, in the background). */
async function growFromTowns(cityId: number) {
  const c = city(cityId);
  if (!c) return;
  for (const d of Object.values(planOf(cityId).districts)) {
    if (!d.src || d.level == null || d.level > 8 || useWorld.getState().planEdit?.city !== cityId) continue;
    try {
      const more = await growFrom(c, { id: d.src, level: d.level });
      if (more) setAreas(cityId, more);
    } catch {
      /* the next tap will try again */
    }
  }
}

/** A real area tapped while growing: in, or back out. Taking a town in brings its neighbours within reach. */
export async function tapArea(cityId: number, area: Candidate) {
  const c = city(cityId);
  if (!c) return;
  const before = c.pop ?? 0;
  const done = toggleArea(cityId, area);
  // Its people come (and go) with it: say so, with the way back.
  const after = useWorld.getState().doc?.cities[cityId]?.pop ?? 0;
  const name = shortName(area.name, c.name);
  const people = after !== before ? ` · ${after > before ? '+' : '−'}${fmtCompact(Math.abs(after - before))} people` : '';
  if (done === 'removed') undoable(`${name} leaves ${c.name}${people}`);
  if (done !== 'added') return;
  undoable(`${name} joins ${c.name}${people}`);
  try {
    const more = await growFrom(c, area);
    if (more) setAreas(cityId, more);
  } catch {
    /* quietly: the town itself is in */
  }
}

/** A tap beyond what is known while growing: the town at that spot joins the city, its neighbours come within reach. */
export async function tapBeyond(cityId: number, at: LngLat) {
  const c = city(cityId);
  if (!c) return;
  setBusy(cityId, 'Looking for the town there…');
  try {
    const found = await growAt(c, at);
    setAreas(cityId, found.areas);
    const t = found.town;
    if (!t) toast('No town known at this spot: draw it yourself', 'error');
    else if (!Object.values(planOf(cityId).districts).some((d) => d.src === t.id)) {
      const before = useWorld.getState().doc?.cities[cityId]?.pop ?? 0;
      absorbArea(cityId, t);
      const gained = (useWorld.getState().doc?.cities[cityId]?.pop ?? 0) - before;
      undoable(`${shortName(t.name, c.name)} joins ${c.name}${gained > 0 ? ` · +${fmtCompact(gained)} people` : ''}`);
    }
  } catch {
    toast('Could not fetch the town here (no connection?)', 'error');
  } finally {
    setBusy(cityId, null);
  }
}

/** The real areas offered while growing: the chosen size, minus those already in the plan, and none that a quarter already covers mostly. */
export function offeredAreas(cityId: number): Candidate[] {
  const areas = usePlanUi.getState().areas[cityId];
  if (!areas?.length) return [];
  const plan = planOf(cityId);
  const used = new Set(Object.values(plan.districts).map((d) => d.src).filter(Boolean));
  const ds = Object.values(plan.districts);
  return shownAreas(areas, usePlanUi.getState().level).filter((a) => {
    if (used.has(a.id)) return false;
    // Its middle already in the city (as part of a bigger or smaller area taken before): not offered again.
    const p = labelPoint(a.geom);
    return !p || !ds.some((d) => pointInGeom(p, d.geom));
  });
}

export function drawQuarter(cityId: number) {
  usePlanUi.setState({ draft: 0 });
  onMap(cityId, { mode: 'draw' });
  frameFor(cityId);
}

export function editLine(cityId: number, lineId: string) {
  onMap(cityId, { mode: 'line', line: lineId });
  frameFor(cityId);
}
