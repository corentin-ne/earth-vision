// What Claude may do in the chat: read the world (countries, regions, cities, lore), write lore,
// change countries, and change the map with the plan language of proposals (MOVE, CARVE…).
// Every change goes through the store's commit, so it shows at once and undoes like any other.
import type { Patch, WorldDoc } from '../types';
import type { ToolDef } from './client';
import { useWorld, commit, countryBounds, boundsOf, select, createAlliance, updateAlliance, deleteAlliance } from '../world/store';
import { cityFacts, cityOwnersOf, countryFacts, countryFactsText, listNames, regionFacts, regionLabel, type Ctx } from '../world/dossier';
import { engine } from '../world/store';
import { loadEarthIndex, overRealEarth, type EarthIndex } from '../world/origins';
import { iso2, loadIso2 } from '../world/flags';
import { runActionList, describeAction } from '../world/proposals';
import { mergeLore } from '../world/claudeLore';
import { setOverlord } from '../world/edits';
import { mapCtl } from '../map/controller';
import { MORE_TOOLS, MORE_NAMES, runMoreTool } from './toolsMore';
import { CITY_TOOLS, CITY_NAMES, runCityTool } from './toolsCity';
import { mapPicture } from './picture';

const get = () => useWorld.getState();
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();

let earth: EarthIndex | null | undefined;
async function ctx(): Promise<Ctx> {
  const { doc, geoms } = get();
  if (earth === undefined) {
    try {
      const [ix] = await Promise.all([loadEarthIndex(), loadIso2()]);
      earth = ix;
    } catch {
      earth = null;
    }
  }
  const e = earth && overRealEarth(earth, doc!) ? earth : null;
  return { doc: doc!, geoms, engine, earth: e, lang: 'en', iso2, owners: cityOwnersOf(doc!, geoms) };
}

const ACTIONS_HELP = `One action per line:
- NEW <CODE> | <Name> | <capital city name or —>     create an empty country (give it land with MOVE)
- MOVE <regionId>,<regionId>,… -> <CODE>          give regions to a country
- MERGE <regionId>,… -> <regionId>                 merge regions into one (keeps the last one's id and name)
- CARVE <regionId> | <New name> | lng,lat lng,lat lng,lat …   cut the part of a region inside the outline into a new region, then refer to it as @<New name> in later lines (e.g. MOVE @New name -> ABC)
- RENAME REGION <id> -> <Name> · RENAME COUNTRY <CODE> -> <Name> · RENAME CITY <id> -> <Name>
- CAPITAL <CODE> -> <City name>
- DELETE COUNTRY <CODE> (only once it has no land) · DELETE REGION <id> (sinks it into the sea)
- POP REGION <id> -> <number>
- CITY ADD <CODE> | <Name> | lng,lat [| capital] · CITY ONTO <cityId> -> <regionId>
- SNAP <CODE> <CODE>   the border between two countries follows the rivers and crests near it`;

