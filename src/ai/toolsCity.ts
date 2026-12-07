// City plans and transit in Claude's chat: read a city's quarters and network, look up the real
// towns, quarters and lines around it (OpenStreetMap), and decide what to add — real areas,
// quarters drawn by hand, real lines brought in, or new lines and stations invented.
import type { District, LngLat, TransitLine, TransitMode } from '../types';
import type { ToolDef } from './client';
import type { ToolOutcome } from './tools';
import { useWorld } from '../world/store';
import {
  planOf,
  hasPlan,
  createPlan,
  removePlan,
  setPlanHidden,
  ringGeom,
  addDistrict,
  updateDistrict,
  deleteDistrict,
  numberDistricts,
  setUnit,
  sharePopulation,
  absorbArea,
  toggleArea,
  sortedDistricts,
  districtTitle,
  districtsPop,
  addLine,
  updateLine,
  deleteLine,
  addStop,
  removeStop,
  updateStation,
  deleteStation,
  importLines,
  transitBox,
  lineFacts,
  linesAt,
  networkStats,
  hasLine,
  MODES,
  MODE_LIST,
} from '../world/city';
import { startPlan, flyToPlan } from '../world/planActions';
import { areasAround } from '../io/areas';
import { fetchTransit, type Candidate, type RealLine } from '../io/osm';
import { labelPoint, pointInGeom } from '../geo/engine';
import { distanceKm } from '../geo/measure';
import { listNames } from '../world/dossier';

const get = () => useWorld.getState();
const pt = (s: unknown): LngLat | null =>
  Array.isArray(s) && s.length === 2 && s.every((v) => Number.isFinite(Number(v))) ? [Number(s[0]), Number(s[1])] : null;
const hex = (s: unknown) => (typeof s === 'string' && /^#[0-9a-f]{6}$/i.test(s) ? s : null);
/** Why OpenStreetMap did not answer, in words Claude can pass on. */
const osmError = (e: unknown) => {
  const m = String((e as Error)?.message ?? e);
  return /^(429|502|503|504)$/.test(m) || /timeout|capacity/i.test(m)
    ? `OpenStreetMap (Overpass) is busy right now (${m}): try again in a minute or two.`
    : `Could not reach OpenStreetMap (${m}): check the connection.`;
};
const km = (n: number) => `${n < 10 ? n.toFixed(1) : Math.round(n)} km`;

/** Real areas and lines looked up this session, by city. */
const areaCache = new Map<number, Candidate[]>();
const lineCache = new Map<string, RealLine[]>();

export const CITY_TOOLS: ToolDef[] = [
  {
    name: 'city_plan',
    description: `City plans: a city drawn up close (its quarters, towns taken in, transit network), shown on the world map when zoomed in.
action "list": every city with a plan.
action "read" (city_id): its quarters (id, number, name, people, km², lore) and its lines (stops in order, with station ids) and stations.
action "start" (city_id): gives the city a plan filled with its real quarters from OpenStreetMap (needs internet).
action "empty" (city_id): a plan with nothing in it, to draw everything yourself.
action "real_areas" (city_id): the real towns and quarters around the city (OpenStreetMap ids, admin level — 8 town, 9–10 its parts —, people, km², distance, whether already in the plan).
action "take" (city_id, area_ids): takes those real areas into the city (or out again if already in); their people join the city.
action "draw_quarter" (city_id, name, outline [[lng,lat],…] ≥3 points, pop?, notes?, color?): a quarter drawn by hand; it takes its ground from the quarters under it.
action "edit_quarter" (city_id, id, name?, num?, pop?, notes?, color?), "delete_quarter" (city_id, id).
action "number" (city_id): numbers the quarters 1, 2, 3… from the centre outwards. "unit" (city_id, name: "Arrondissement", "Borough"…). "population" (city_id, total): shares that many people among the quarters.
action "hide" / "show" / "remove" (city_id).`,
    input_schema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'read', 'start', 'empty', 'real_areas', 'take', 'draw_quarter', 'edit_quarter', 'delete_quarter', 'number', 'unit', 'population', 'hide', 'show', 'remove'] },
        city_id: { type: 'number' },
        id: { type: 'string' },
        area_ids: { type: 'array', items: { type: 'string' } },
        name: { type: 'string' },
        num: { type: 'number' },
        pop: { type: 'number' },
        total: { type: 'number' },
        notes: { type: 'string' },
        color: { type: 'string' },
        outline: { type: 'array', items: { type: 'array', items: { type: 'number' } } },
      },
      required: ['action'],
    },
  },
  {
    name: 'transit',
    description: `The transit network of a city with a plan (modes: ${MODE_LIST.join(', ')}).
action "real_lines" (city_id, kind: "rail" for metro/tram/trains or "bus"): the real lines of that city from OpenStreetMap (ids, names, mode, route, stops), and whether each is already in the plan.
action "import" (city_id, line_ids, or line_ids ["all"]): brings those real lines in, with their real stations (shared stations become interchanges).
action "add_line" (city_id, mode, name?, color?, loop?, stops: [{name, at:[lng,lat]} or {station: id}]): invents a new line through those stops, in order; a stop naming an existing station id makes an interchange.
action "extend" (city_id, line_id, stops: […same…], index?): adds stops (at the nearer end, or before position index).
action "edit_line" (city_id, line_id, name?, color?, mode?, loop?, hidden?), "delete_line" (city_id, line_id).
action "remove_stop" (city_id, line_id, station_id), "edit_station" (city_id, station_id, name?, at?), "delete_station" (city_id, station_id).`,
    input_schema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['real_lines', 'import', 'add_line', 'extend', 'edit_line', 'delete_line', 'remove_stop', 'edit_station', 'delete_station'] },
        city_id: { type: 'number' },
        kind: { type: 'string', enum: ['rail', 'bus'] },
        line_ids: { type: 'array', items: { type: 'string' } },
        line_id: { type: 'string' },
        station_id: { type: 'string' },
        mode: { type: 'string', enum: MODE_LIST },
        name: { type: 'string' },
        color: { type: 'string' },
        loop: { type: 'boolean' },
        hidden: { type: 'boolean' },
        index: { type: 'number' },
        at: { type: 'array', items: { type: 'number' } },
        stops: {
          type: 'array',
          items: { type: 'object', properties: { name: { type: 'string' }, at: { type: 'array', items: { type: 'number' } }, station: { type: 'string' } } },
        },
      },
      required: ['action', 'city_id'],
    },
  },
];

