// The rest of what Claude may do in the chat: flags (a design, or an SVG it draws itself), coats
// of arms, states and provinces, occupations, things drawn on the map (roads, fronts, pins,
// names), the timeline, proposals for the user to review, cities, figures and labels.
import type { Country, LngLat, Mark, Proposal, ProposalBook } from '../types';
import type { ToolDef } from './client';
import type { ToolOutcome } from './tools';
import { useWorld, commit, setFlag, setStat, deleteCity, updateCity, makeCapital, addCity, regionsOf } from '../world/store';
import { addMark, updateMark, deleteMark, newMarkId, LINE_KINDS, LABEL_KINDS, markNoun, setOccupation, createState, updateState, deleteState, assignState, moveLabel, resetLabel } from '../world/edits';
import { renderFlag, randomSpec, LAYOUTS, EMBLEMS, SHAPES, type FlagSpec } from '../world/flagGen';
import { normalizeArms, randomArms, blazon, TINCTURES, DIVISIONS, ORDINARIES, CHARGES, SHIELDS } from '../world/arms';
import { addChapter, updateChapter, deleteChapter, restoreChapter, viewChapter, recaptureChapter } from '../world/timeline';
import { sortedEras } from '../world/eras';
import { acceptProposal, setProposalStatus, takeBack, describeAction } from '../world/proposals';
import { listNames } from '../world/dossier';