export const TOOLS: ToolDef[] = [
  {
    name: 'list_countries',
    description: 'Every country of the world: code, name, area, number of regions, overlord, whether it has lore yet. Read it first when you need an overview.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'search',
    description: 'Find countries, regions and cities whose name contains the text (accents and case ignored). Returns their ids.',
    input_schema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
  },
  {
    name: 'get_country',
    description:
      'Everything the map knows about a country: capital, area, people, its regions (with ids and the real places under them), its borders with each neighbour (regions on each side), land of its real-world counterpart held by others, cities, detail fields, and its full lore.',
    input_schema: { type: 'object', properties: { code: { type: 'string', description: 'Country code (cid), e.g. FRA' } }, required: ['code'] },
  },
  {
    name: 'get_regions',
    description: 'Regions by id: name, country, real place, neighbours (ids and countries), cities, lore, and position (lng,lat of the centre). Use it to pick regions to move.',
    input_schema: { type: 'object', properties: { ids: { type: 'array', items: { type: 'number' } } }, required: ['ids'] },
  },
  {
    name: 'get_city',
    description: 'A city by id: country, region, population, capital or not, position, lore.',
    input_schema: { type: 'object', properties: { id: { type: 'number' } }, required: ['id'] },
  },
  {
    name: 'lore_mentioning',
    description:
      'Every piece of lore (countries, regions, cities, the premise) that mentions a name, with the sentences around it. Use it before changing shared history, to find everything that must agree.',
    input_schema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
  },
  {
    name: 'write_lore',
    description:
      'Write lore. kind "world" is the premise of the world (no id). mode "replace" puts the text in place of the old one (rewrite), "append" adds the sections the old lore lacks and keeps every old word. Country articles use "## Section" headings and [[Name]] links. Several items in one call are one undo step.',
    input_schema: {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              kind: { type: 'string', enum: ['country', 'region', 'city', 'world'] },
              id: { type: 'string', description: 'Country code, or region / city id as a string. Empty for the world.' },
              text: { type: 'string' },
              mode: { type: 'string', enum: ['replace', 'append'] },
            },
            required: ['kind', 'text', 'mode'],
          },
        },
      },
      required: ['items'],
    },
  },
  {
    name: 'edit_country',
    description: 'Change a country: its name, colour (#rrggbb), overlord (code of the country it is a vassal of, or "" for none), detail fields (e.g. {"Leader": "…"}).',
    input_schema: {
      type: 'object',
      properties: {
        code: { type: 'string' },
        name: { type: 'string' },
        color: { type: 'string' },
        overlord: { type: 'string' },
        fields: { type: 'object', additionalProperties: { type: 'string' } },
      },
      required: ['code'],
    },
  },
  {
    name: 'map_actions',
    description: `Change the map: borders, new countries, cut or merged regions, renames, capitals, cities. The actions run in order as one undo step and the map updates at once. ${ACTIONS_HELP}`,
    input_schema: { type: 'object', properties: { actions: { type: 'array', items: { type: 'string' } } }, required: ['actions'] },
  },
  {
    name: 'alliance',
    description: 'Create an alliance, or change the one with that name: its members (country codes, the whole list) and colour.',
    input_schema: {
      type: 'object',
      properties: { name: { type: 'string' }, members: { type: 'array', items: { type: 'string' } }, color: { type: 'string' }, remove: { type: 'boolean' } },
      required: ['name'],
    },
  },
  {
    name: 'show',
    description: 'Fly the map to a country or regions, and select it, so I can see what you are talking about.',
    input_schema: { type: 'object', properties: { code: { type: 'string' }, region_ids: { type: 'array', items: { type: 'number' } } } },
  },
  {
    name: 'look_at_map',
    description:
      'Take a picture of the map as it is on screen and look at it: to judge how it reads (odd borders, enclaves, colours too close between neighbours, labels), or to see a place. Give code or region_ids to frame them first. The picture shows the current map style and layers.',
    input_schema: { type: 'object', properties: { code: { type: 'string' }, region_ids: { type: 'array', items: { type: 'number' } } } },
  },
  ...MORE_TOOLS,
  ...CITY_TOOLS,
];

/** What a tool call did, for the chat to show under the message ("Wrote the lore of France"). */
export interface ToolOutcome {
  result: string;
  error?: boolean;
  /** A short line for the user, when the call changed something. */
  done?: string;
  /** A picture to show Claude (JPEG, base64). */
  image?: string;
}

function countryLine(doc: WorldDoc, cid: string, area: number, n: number): string {
  const c = doc.countries[cid];
  return `${cid} | ${c.name} | ${Math.round(area).toLocaleString('en-US')} km² | ${n} regions${c.overlord ? ` | vassal of ${c.overlord}` : ''}${c.notes?.trim() ? ' | lore ✓' : ''}`;
}