export const CITY_NAMES = new Set(CITY_TOOLS.map((t) => t.name));

function readPlan(cityId: number): string {
  const doc = get().doc!;
  const c = doc.cities[cityId];
  const plan = planOf(cityId);
  const ds = sortedDistricts(plan);
  const lines = Object.values(plan.lines);
  const net = networkStats(plan);
  const L = [
    `# Plan of ${c.name} (#${cityId})${plan.hidden ? ' — hidden' : ''}`,
    `${ds.length} ${plan.unit ?? 'quarter'}${ds.length === 1 ? '' : 's'}, ${districtsPop(plan).toLocaleString('en-US')} people in them (city: ${(c.pop ?? 0).toLocaleString('en-US')}). Network: ${net.lines} lines, ${net.stations} stations, ${km(net.km)}.`,
  ];
  if (ds.length) {
    L.push('## Quarters (id | title | people | km² | lore)');
    for (const d of ds)
      L.push(`${d.id} | ${districtTitle(d)} | ${d.pop?.toLocaleString('en-US') ?? '—'} | ${d.area.toFixed(1)}${d.src ? ' | real' : ''}${d.notes ? ` | ${d.notes.replace(/\s+/g, ' ').slice(0, 160)}` : ''}`);
  }
  if (lines.length) {
    L.push('## Lines (id | name | mode | figures | stops in order as station id:name)');
    for (const l of lines)
      L.push(`${l.id} | ${l.name} | ${l.mode}${l.loop ? ' (loop)' : ''}${l.hidden ? ' (hidden)' : ''} | ${lineFacts(plan, l)} | ${l.stops.map((s) => `${s}:${plan.stations[s]?.name ?? '?'}`).join(' → ')}`);
    const inter = Object.values(plan.stations).filter((s) => linesAt(plan, s.id).length > 1);
    if (inter.length) L.push(`Interchanges: ${listNames(inter.map((s) => `${s.name} (${linesAt(plan, s.id).map((l) => l.name).join('/')})`), 30)}`);
  }
  return L.join('\n');
}