const get = () => useWorld.getState();
const ids = (a: unknown): string[] => (Array.isArray(a) ? a : []).map((x) => String(x));
const cidOf = (code: unknown): string | null => {
  const doc = get().doc!;
  const k = String(code ?? '').toUpperCase();
  return Object.keys(doc.countries).find((c) => c.toUpperCase() === k) ?? null;
};
const hex = (s: unknown) => (typeof s === 'string' && /^#[0-9a-f]{6}$/i.test(s) ? s : null);
const pt = (s: unknown): LngLat | null => {
  if (Array.isArray(s) && s.length === 2 && s.every((v) => Number.isFinite(Number(v)))) return [Number(s[0]), Number(s[1])];
  if (typeof s === 'string') {
    const m = s.split(',').map((v) => Number(v.trim()));
    if (m.length === 2 && m.every(Number.isFinite)) return [m[0], m[1]];
  }
  return null;
};

export const MORE_TOOLS: ToolDef[] = [
  {
    name: 'set_flag',
    description: `Give a country a new flag. Either "svg": a complete SVG you draw yourself (viewBox 0 0 300 200 for a 3:2 flag; plain shapes and paths, no text, no external images), or "design": a simple design { layout: ${LAYOUTS.map((l) => l.id).join('|')}, colors: [c1,c2,c3] (#rrggbb, in the order of the layout's parts), emblem: ${EMBLEMS.map((e) => e.id).join('|')}, emblemColor, emblemPos: center|hoist|canton, emblemSize: 0.5–1.5, shape: ${SHAPES.map((s) => s.id).join('|')} }, or "random": true. "remove": true takes the flag away.`,
    input_schema: {
      type: 'object',
      properties: { code: { type: 'string' }, svg: { type: 'string' }, design: { type: 'object' }, random: { type: 'boolean' }, remove: { type: 'boolean' } },
      required: ['code'],
    },
  },
  {
    name: 'set_arms',
    description: `Give a country a coat of arms (or "remove": true, or "random": true). arms = { shield: ${SHIELDS.map((s) => s.id).join('|')}, division: ${DIVISIONS.map((d) => d.id).join('|')}, field: [tincture, tincture], ordinary: ${ORDINARIES.map((o) => o.id).join('|')}, ordinaryTincture, charge: ${CHARGES.map((c) => c.id).join('|')}, chargeCount: 1|2|3, chargeTincture, crown: none|crown|coronet, motto }. Tinctures: ${TINCTURES.map((t) => t.id).join(', ')} (metals on colours, colours on metals).`,
    input_schema: { type: 'object', properties: { code: { type: 'string' }, arms: { type: 'object' }, random: { type: 'boolean' }, remove: { type: 'boolean' } }, required: ['code'] },
  },
  {
    name: 'country_look',
    description:
      'How a country is drawn: colorMode "auto" (its colour shaded by height), "gradient" (gradient: [low, hills, peaks] as #rrggbb) or "flag" (colours of its flag); label_at: [lng, lat] puts its name there, label_at: "auto" lets it find its place.',
    input_schema: {
      type: 'object',
      properties: { code: { type: 'string' }, colorMode: { type: 'string', enum: ['auto', 'gradient', 'flag'] }, gradient: { type: 'array', items: { type: 'string' } }, label_at: {} },
      required: ['code'],
    },
  },
  {
    name: 'set_stats',
    description: 'Set figures of a country (e.g. {"Population": 12000000, "GDP": 4e11}). Population-like figures are spread over its regions in proportion. The world\'s figures are listed in the system prompt.',
    input_schema: { type: 'object', properties: { code: { type: 'string' }, stats: { type: 'object', additionalProperties: { type: 'number' } } }, required: ['code', 'stats'] },
  },
  {
    name: 'states',
    description:
      'States / provinces / duchies of a country (subdivisions grouping its regions). action "list"; "create" (name, region_ids, color?); "assign" (key, region_ids: put them in that state; key "" takes them out); "edit" (key, name?, color?); "delete" (key).',
    input_schema: {
      type: 'object',
      properties: {
        code: { type: 'string' },
        action: { type: 'string', enum: ['list', 'create', 'assign', 'edit', 'delete'] },
        key: { type: 'string' },
        name: { type: 'string' },
        color: { type: 'string' },
        region_ids: { type: 'array', items: { type: 'number' } },
      },
      required: ['code', 'action'],
    },
  },
  {
    name: 'occupy',
    description: 'Military occupation: the regions stay legally their owner\'s, drawn with stripes of the occupier. occupier "" ends the occupation. Also lists occupations with "list": true.',
    input_schema: { type: 'object', properties: { region_ids: { type: 'array', items: { type: 'number' } }, occupier: { type: 'string' }, list: { type: 'boolean' } } },
  },
  {
    name: 'draw',
    description: `Things drawn on the map. action "list" lists them (with ids). action "add": type "line" (kind: ${Object.keys(LINE_KINDS).join('|')}, name, coords: [[lng,lat],…] at least 2 points, color?), type "label" (kind: ${Object.keys(LABEL_KINDS).join('|')}, text, at: [lng,lat], size?, angle? degrees), type "pin" (name, at: [lng,lat], icon? one emoji, notes? its story). action "edit" (id + fields to change), "delete" (id).`,
    input_schema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'add', 'edit', 'delete'] },
        id: { type: 'string' },
        type: { type: 'string', enum: ['line', 'label', 'pin'] },
        kind: { type: 'string' },
        name: { type: 'string' },
        text: { type: 'string' },
        coords: { type: 'array', items: { type: 'array', items: { type: 'number' } } },
        at: { type: 'array', items: { type: 'number' } },
        color: { type: 'string' },
        size: { type: 'number' },
        angle: { type: 'number' },
        icon: { type: 'string' },
        notes: { type: 'string' },
      },
      required: ['action'],
    },
  },
  {
    name: 'timeline',
    description:
      'The timeline: chapters remembering who owned what at a moment of history. action "list"; "add" (name, date, notes: saves the map AS IT IS NOW as a new chapter); "edit" (id, name?, date?, notes?); "recapture" (id: the chapter takes the map as it is now); "restore" (id: puts the map back as it was then); "view" (id, or "" for the present: shows it to me, read-only); "delete" (id). To build a history: change the map, add a chapter, change it again, add the next one.',
    input_schema: {
      type: 'object',
      properties: { action: { type: 'string', enum: ['list', 'add', 'edit', 'recapture', 'restore', 'view', 'delete'] }, id: { type: 'string' }, name: { type: 'string' }, date: { type: 'string' }, notes: { type: 'string' } },
      required: ['action'],
    },
  },
  {
    name: 'proposals',
    description:
      'Proposals: changes I review one by one on the map (accept, refuse, later). action "list"; "propose" (items: [{title, body (markdown: why, what it changes), actions: map action lines as in map_actions}]) adds your ideas for me to review instead of applying them; "accept" / "refuse" / "later" / "takeback" (id). Prefer "propose" for big or debatable changes when I asked for ideas.',
    input_schema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'propose', 'accept', 'refuse', 'later', 'takeback'] },
        id: { type: 'string' },
        items: {
          type: 'array',
          items: { type: 'object', properties: { title: { type: 'string' }, body: { type: 'string' }, actions: { type: 'array', items: { type: 'string' } } }, required: ['title', 'body', 'actions'] },
        },
      },
      required: ['action'],
    },
  },
  {
    name: 'city',
    description: 'Change a city: name, pop, at: [lng,lat] (moves it), hidden, capital: true (makes it its country\'s capital), delete: true. Or create one with code (its country) + name + at.',
    input_schema: {
      type: 'object',
      properties: { id: { type: 'number' }, code: { type: 'string' }, name: { type: 'string' }, pop: { type: 'number' }, at: { type: 'array', items: { type: 'number' } }, hidden: { type: 'boolean' }, capital: { type: 'boolean' }, delete: { type: 'boolean' } },
    },
  },
];