function sentencesAround(text: string, name: string): string[] {
  const n = norm(name);
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .filter((s) => norm(s).includes(n))
    .slice(0, 6)
    .map((s) => s.trim().slice(0, 400));
}

export async function runTool(name: string, input: Record<string, any>): Promise<ToolOutcome> {
  const doc = get().doc;
  if (!doc) return { result: 'No world is open.', error: true };
  const reads = ['list_countries', 'search', 'get_country', 'get_regions', 'get_city', 'lore_mentioning', 'show', 'timeline', 'look_at_map'];
  const readOnly = (name === 'city_plan' && ['list', 'read', 'real_areas'].includes(input.action)) || (name === 'transit' && input.action === 'real_lines');
  if (get().present && !reads.includes(name) && !readOnly)
    return { result: 'The map shows a past chapter of the timeline: nothing can be changed until it shows the present again (timeline action "view" with id "").', error: true };
  if (MORE_NAMES.has(name)) return runMoreTool(name, input);
  if (CITY_NAMES.has(name)) return runCityTool(name, input);
  switch (name) {
    case 'list_countries': {
      const area: Record<string, number> = {};
      const n: Record<string, number> = {};
      for (const r of Object.values(doc.regions)) {
        area[r.cid] = (area[r.cid] ?? 0) + r.area;
        n[r.cid] = (n[r.cid] ?? 0) + 1;
      }
      const rows = Object.keys(doc.countries)
        .sort((a, b) => (area[b] ?? 0) - (area[a] ?? 0))
        .map((cid) => countryLine(doc, cid, area[cid] ?? 0, n[cid] ?? 0));
      return { result: `${rows.length} countries (code | name | area | regions):\n${rows.join('\n')}` };
    }
    case 'search': {
      const q = norm(String(input.query ?? ''));
      if (!q) return { result: 'Empty query.', error: true };
      const cs = Object.values(doc.countries).filter((c) => norm(c.name).includes(q) || norm(c.cid) === q);
      const rs = Object.values(doc.regions).filter((r) => norm(r.name).includes(q) || r.real?.some((x) => norm(x).includes(q)));
      const ts = Object.values(doc.cities).filter((c) => norm(c.name).includes(q));
      const out = [
        cs.length ? `Countries: ${cs.slice(0, 20).map((c) => `${c.name} (${c.cid})`).join(', ')}` : '',
        rs.length ? `Regions: ${rs.slice(0, 40).map((r) => `${r.name} (#${r.id}, ${r.cid || 'unclaimed'})`).join(', ')}${rs.length > 40 ? ` … ${rs.length - 40} more` : ''}` : '',
        ts.length ? `Cities: ${ts.slice(0, 20).map((c) => `${c.name} (#${c.id})`).join(', ')}` : '',
      ].filter(Boolean);
      return { result: out.join('\n') || 'Nothing found.' };
    }
    case 'get_country': {
      const cid = String(input.code ?? '').toUpperCase();
      const real = doc.countries[cid] ? cid : Object.keys(doc.countries).find((k) => k.toUpperCase() === cid);
      if (!real) return { result: `No country with code ${input.code}. Use search.`, error: true };
      const c = await ctx();
      const f = countryFacts(c, real);
      if (!f) return { result: 'Not found.', error: true };
      const regs = Object.values(doc.regions)
        .filter((r) => r.cid === real)
        .sort((a, b) => b.area - a.area);
      const k = doc.countries[real];
      const allies = doc.alliances.filter((a) => a.members.includes(real)).map((a) => a.name);
      return {
        result: [
          `# ${k.name} (${real})`,
          countryFactsText(c, f, { maxRegions: 80 }),
          `Region ids: ${regs.slice(0, 150).map((r) => `${r.id} ${regionLabel(c, r)}`).join('; ')}${regs.length > 150 ? ` … ${regs.length - 150} more` : ''}`,
          k.overlord ? `Vassal of ${doc.countries[k.overlord]?.name ?? k.overlord} (${k.overlord})` : '',
          allies.length ? `Alliances: ${allies.join(', ')}` : '',
          Object.keys(k.fields).length ? `Details: ${Object.entries(k.fields).map(([a, b]) => `${a}: ${b}`).join(' · ')}` : '',
          `Lore:\n${k.notes?.trim() || '(none yet)'}`,
        ]
          .filter(Boolean)
          .join('\n'),
      };
    }
    case 'get_regions': {
      const c = await ctx();
      const ids: number[] = (input.ids ?? []).map(Number).slice(0, 40);
      const out = ids.map((id) => {
        const f = regionFacts(c, id);
        if (!f) return `#${id}: no such region`;
        const r = f.region;
        return [
          `#${r.id} ${regionLabel(c, r)} — ${f.country ? `${f.country.name} (${f.country.cid})` : 'unclaimed'}, ${Math.round(r.area).toLocaleString('en-US')} km², centre ${r.cx.toFixed(2)},${r.cy.toFixed(2)}${f.coast ? ', coastal' : ''}${f.state ? `, state ${f.state}` : ''}`,
          f.neighbours.length ? `  neighbours: ${f.neighbours.map((n) => `#${n.region.id} ${n.region.name} (${n.region.cid || '—'})`).join(', ')}` : '',
          f.cities.length ? `  cities: ${listNames(f.cities.map((x) => `${x.name} #${x.id}`), 8)}` : '',
          r.notes?.trim() ? `  lore: ${r.notes.trim()}` : '',
        ]
          .filter(Boolean)
          .join('\n');
      });
      return { result: out.join('\n') };
    }
    case 'get_city': {
      const c = await ctx();
      const f = cityFacts(c, Number(input.id));
      if (!f) return { result: 'No such city.', error: true };
      const t = f.city;
      return {
        result: `${t.name} (#${t.id}) — ${f.country ? `${f.country.name} (${f.country.cid})` : 'in no country'}${f.capital ? ', capital' : ''}${f.region ? `, region #${f.region.id} ${f.region.name}` : ''}${t.pop ? `, ${t.pop.toLocaleString('en-US')} people` : ''}, at ${t.lng.toFixed(2)},${t.lat.toFixed(2)}\nLore: ${t.notes?.trim() || '(none)'}`,
      };
    }
    case 'lore_mentioning': {
      const name = String(input.name ?? '');
      if (!name.trim()) return { result: 'Empty name.', error: true };
      const out: string[] = [];
      const look = (label: string, text?: string) => {
        if (!text) return;
        const s = sentencesAround(text, name);
        if (s.length) out.push(`${label}:\n  ${s.join('\n  ')}`);
      };
      look('Premise of the world', doc.bible);
      for (const c of Object.values(doc.countries)) look(`Country ${c.name} (${c.cid})`, c.notes);
      for (const r of Object.values(doc.regions)) if (r.notes) look(`Region ${r.name} (#${r.id})`, r.notes);
      for (const c of Object.values(doc.cities)) if (c.notes) look(`City ${c.name} (#${c.id})`, c.notes);
      return { result: out.length ? out.slice(0, 60).join('\n') : `No lore mentions “${name}”.` };
    }
    case 'write_lore': {
      const items: { kind: string; id?: string; text: string; mode: 'replace' | 'append' }[] = input.items ?? [];
      const patch: Patch = {};
      const names: string[] = [];
      const bad: string[] = [];
      for (const it of items) {
        const mode = it.mode === 'append' ? 'keep' : 'replace';
        if (it.kind === 'world') {
          patch.bible = mergeLore(doc.bible ?? '', it.text, mode);
          names.push('the premise');
        } else if (it.kind === 'country') {
          const cid = Object.keys(doc.countries).find((k) => k.toUpperCase() === String(it.id).toUpperCase());
          if (!cid) bad.push(`country ${it.id}`);
          else {
            const c = patch.countries?.[cid] ?? doc.countries[cid];
            (patch.countries ??= {})[cid] = { ...c, notes: mergeLore(c.notes ?? '', it.text, mode) || undefined };
            names.push(c.name);
          }
        } else if (it.kind === 'region') {
          const r = doc.regions[Number(it.id)];
          if (!r) bad.push(`region ${it.id}`);
          else {
            (patch.regions ??= {})[r.id] = { ...r, notes: mergeLore(r.notes ?? '', it.text, mode) || undefined };
            names.push(r.name);
          }
        } else if (it.kind === 'city') {
          const t = doc.cities[Number(it.id)];
          if (!t) bad.push(`city ${it.id}`);
          else {
            (patch.cities ??= {})[t.id] = { ...t, notes: mergeLore(t.notes ?? '', it.text, mode) || undefined };
            names.push(t.name);
          }
        } else bad.push(`unknown kind ${it.kind}`);
      }
      if (names.length) commit(`Lore by Claude (${names.length})`, patch);
      return {
        result: `${names.length ? `Written: ${names.join(', ')}.` : 'Nothing written.'}${bad.length ? ` Not found: ${bad.join(', ')}.` : ''}`,
        error: !names.length,
        done: names.length ? `Wrote the lore of ${listNames(names, 6)}` : undefined,
      };
    }
    case 'edit_country': {
      const cid = Object.keys(doc.countries).find((k) => k.toUpperCase() === String(input.code).toUpperCase());
      if (!cid) return { result: `No country ${input.code}.`, error: true };
      const c = doc.countries[cid];
      const next = { ...c };
      const what: string[] = [];
      if (typeof input.name === 'string' && input.name.trim() && input.name !== c.name) {
        next.name = input.name.trim();
        what.push(`renamed ${next.name}`);
      }
      if (typeof input.color === 'string' && /^#[0-9a-f]{6}$/i.test(input.color)) {
        next.color = input.color;
        next.colorMode = next.colorMode === 'flag' ? 'auto' : next.colorMode;
        what.push('new colour');
      }
      if (input.fields && typeof input.fields === 'object') {
        next.fields = { ...c.fields, ...input.fields };
        what.push(`details (${Object.keys(input.fields).join(', ')})`);
      }
      if (what.length) commit(`Edit ${c.name}`, { countries: { [cid]: next } });
      if (typeof input.overlord === 'string') {
        const o = input.overlord ? Object.keys(doc.countries).find((k) => k.toUpperCase() === input.overlord.toUpperCase()) : '';
        if (o === undefined) return { result: `No country ${input.overlord} to be overlord.`, error: true };
        setOverlord(cid, o || null);
        what.push(o ? `vassal of ${doc.countries[o].name}` : 'independent');
      }
      return { result: what.length ? `${c.name}: ${what.join(', ')}.` : 'Nothing changed.', done: what.length ? `${c.name}: ${what.join(', ')}` : undefined };
    }
    case 'map_actions': {
      const actions: string[] = (input.actions ?? []).map(String).map((s: string) => s.trim()).filter(Boolean);
      if (!actions.length) return { result: 'No actions.', error: true };
      const before = get().doc!;
      const { problems } = await runActionList(actions);
      const book = { title: '', parts: {}, items: [] };
      const said = actions.map((a) => describeAction(before, book, a));
      return {
        result: problems.length ? `Done, except:\n${problems.join('\n')}` : `Done: ${actions.length} actions.`,
        error: problems.length === actions.length,
        done: listNames(said, 4),
      };
    }
    case 'alliance': {
      const name = String(input.name ?? '').trim();
      if (!name) return { result: 'No name.', error: true };
      const a = doc.alliances.find((x) => norm(x.name) === norm(name));
      const members: string[] | undefined = Array.isArray(input.members) ? input.members.map((m: string) => String(m).toUpperCase()).filter((m: string) => doc.countries[m]) : undefined;
      if (input.remove && a) {
        deleteAlliance(a.id);
        return { result: `Removed ${a.name}.`, done: `Dissolved ${a.name}` };
      }
      if (a) {
        updateAlliance(a.id, { ...(members ? { members } : {}), ...(input.color ? { color: input.color } : {}) }, 'Edit alliance');
        return { result: `Updated ${a.name}.`, done: `Updated the alliance ${a.name}` };
      }
      const id = createAlliance(name, members ?? []);
      if (input.color) updateAlliance(id, { color: input.color });
      return { result: `Created ${name}.`, done: `Created the alliance ${name}` };
    }
    case 'look_at_map': {
      let box: [number, number, number, number] | null = null;
      const cid = input.code ? Object.keys(doc.countries).find((k) => k.toUpperCase() === String(input.code).toUpperCase()) : undefined;
      if (cid) box = countryBounds(cid);
      else if (Array.isArray(input.region_ids)) box = boundsOf(input.region_ids.map(Number));
      if (box) {
        mapCtl?.fitBounds(box, 7, { keepDetails: true });
        await new Promise((r) => setTimeout(r, 1800));
      }
      const pic = await mapPicture().catch(() => null);
      if (!pic) return { result: 'No picture could be taken (the map is not on screen).', error: true };
      return { result: `The map${cid ? ` around ${doc.countries[cid].name}` : ''}, as it is on screen.`, image: pic };
    }
    case 'show': {
      let box: [number, number, number, number] | null = null;
      if (input.code && doc.countries[String(input.code).toUpperCase()]) {
        const cid = String(input.code).toUpperCase();
        box = countryBounds(cid);
        select({ cid });
      } else if (Array.isArray(input.region_ids)) box = boundsOf(input.region_ids.map(Number));
      if (box) mapCtl?.fitBounds(box, 6, { keepDetails: true });
      return { result: box ? 'Shown.' : 'Nothing to show.' };
    }
  }
  return { result: `Unknown tool ${name}.`, error: true };
}

/** The world in a few lines, for the start of the chat's system prompt. */
export function worldBrief(doc: WorldDoc): string {
  const area: Record<string, number> = {};
  for (const r of Object.values(doc.regions)) area[r.cid] = (area[r.cid] ?? 0) + r.area;
  const cids = Object.keys(doc.countries).sort((a, b) => (area[b] ?? 0) - (area[a] ?? 0));
  const list = cids.slice(0, 300).map((c) => `${c} ${doc.countries[c].name}`);
  return [
    `World: "${doc.meta.title}" — ${cids.length} countries, ${Object.keys(doc.regions).length} regions, ${Object.keys(doc.cities).length} cities.`,
    `Premise:\n${doc.bible?.trim() || '(none written yet)'}`,
    `Countries (code name, largest first): ${list.join('; ')}${cids.length > 300 ? ` … ${cids.length - 300} more (use list_countries)` : ''}`,
    doc.alliances.length ? `Alliances: ${doc.alliances.map((a) => `${a.name} (${a.members.join(', ')})`).join('; ')}` : '',
    `Detail fields of countries: ${doc.settings.fields.join(', ') || 'none'}`,
    `Figures (set_stats): ${doc.settings.stats.map((x) => x.key).join(', ') || 'none'}`,
    doc.cityPlans && Object.keys(doc.cityPlans).length ? `City plans: ${Object.keys(doc.cityPlans).map((id) => `${doc.cities[+id]?.name ?? '?'} (#${id})`).join(', ')} (city_plan read)` : '',
    doc.timeline?.length ? `Timeline: ${doc.timeline.length} chapters (timeline list)` : '',
    doc.proposals?.items.length ? `Proposals: ${doc.proposals.items.filter((p) => !p.status).length} to review (proposals list)` : '',
    doc.marks && Object.keys(doc.marks).length ? `Drawn on the map: ${Object.keys(doc.marks).length} lines, names and pins (draw list)` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