/** Resolves stops given as {station} or {name, at} into stops for addStop. */
function addStops(cityId: number, lineId: string, stops: { name?: string; at?: unknown; station?: string }[], index?: number): { added: number; bad: string[] } {
  let added = 0;
  const bad: string[] = [];
  let at = index;
  for (const s of stops) {
    const plan = planOf(cityId);
    const target = s.station && plan.stations[s.station] ? s.station : pt(s.at);
    if (!target) {
      bad.push(s.name ?? s.station ?? '?');
      continue;
    }
    const sid = addStop(cityId, lineId, target, { name: s.name, ...(at != null ? { index: at } : {}) });
    if (sid) {
      added++;
      if (at != null) at++;
    } else bad.push(s.name ?? s.station ?? '?');
  }
  return { added, bad };
}

export async function runCityTool(name: string, input: Record<string, any>): Promise<ToolOutcome> {
  const doc = get().doc!;
  if (name === 'city_plan' && input.action === 'list') {
    const ids = Object.keys(doc.cityPlans ?? {}).map(Number);
    if (!ids.length) return { result: 'No city has a plan yet. Big cities are good candidates: "start" fetches their real quarters.' };
    return {
      result: ids
        .map((id) => {
          const p = planOf(id);
          const n = networkStats(p);
          return `#${id} ${doc.cities[id]?.name ?? '?'}: ${Object.keys(p.districts).length} quarters, ${n.lines} lines, ${n.stations} stations${p.hidden ? ' (hidden)' : ''}`;
        })
        .join('\n'),
    };
  }
  const cityId = Number(input.city_id);
  const c = doc.cities[cityId];
  if (!c) return { result: `No city #${input.city_id}. Use search or get_country to find city ids.`, error: true };

  if (name === 'city_plan') {
    switch (input.action) {
      case 'read':
        if (!hasPlan(cityId)) return { result: `${c.name} has no plan yet ("start" or "empty").` };
        return { result: readPlan(cityId) };
      case 'start': {
        await startPlan(cityId);
        if (!hasPlan(cityId)) return { result: 'Could not make the plan.', error: true };
        const n = Object.keys(planOf(cityId).districts).length;
        return {
          result: n ? `Plan made with ${n} real quarters.\n${readPlan(cityId)}` : 'Plan made, but no real quarters were found (no internet, or none mapped): draw them with draw_quarter or look at real_areas.',
          done: `Made the plan of ${c.name}${n ? ` with ${n} real quarters` : ''}`,
        };
      }
      case 'empty': {
        const ok = createPlan(cityId);
        flyToPlan(cityId);
        return { result: ok ? 'Empty plan made.' : 'It already had a plan.', done: ok ? `Made an empty plan of ${c.name}` : undefined };
      }
      case 'real_areas': {
        let areas = areaCache.get(cityId);
        if (!areas) {
          try {
            areas = await areasAround(c);
          } catch (e) {
            return { result: osmError(e), error: true };
          }
          areaCache.set(cityId, areas);
        }
        const plan = planOf(cityId);
        const inPlan = new Set(Object.values(plan.districts).map((d) => d.src).filter(Boolean));
        const at: LngLat = [c.lng, c.lat];
        const rows = areas
          .map((a) => ({ a, d: pointInGeom(at, a.geom) ? 0 : distanceKm(at, (labelPoint(a.geom) as LngLat | null) ?? at) }))
          .sort((x, y) => x.d - y.d)
          .slice(0, 120)
          .map(({ a, d }) => `${a.id} | ${a.name} | level ${a.level} | ${a.pop?.toLocaleString('en-US') ?? '—'} people | ${a.area.toFixed(1)} km² | ${km(d)} from the centre${inPlan.has(a.id) ? ' | IN THE PLAN' : ''}`);
        return { result: rows.length ? `Real areas around ${c.name} (id | name | level | people | area | distance):\n${rows.join('\n')}` : 'No real areas found around this city.' };
      }
      case 'take': {
        const areas = areaCache.get(cityId) ?? (await areasAround(c).catch(() => [] as Candidate[]));
        areaCache.set(cityId, areas);
        if (!hasPlan(cityId)) createPlan(cityId);
        const done: string[] = [];
        const bad: string[] = [];
        for (const id of (input.area_ids ?? []).map(String)) {
          const a = areas.find((x) => x.id === id);
          if (!a) {
            bad.push(id);
            continue;
          }
          const r = Object.values(planOf(cityId).districts).some((d) => d.src === a.id) ? toggleArea(cityId, a) : absorbArea(cityId, a) ? 'added' : null;
          if (r) done.push(`${a.name} ${r === 'added' ? 'in' : 'out'}`);
          else bad.push(a.name);
        }
        return {
          result: `${done.length ? `Done: ${done.join(', ')}.` : ''}${bad.length ? ` Not found: ${bad.join(', ')} (use real_areas first).` : ''}`,
          error: !done.length,
          done: done.length ? `${c.name}: ${listNames(done, 6)}` : undefined,
        };
      }
      case 'draw_quarter': {
        const pts = (input.outline ?? []).map(pt).filter(Boolean) as LngLat[];
        const g = ringGeom(pts);
        if (!g) return { result: 'The outline needs at least 3 valid [lng,lat] points.', error: true };
        if (!hasPlan(cityId)) createPlan(cityId);
        const id = addDistrict(cityId, g, { name: input.name, pop: input.pop ? Number(input.pop) : undefined, notes: input.notes, color: hex(input.color) ?? undefined });
        if (!id) return { result: 'The outline has no area.', error: true };
        return { result: `Quarter added (id ${id}).`, done: `Drew the quarter ${planOf(cityId).districts[id].name} in ${c.name}` };
      }
      case 'edit_quarter': {
        const d = planOf(cityId).districts[String(input.id)];
        if (!d) return { result: `No quarter ${input.id}.`, error: true };
        const ch: Partial<District> = {};
        if (input.name) ch.name = input.name;
        if (input.num != null) ch.num = Number(input.num);
        if (input.pop != null) ch.pop = Number(input.pop);
        if (input.notes != null) ch.notes = input.notes || undefined;
        if (hex(input.color)) ch.color = input.color;
        updateDistrict(cityId, d.id, ch, `Edit ${d.name}`);
        return { result: 'Done.', done: `Edited the quarter ${ch.name ?? d.name}` };
      }
      case 'delete_quarter': {
        const d = planOf(cityId).districts[String(input.id)];
        if (!d) return { result: `No quarter ${input.id}.`, error: true };
        deleteDistrict(cityId, d.id);
        return { result: 'Done.', done: `Removed the quarter ${d.name}` };
      }
      case 'number':
        numberDistricts(cityId);
        return { result: 'Numbered.', done: `Numbered the quarters of ${c.name}` };
      case 'unit':
        setUnit(cityId, String(input.name ?? ''));
        return { result: 'Done.', done: `The quarters of ${c.name} are now called ${input.name}` };
      case 'population':
        sharePopulation(cityId, Number(input.total));
        return { result: 'Done.', done: `Shared ${Number(input.total).toLocaleString('en-US')} people among the quarters of ${c.name}` };
      case 'hide':
      case 'show':
        setPlanHidden(cityId, input.action === 'hide');
        return { result: 'Done.', done: `${input.action === 'hide' ? 'Hid' : 'Showed'} the plan of ${c.name}` };
      case 'remove':
        removePlan(cityId);
        return { result: 'Done.', done: `Removed the plan of ${c.name}` };
    }
    return { result: 'Unknown action.', error: true };
  }

  // ── Transit ──
  if (!hasPlan(cityId) && input.action !== 'real_lines') createPlan(cityId);
  const plan = planOf(cityId);
  switch (input.action) {
    case 'real_lines': {
      const kind = input.kind === 'bus' ? 'bus' : 'rail';
      const key = `${cityId}:${kind}`;
      let lines = lineCache.get(key);
      if (!lines) {
        const box = transitBox(cityId);
        if (!box) return { result: 'No box for this city.', error: true };
        try {
          lines = await fetchTransit(box, kind);
        } catch (e) {
          return { result: osmError(e), error: true };
        }
        lineCache.set(key, lines);
      }
      if (!lines.length) return { result: `No real ${kind} lines found around ${c.name}.` };
      return {
        result: `Real ${kind} lines around ${c.name} (id | name | mode | network | route | stops):\n${lines
          .slice(0, 150)
          .map((l) => `${l.id} | ${l.name} | ${l.mode}${l.network ? ` | ${l.network}` : ''}${l.route ? ` | ${l.route}` : ''} | ${l.stops.length} stops: ${listNames(l.stops.map((s) => s.name), 8)}${hasLine(plan, l) ? ' | ALREADY IN' : ''}`)
          .join('\n')}`,
      };
    }
    case 'import': {
      const all = [...(lineCache.get(`${cityId}:rail`) ?? []), ...(lineCache.get(`${cityId}:bus`) ?? [])];
      if (!all.length) return { result: 'Look the lines up first with real_lines.', error: true };
      const want: string[] = (input.line_ids ?? []).map(String);
      const pick = want.includes('all') ? (lineCache.get(`${cityId}:rail`) ?? []) : all.filter((l) => want.includes(l.id));
      if (!pick.length) return { result: 'None of those ids are known (use real_lines).', error: true };
      const n = importLines(cityId, pick);
      return { result: `${n} lines brought in.\n${readPlan(cityId)}`, done: n ? `Brought ${n} real line${n > 1 ? 's' : ''} into ${c.name}: ${listNames(pick.map((l) => l.name), 6)}` : undefined };
    }
    case 'add_line': {
      const mode: TransitMode = MODE_LIST.includes(input.mode) ? input.mode : 'metro';
      const id = addLine(cityId, mode);
      const ch: Partial<TransitLine> = {};
      if (input.name) ch.name = input.name;
      if (hex(input.color)) ch.color = input.color;
      if (input.loop) ch.loop = true;
      if (Object.keys(ch).length) updateLine(cityId, id, ch, 'New line');
      const { added, bad } = addStops(cityId, id, input.stops ?? []);
      const l = planOf(cityId).lines[id];
      return {
        result: `Line ${l.name} (id ${id}) with ${added} stops${bad.length ? `; unreadable stops: ${bad.join(', ')}` : ''}. ${lineFacts(planOf(cityId), l)}`,
        done: `New ${MODES[mode].label.toLowerCase()} line ${l.name} in ${c.name}: ${lineFacts(planOf(cityId), l)}`,
      };
    }
    case 'extend': {
      const l = plan.lines[String(input.line_id)];
      if (!l) return { result: `No line ${input.line_id}.`, error: true };
      const { added, bad } = addStops(cityId, l.id, input.stops ?? [], input.index != null ? Number(input.index) : undefined);
      return { result: `${added} stops added${bad.length ? `; not added: ${bad.join(', ')}` : ''}.`, error: !added, done: added ? `Extended ${l.name} by ${added} stop${added > 1 ? 's' : ''}` : undefined };
    }
    case 'edit_line': {
      const l = plan.lines[String(input.line_id)];
      if (!l) return { result: `No line ${input.line_id}.`, error: true };
      const ch: Partial<TransitLine> = {};
      if (input.name) ch.name = input.name;
      if (hex(input.color)) ch.color = input.color;
      if (MODE_LIST.includes(input.mode)) ch.mode = input.mode;
      if (typeof input.loop === 'boolean') ch.loop = input.loop || undefined;
      if (typeof input.hidden === 'boolean') ch.hidden = input.hidden || undefined;
      updateLine(cityId, l.id, ch, `Edit line ${l.name}`);
      return { result: 'Done.', done: `Edited the line ${ch.name ?? l.name}` };
    }
    case 'delete_line': {
      const l = plan.lines[String(input.line_id)];
      if (!l) return { result: `No line ${input.line_id}.`, error: true };
      deleteLine(cityId, l.id);
      return { result: 'Done.', done: `Removed the line ${l.name}` };
    }
    case 'remove_stop': {
      const l = plan.lines[String(input.line_id)];
      const s = plan.stations[String(input.station_id)];
      if (!l || !s) return { result: 'No such line or station.', error: true };
      removeStop(cityId, l.id, s.id);
      return { result: 'Done.', done: `${l.name} no longer stops at ${s.name}` };
    }
    case 'edit_station': {
      const s = plan.stations[String(input.station_id)];
      if (!s) return { result: `No station ${input.station_id}.`, error: true };
      const at = pt(input.at);
      updateStation(cityId, s.id, { ...(input.name ? { name: input.name } : {}), ...(at ? { lng: at[0], lat: at[1] } : {}) }, `Edit ${s.name}`);
      return { result: 'Done.', done: `Edited the station ${input.name ?? s.name}` };
    }
    case 'delete_station': {
      const s = plan.stations[String(input.station_id)];
      if (!s) return { result: `No station ${input.station_id}.`, error: true };
      deleteStation(cityId, s.id);
      return { result: 'Done.', done: `Removed the station ${s.name}` };
    }
  }
  return { result: 'Unknown action.', error: true };
}