export const MORE_NAMES = new Set(MORE_TOOLS.map((t) => t.name));

/** Draws an SVG to a PNG, in the browser. Scripts never run in an SVG drawn as an image. */
async function svgToPng(svg: string): Promise<Blob | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
  let src = svg.trim();
  if (!/^<svg[\s>]/i.test(src)) src = src.slice(src.indexOf('<svg'));
  if (!src.startsWith('<svg')) throw new Error('not an SVG');
  if (!/xmlns=/.test(src)) src = src.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  const vb = src.match(/viewBox\s*=\s*["']\s*[\d.-]+[\s,]+[\d.-]+[\s,]+([\d.]+)[\s,]+([\d.]+)/);
  const ratio = vb ? Number(vb[1]) / Number(vb[2]) : 1.5;
  const h = 400;
  const w = Math.round(h * (Number.isFinite(ratio) && ratio > 0.3 && ratio < 4 ? ratio : 1.5));
  const url = URL.createObjectURL(new Blob([src], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.width = w;
    img.height = h;
    await new Promise<void>((ok, bad) => {
      img.onload = () => ok();
      img.onerror = () => bad(new Error('the SVG could not be drawn'));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d')!.drawImage(img, 0, 0, w, h);
    return await new Promise((ok) => canvas.toBlob(ok, 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}

function proposalLetter(book: ProposalBook | undefined): string {
  if (book?.parts.C?.title === "Claude's ideas") return 'C';
  for (const l of 'CDEFGHIJKLMNOPQRSTUVWXYZ') if (!book?.parts[l]) return l;
  return 'Z';
}

export async function runMoreTool(name: string, input: Record<string, any>): Promise<ToolOutcome> {
  const doc = get().doc!;
  switch (name) {
    case 'set_flag': {
      const cid = cidOf(input.code);
      if (!cid) return { result: `No country ${input.code}.`, error: true };
      const c = doc.countries[cid];
      if (input.remove) {
        setFlag(cid, null);
        return { result: 'Flag removed.', done: `Removed the flag of ${c.name}` };
      }
      let blob: Blob | null = null;
      let how = '';
      if (typeof input.svg === 'string' && input.svg.includes('<svg')) {
        blob = await svgToPng(input.svg);
        how = 'drawn';
      } else {
        const base = randomSpec(c.color);
        const d = (input.design ?? {}) as Partial<FlagSpec>;
        const spec: FlagSpec = input.random
          ? base
          : {
              ...base,
              ...d,
              colors: ([0, 1, 2].map((i) => hex(d.colors?.[i]) ?? base.colors[i]) as FlagSpec['colors']),
              emblemColor: hex(d.emblemColor) ?? base.emblemColor,
              emblem: d.emblem ?? 'none',
              emblemSize: Math.min(1.5, Math.max(0.5, Number(d.emblemSize) || 1)),
            };
        if (!LAYOUTS.some((l) => l.id === spec.layout)) spec.layout = base.layout;
        blob = await renderFlag(spec);
        how = input.random ? 'random' : 'designed';
      }
      if (!blob) return { result: 'Flags can only be drawn in the app (no canvas here).', error: true };
      setFlag(cid, blob);
      return { result: `Flag of ${c.name} set.`, done: `New flag for ${c.name} (${how})` };
    }
    case 'set_arms': {
      const cid = cidOf(input.code);
      if (!cid) return { result: `No country ${input.code}.`, error: true };
      const c = doc.countries[cid];
      if (input.remove) {
        commit(`Remove the arms of ${c.name}`, { countries: { [cid]: { ...c, arms: undefined } } });
        return { result: 'Removed.', done: `Removed the arms of ${c.name}` };
      }
      const arms = input.random ? randomArms(Math.random, { colors: [c.color] }) : normalizeArms({ ...randomArms(), ...(input.arms ?? {}) });
      if (!arms) return { result: 'Unreadable arms.', error: true };
      commit(`Arms of ${c.name}`, { countries: { [cid]: { ...c, arms } } });
      return { result: `Arms set: ${blazon(arms)}`, done: `Coat of arms for ${c.name}: ${blazon(arms)}` };
    }
    case 'country_look': {
      const cid = cidOf(input.code);
      if (!cid) return { result: `No country ${input.code}.`, error: true };
      const c = doc.countries[cid];
      const next: Country = { ...c };
      const what: string[] = [];
      if (input.colorMode && ['auto', 'gradient', 'flag'].includes(input.colorMode)) {
        next.colorMode = input.colorMode;
        what.push(`coloured by ${input.colorMode}`);
      }
      if (Array.isArray(input.gradient) && input.gradient.length === 3 && input.gradient.every(hex)) {
        next.gradient = input.gradient as [string, string, string];
        next.colorMode = 'gradient';
        what.push('new gradient');
      }
      if (what.length) commit(`Look of ${c.name}`, { countries: { [cid]: next } });
      if (input.label_at === 'auto') {
        resetLabel(cid);
        what.push('name placed by itself');
      } else if (pt(input.label_at)) {
        moveLabel(cid, pt(input.label_at)!);
        what.push('name moved');
      }
      return { result: what.length ? what.join(', ') : 'Nothing changed.', done: what.length ? `${c.name}: ${what.join(', ')}` : undefined };
    }
    case 'set_stats': {
      const cid = cidOf(input.code);
      if (!cid) return { result: `No country ${input.code}.`, error: true };
      const keys = doc.settings.stats.map((s) => s.key);
      const done: string[] = [];
      const bad: string[] = [];
      for (const [k, v] of Object.entries(input.stats ?? {})) {
        const key = keys.find((x) => x.toLowerCase() === k.toLowerCase());
        if (!key || !Number.isFinite(Number(v))) bad.push(k);
        else {
          setStat(cid, key, Number(v));
          done.push(`${key} ${Number(v).toLocaleString('en-US')}`);
        }
      }
      return {
        result: `${done.length ? `Set: ${done.join(', ')}.` : ''}${bad.length ? ` Unknown figures: ${bad.join(', ')} (this world has: ${keys.join(', ')}).` : ''}`,
        error: !done.length,
        done: done.length ? `${doc.countries[cid].name}: ${done.join(', ')}` : undefined,
      };
    }
    case 'states': {
      const cid = cidOf(input.code);
      if (!cid) return { result: `No country ${input.code}.`, error: true };
      const c = doc.countries[cid];
      const regionIds = (input.region_ids ?? []).map(Number);
      switch (input.action) {
        case 'list': {
          const sts = Object.entries(c.states ?? {});
          if (!sts.length) return { result: `${c.name} has no states.` };
          const by: Record<string, string[]> = {};
          for (const r of regionsOf(cid)) if (r.state) (by[r.state] ??= []).push(`#${r.id} ${r.name}`);
          return { result: sts.map(([k, s]) => `${k} | ${s.name}: ${listNames(by[k] ?? [], 30)}`).join('\n') };
        }
        case 'create': {
          if (!input.name) return { result: 'A name is needed.', error: true };
          const key = createState(cid, input.name, regionIds);
          if (key && hex(input.color)) updateState(cid, key, { color: input.color });
          return { result: `Created ${input.name} (key ${key}).`, done: `Founded the state of ${input.name} in ${c.name}` };
        }
        case 'assign': {
          const key = input.key ? String(input.key) : null;
          if (key && !c.states?.[key]) return { result: `No state ${key}; list them first.`, error: true };
          assignState(regionIds, key);
          return { result: 'Done.', done: `${regionIds.length} regions ${key ? `put in ${c.states![key].name}` : 'taken out of their state'}` };
        }
        case 'edit': {
          const st = c.states?.[String(input.key)];
          if (!st) return { result: `No state ${input.key}.`, error: true };
          updateState(cid, String(input.key), { ...(input.name ? { name: input.name } : {}), ...(hex(input.color) ? { color: input.color } : {}) });
          return { result: 'Done.', done: `Edited the state of ${input.name ?? st.name}` };
        }
        case 'delete': {
          const st = c.states?.[String(input.key)];
          if (!st) return { result: `No state ${input.key}.`, error: true };
          deleteState(cid, String(input.key));
          return { result: 'Done.', done: `Dissolved ${st.name}` };
        }
      }
      return { result: 'Unknown action.', error: true };
    }
    case 'occupy': {
      if (input.list) {
        const by: Record<string, string[]> = {};
        for (const r of Object.values(doc.regions)) if (r.occ) (by[`${r.occ} occupies land of ${r.cid}`] ??= []).push(`#${r.id} ${r.name}`);
        const rows = Object.entries(by).map(([k, v]) => `${k}: ${listNames(v, 20)}`);
        return { result: rows.join('\n') || 'No occupations.' };
      }
      const occ = input.occupier ? cidOf(input.occupier) : null;
      if (input.occupier && !occ) return { result: `No country ${input.occupier}.`, error: true };
      const n = setOccupation((input.region_ids ?? []).map(Number), occ);
      return {
        result: `${n} regions changed.`,
        error: !n,
        done: n ? (occ ? `${doc.countries[occ].name} occupies ${n} region${n > 1 ? 's' : ''}` : `Ended the occupation of ${n} region${n > 1 ? 's' : ''}`) : undefined,
      };
    }
    case 'draw': {
      const marks = doc.marks ?? {};
      if (input.action === 'list') {
        const rows = Object.values(marks).map((m) =>
          m.type === 'line'
            ? `${m.id} | ${m.kind} "${m.name}" | ${m.coords.length} points from ${m.coords[0].map((v) => v.toFixed(2))} to ${m.coords[m.coords.length - 1].map((v) => v.toFixed(2))}`
            : m.type === 'label'
              ? `${m.id} | name (${m.kind}) "${m.text}" at ${m.lng.toFixed(2)},${m.lat.toFixed(2)}`
              : `${m.id} | pin "${m.name}" at ${m.lng.toFixed(2)},${m.lat.toFixed(2)}${m.notes ? ` — ${m.notes.slice(0, 120)}` : ''}`,
        );
        return { result: rows.join('\n') || 'Nothing drawn yet.' };
      }
      if (input.action === 'delete') {
        const m = marks[String(input.id)];
        if (!m) return { result: `No mark ${input.id}.`, error: true };
        deleteMark(m.id);
        return { result: 'Deleted.', done: `Removed the ${markNoun(m)} ${m.type === 'label' ? m.text : m.name}` };
      }
      if (input.action === 'edit') {
        const m = marks[String(input.id)];
        if (!m) return { result: `No mark ${input.id}.`, error: true };
        const ch: Record<string, unknown> = {};
        for (const k of ['name', 'text', 'notes', 'icon', 'size', 'angle'] as const) if (input[k] !== undefined) ch[k] = input[k];
        if (hex(input.color)) ch.color = input.color;
        if (m.type === 'line' && Array.isArray(input.coords)) ch.coords = input.coords.map(pt).filter(Boolean);
        if (m.type !== 'line' && pt(input.at)) [ch.lng, ch.lat] = pt(input.at)!;
        if (m.type === 'line' && input.kind && input.kind in LINE_KINDS) ch.kind = input.kind;
        updateMark(m.id, ch as Partial<Mark>, `Edit ${markNoun(m)}`);
        return { result: 'Edited.', done: `Edited the ${markNoun(m)} ${(ch.name ?? ch.text ?? (m.type === 'label' ? m.text : m.name)) as string}` };
      }
      if (input.action === 'add') {
        const id = newMarkId();
        let mark: Mark | null = null;
        if (input.type === 'line') {
          const kind = (input.kind in LINE_KINDS ? input.kind : 'road') as keyof typeof LINE_KINDS;
          const coords = (input.coords ?? []).map(pt).filter(Boolean) as LngLat[];
          if (coords.length < 2) return { result: 'A line needs at least 2 points.', error: true };
          mark = { id, type: 'line', kind, name: input.name ?? '', color: hex(input.color) ?? LINE_KINDS[kind].color, coords };
        } else if (input.type === 'label') {
          const kind = (input.kind in LABEL_KINDS ? input.kind : 'land') as keyof typeof LABEL_KINDS;
          const at = pt(input.at);
          if (!at || !input.text) return { result: 'A name needs text and at.', error: true };
          mark = { id, type: 'label', kind, text: input.text, lng: at[0], lat: at[1], size: Number(input.size) || LABEL_KINDS[kind].size, angle: Number(input.angle) || 0, color: hex(input.color) ?? undefined };
        } else if (input.type === 'pin') {
          const at = pt(input.at);
          if (!at) return { result: 'A pin needs at.', error: true };
          mark = { id, type: 'pin', name: input.name ?? 'Pin', icon: input.icon ?? '📍', lng: at[0], lat: at[1], notes: input.notes, color: hex(input.color) ?? undefined };
        }
        if (!mark) return { result: 'type must be line, label or pin.', error: true };
        addMark(mark);
        return { result: `Added (id ${id}).`, done: `Drew the ${markNoun(mark)} ${mark.type === 'label' ? mark.text : mark.name}` };
      }
      return { result: 'Unknown action.', error: true };
    }
    case 'timeline': {
      const eras = sortedEras(get().present ?? doc);
      const era = eras.find((e) => e.id === input.id);
      switch (input.action) {
        case 'list':
          return {
            result: eras.length
              ? eras.map((e, i) => `${i + 1}. ${e.id} | ${e.name}${e.date ? ` (${e.date})` : ''} | ${Object.keys(e.countries).length} countries${e.notes ? ` — ${e.notes.slice(0, 200)}` : ''}`).join('\n')
              : 'No chapters yet.',
          };
        case 'add': {
          const id = addChapter(input.name, input.date ?? '');
          if (id && input.notes) updateChapter(id, { notes: input.notes });
          return { result: `Chapter added (id ${id}).`, done: `Added the chapter ${input.name ?? ''}${input.date ? ` (${input.date})` : ''} to the timeline` };
        }
        case 'view':
          viewChapter(input.id ? String(input.id) : null);
          return { result: input.id ? 'Shown (read-only: view "" before changing anything).' : 'Back to the present.' };
      }
      if (!era) return { result: `No chapter ${input.id}; list them first.`, error: true };
      switch (input.action) {
        case 'edit':
          updateChapter(era.id, { ...(input.name ? { name: input.name } : {}), ...(input.date !== undefined ? { date: input.date } : {}), ...(input.notes !== undefined ? { notes: input.notes } : {}) });
          return { result: 'Edited.', done: `Edited the chapter ${input.name ?? era.name}` };
        case 'recapture':
          recaptureChapter(era.id);
          return { result: 'Done.', done: `${era.name} now holds the map as it is` };
        case 'restore':
          restoreChapter(era.id);
          return { result: 'The map is back to that chapter.', done: `Brought the map back to ${era.name}` };
        case 'delete':
          deleteChapter(era.id);
          return { result: 'Deleted.', done: `Removed the chapter ${era.name}` };
      }
      return { result: 'Unknown action.', error: true };
    }
    case 'proposals': {
      const book = doc.proposals;
      if (input.action === 'list') {
        if (!book?.items.length) return { result: 'No proposals.' };
        return {
          result: book.items
            .slice(0, 120)
            .map((p) => `${p.id} | ${p.status ?? 'to review'} | ${p.title} | ${listNames(p.actions.map((a) => describeAction(doc, book, a)), 3)}`)
            .join('\n'),
        };
      }
      if (input.action === 'propose') {
        const items: { title: string; body: string; actions: string[] }[] = input.items ?? [];
        if (!items.length) return { result: 'No items.', error: true };
        const letter = proposalLetter(book);
        const next: ProposalBook = book ? { ...book, parts: { ...book.parts }, items: [...book.items] } : { title: 'Proposals', parts: {}, items: [] };
        next.parts[letter] ??= { title: "Claude's ideas" };
        let n = next.items.filter((p) => p.id.startsWith(`${letter}-`)).length;
        const made: string[] = [];
        for (const it of items) {
          const p: Proposal = { id: `${letter}-${++n}`, title: it.title, body: it.body ?? '', actions: ids(it.actions).filter(Boolean) };
          next.items.push(p);
          made.push(`${p.id} ${p.title}`);
        }
        commit(`Claude proposes ${items.length}`, { proposals: next });
        return { result: `Added: ${made.join('; ')}. I review them in the Proposals window.`, done: `Proposed ${items.length}: ${listNames(items.map((i) => i.title), 4)}` };
      }
      const p = book?.items.find((x) => x.id === input.id);
      if (!p) return { result: `No proposal ${input.id}.`, error: true };
      if (input.action === 'accept') {
        const problems = await acceptProposal(p.id);
        return { result: problems.length ? `Accepted, with problems: ${problems.join('; ')}` : 'Accepted.', done: `Accepted ${p.id} ${p.title}` };
      }
      if (input.action === 'takeback') {
        takeBack(p.id);
        return { result: 'Taken back.', done: `Took back ${p.id} ${p.title}` };
      }
      const status = input.action === 'refuse' ? 'refused' : input.action === 'later' ? 'later' : undefined;
      if (!status) return { result: 'Unknown action.', error: true };
      setProposalStatus(p.id, status);
      return { result: 'Done.', done: `${status === 'refused' ? 'Refused' : 'Left for later'} ${p.id} ${p.title}` };
    }
    case 'city': {
      if (input.id == null) {
        const cid = cidOf(input.code);
        const at = pt(input.at);
        if (!input.name || !at) return { result: 'To create a city: code, name and at.', error: true };
        const id = addCity(at[0], at[1], input.name);
        if (input.pop) updateCity(id, { pop: Number(input.pop) });
        if (input.capital && cid) makeCapital(id);
        return { result: `City created (#${id}).`, done: `Founded ${input.name}` };
      }
      const t = doc.cities[Number(input.id)];
      if (!t) return { result: `No city #${input.id}.`, error: true };
      if (input.delete) {
        deleteCity(t.id);
        return { result: 'Deleted.', done: `Removed the city ${t.name}` };
      }
      const ch: Record<string, unknown> = {};
      if (input.name) ch.name = input.name;
      if (Number.isFinite(Number(input.pop)) && input.pop != null) ch.pop = Number(input.pop);
      if (typeof input.hidden === 'boolean') ch.hidden = input.hidden;
      const at = pt(input.at);
      if (at) [ch.lng, ch.lat] = at;
      if (Object.keys(ch).length) updateCity(t.id, ch, `Edit ${t.name}`);
      if (input.capital) makeCapital(t.id);
      const what = [...Object.keys(ch), ...(input.capital ? ['capital'] : [])];
      return { result: what.length ? 'Done.' : 'Nothing changed.', done: what.length ? `${(ch.name as string) ?? t.name}: ${what.join(', ')}` : undefined };
    }
  }
  return { result: `Unknown tool ${name}.`, error: true };
}
