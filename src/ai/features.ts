// More things Claude does with the user's key: fill every country's details at once, give a
// country's places names in its own language, write a city's travel guide, and build a whole
// world from one sentence.
import { create } from 'zustand';
import { useWorld, commit, toast, undo, inGroup, endGroup, regionsOf } from '../world/store';
import { cityOwnersOf } from '../world/owners';
import { runActionList } from '../world/proposals';
import { planOf, hasPlan, sortedDistricts, districtTitle, lineFacts, networkStats } from '../world/city';
import { askClaude, AIError } from './client';
import { loreLang } from './lang';
import { languageName } from '../world/claudeLore';
import { listNames } from '../world/dossier';

const get = () => useWorld.getState();
const excerpt = (t: string | undefined, n: number) => {
  const s = (t ?? '').replace(/\s+/g, ' ').trim();
  return s.length > n ? `${s.slice(0, n)}…` : s;
};
const failed = (e: unknown) => toast(e instanceof AIError ? e.message : `Claude: ${(e as Error).message ?? e}`, 'error');

/** What is running, for buttons to show it. */
export const useAIJobs = create<{ details: string | null; names: Record<string, boolean> }>(() => ({ details: null, names: {} }));

const SYSTEM = 'You are the resident historian of a world-building app. Follow the requested answer format exactly: the app reads your answer automatically.';

// ── Details of every country ─────────────────────────────────────────────────

export const DEFAULT_FIELDS = ['Leader', 'Government', 'Language', 'Currency', 'Religion', 'Motto'];

/** The first JSON object in a text (Claude may wrap it in a code block). */
export function firstJson(text: string): Record<string, unknown> | null {
  const start = text.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (ch === '\\') i++;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) {
      try {
        return JSON.parse(text.slice(start, i + 1));
      } catch {
        return null;
      }
    }
  }
  return null;
}

/**
 * Fills the detail fields (leader, language, currency…) of every country, in agreement with its
 * lore and the premise, a batch of countries per request, as one undo step. `overwrite` replaces
 * values already written; otherwise only empty ones are filled.
 */
export async function fillAllDetails(overwrite = false): Promise<number> {
  const s0 = get();
  if (!s0.doc || useAIJobs.getState().details) return 0;
  // A world without fields gets the usual ones (once: not an undo step, it only names columns).
  if (!s0.doc.settings.fields.length) useWorld.setState({ doc: { ...s0.doc, settings: { ...s0.doc.settings, fields: [...DEFAULT_FIELDS] } } });
  const doc = get().doc!;
  const fields = doc.settings.fields;
  const todo = Object.values(doc.countries).filter((c) => overwrite || fields.some((f) => !c.fields[f]?.trim()));
  if (!todo.length) {
    toast('Every country already has all its details');
    return 0;
  }
  const lang = languageName(loreLang());
  const group = `ai-details-${Date.now()}`;
  let written = 0;
  useAIJobs.setState({ details: `0 / ${todo.length}` });
  try {
    for (let i = 0; i < todo.length; i += 20) {
      const batch = todo.slice(i, i + 20);
      const now = get().doc!;
      const own = cityOwnersOf(now, get().geoms);
      const rows = batch.map((c) => {
        const regs = regionsOf(c.cid);
        const area = Math.round(regs.reduce((t, r) => t + r.area, 0));
        const cap = c.capital != null ? now.cities[c.capital]?.name : Object.values(now.cities).find((t) => own[t.id] === c.cid)?.name;
        return [
          `## ${c.cid} | ${c.name}`,
          `${area.toLocaleString('en-US')} km²${cap ? `, capital ${cap}` : ''}${c.overlord ? `, vassal of ${now.countries[c.overlord]?.name}` : ''}`,
          `Current: ${fields.map((f) => `${f}: ${c.fields[f]?.trim() || '—'}`).join(' · ')}`,
          c.notes?.trim() ? `Lore: ${excerpt(c.notes, 900)}` : 'Lore: none',
        ].join('\n');
      });
      const prompt = [
        `World: "${now.meta.title}". Premise: ${excerpt(now.bible, 1500) || '(none: an alternate-history Earth; stay plausible)'}`,
        '',
        `Fill these detail fields for each country below: ${fields.join(', ')}.`,
        `- Values must agree with the country's lore, the premise and its place in the world; invent plausible ones when nothing says. Names of people in the country's own culture.`,
        `- ${overwrite ? 'Give every field.' : 'Only the fields marked "—": leave the others out.'} Short values (a name, a few words; a motto in its own language with no translation).`,
        `- Write the values in ${lang} unless they are proper names or mottos.`,
        '',
        'Answer with ONE JSON object only, keyed by country code: {"FRA": {"Leader": "…", "Currency": "…"}, …}',
        '',
        ...rows,
      ].join('\n');
      const ans = await askClaude(SYSTEM, prompt, { maxTokens: 8000 });
      const json = firstJson(ans) ?? {};
      const latest = get().doc!;
      const patch: Record<string, (typeof latest.countries)[string]> = {};
      for (const c of batch) {
        const got = json[c.cid] as Record<string, unknown> | undefined;
        if (!got || typeof got !== 'object') continue;
        const cur = latest.countries[c.cid];
        if (!cur) continue;
        const next = { ...cur.fields };
        let n = 0;
        for (const f of fields) {
          const v = got[f] ?? Object.entries(got).find(([k]) => k.toLowerCase() === f.toLowerCase())?.[1];
          if (typeof v !== 'string' || !v.trim()) continue;
          if (!overwrite && cur.fields[f]?.trim()) continue;
          next[f] = v.trim();
          n++;
        }
        if (n) {
          patch[c.cid] = { ...cur, fields: next };
          written++;
        }
      }
      if (Object.keys(patch).length) await inGroup(group, `Details of ${written} countries (Claude)`, () => commit('Details by Claude', { countries: patch }));
      useAIJobs.setState({ details: `${Math.min(i + 20, todo.length)} / ${todo.length}` });
    }
    endGroup();
    toast(`Details written for ${written} countries`, 'ok', { label: 'Undo', run: undo });
    return written;
  } catch (e) {
    endGroup();
    failed(e);
    return written;
  } finally {
    useAIJobs.setState({ details: null });
  }
}

// ── Names in the country's own language ─────────────────────────────────────

/** "REGION 12 -> Name" / "CITY 4 -> Name" lines of an answer, as map actions. */
export function readRenames(answer: string, regionIds: Set<number>, cityIds: Set<number>): string[] {
  const out: string[] = [];
  for (const line of answer.split(/\r?\n/)) {
    const m = line.match(/^\s*[-*]?\s*(REGION|CITY)\s+#?(\d+)\s*(?:->|→|=>|:)\s*(.+?)\s*$/i);
    if (!m) continue;
    const id = Number(m[2]);
    const name = m[3].replace(/^["“«]|["”»]$/g, '').trim();
    if (!name) continue;
    const kind = m[1].toUpperCase();
    if ((kind === 'REGION' && regionIds.has(id)) || (kind === 'CITY' && cityIds.has(id))) out.push(`RENAME ${kind} ${id} -> ${name}`);
  }
  return out;
}

/**
 * Renames a country's regions and cities in its own language (or the style asked), consistent
 * from one place to the next, as one undo step.
 */
export async function renamePlaces(cid: string, style = ''): Promise<number> {
  const doc = get().doc;
  const c = doc?.countries[cid];
  if (!doc || !c || useAIJobs.getState().names[cid]) return 0;
  useAIJobs.setState((s) => ({ names: { ...s.names, [cid]: true } }));
  try {
    const regs = regionsOf(cid).sort((a, b) => b.area - a.area).slice(0, 250);
    const own = cityOwnersOf(doc, get().geoms);
    const cities = Object.values(doc.cities).filter((t) => own[t.id] === cid).slice(0, 150);
    const lang = doc.settings.fields.find((f) => /lang/i.test(f));
    const prompt = [
      `World: "${doc.meta.title}". Premise: ${excerpt(doc.bible, 1200) || '(alternate-history Earth)'}`,
      `Country: ${c.name} (${cid})${lang && c.fields[lang] ? `, language: ${c.fields[lang]}` : ''}.`,
      c.notes?.trim() ? `Its lore: ${excerpt(c.notes, 1500)}` : '',
      '',
      `Give its regions and cities names ${style.trim() ? `in this language / style: ${style.trim()}` : 'in the language of this country as its lore and premise describe it'}.`,
      '- Keep one consistent language, spelling system and naming habits across all places (same suffixes, same articles, same way of adapting real names).',
      '- Adapt the real name of each place when there is one (see [real]) rather than inventing from nothing, the way languages really borrow names; keep a name unchanged when it already fits.',
      '- Answer only with lines "REGION <id> -> Name" and "CITY <id> -> Name", one per place to rename, nothing else.',
      '',
      '# Regions (id | current name | [real place])',
      ...regs.map((r) => `${r.id} | ${r.name}${r.real?.length ? ` | [${r.real.join(' + ')}]` : ''}`),
      '',
      '# Cities (id | current name)',
      ...cities.map((t) => `${t.id} | ${t.name}`),
    ]
      .filter((l) => l !== null)
      .join('\n');
    const ans = await askClaude(SYSTEM, prompt, { maxTokens: 12000 });
    const actions = readRenames(ans, new Set(regs.map((r) => r.id)), new Set(cities.map((t) => t.id)));
    if (!actions.length) {
      toast(`Claude proposed no new names for ${c.name}`, 'error');
      return 0;
    }
    const group = `ai-names-${cid}-${Date.now()}`;
    await inGroup(group, `Names of ${c.name} (Claude)`, () => runActionList(actions));
    endGroup();
    toast(`${actions.length} places of ${c.name} renamed`, 'ok', { label: 'Undo', run: undo });
    return actions.length;
  } catch (e) {
    failed(e);
    return 0;
  } finally {
    useAIJobs.setState((s) => {
      const names = { ...s.names };
      delete names[cid];
      return { names };
    });
  }
}

// ── Travel guide ─────────────────────────────────────────────────────────────

export const useGuide = create<{ city: number | null; text: string; busy: boolean }>(() => ({ city: null, text: '', busy: false }));

export function openGuide(cityId: number) {
  useGuide.setState({ city: cityId, text: '', busy: false });
  void writeGuide(cityId);
}

/** What the map knows of a city, for its guide. */
export function cityBrief(cityId: number): string {
  const doc = get().doc!;
  const t = doc.cities[cityId];
  const own = cityOwnersOf(doc, get().geoms);
  const c = own[cityId] ? doc.countries[own[cityId]] : undefined;
  const L = [
    `City: ${t.name}${c ? `, in ${c.name}${c.capital === cityId ? ' (its capital)' : ''}` : ''}${t.pop ? `, ${t.pop.toLocaleString('en-US')} people` : ''}, at ${t.lat.toFixed(2)}°, ${t.lng.toFixed(2)}° (real geography there).`,
    t.notes?.trim() ? `Its lore: ${excerpt(t.notes, 2000)}` : 'Its lore: none yet.',
    c?.notes?.trim() ? `Its country's lore: ${excerpt(c.notes, 1500)}` : '',
    c && Object.keys(c.fields).length ? `Country details: ${Object.entries(c.fields).map(([k, v]) => `${k}: ${v}`).join(' · ')}` : '',
  ];
  if (hasPlan(cityId)) {
    const plan = planOf(cityId);
    const ds = sortedDistricts(plan);
    const net = networkStats(plan);
    if (ds.length) L.push(`Quarters (${plan.unit ?? 'quarters'}): ${ds.map((d) => `${districtTitle(d)}${d.pop ? ` (${d.pop.toLocaleString('en-US')})` : ''}${d.notes ? ` — ${excerpt(d.notes, 200)}` : ''}`).join('; ')}`);
    if (net.lines)
      L.push(
        `Transit (${net.lines} lines, ${net.stations} stations): ${Object.values(plan.lines)
          .map((l) => `${l.name} (${l.mode}, ${lineFacts(plan, l)}): ${listNames(l.stops.map((s) => plan.stations[s]?.name ?? '?'), 12)}`)
          .join(' | ')}`,
      );
  }
  return L.filter(Boolean).join('\n');
}

export async function writeGuide(cityId: number, wish = '') {
  if (!get().doc?.cities[cityId]) return;
  useGuide.setState({ busy: true, text: '' });
  try {
    const lang = languageName(loreLang());
    const prompt = [
      cityBrief(cityId),
      `World premise: ${excerpt(get().doc!.bible, 1000) || '(alternate-history Earth)'}`,
      '',
      `Write a warm, vivid travel guide to this city, in ${lang}, as a guidebook of this world would print it (about 600–900 words, markdown):`,
      '- A short welcome, then "## " sections: getting around (use the real transit lines and stations above when there are some, by name), the quarters one by one (from the plan when there is one), what to see, what to eat, local customs and phrases, a short itinerary for one day, practical tips.',
      '- Everything must agree with the lore and the map; invent the rest freely but plausibly, with the real geography of the place.',
      '- Link the city, its country and its quarters\' cities with [[Name]] when they are on the map.',
      wish ? `- Also: ${wish}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    const text = await askClaude(SYSTEM.replace('Follow the requested answer format exactly: the app reads your answer automatically.', 'Write beautifully.'), prompt, {
      maxTokens: 6000,
      onText: (_d, all) => useGuide.setState({ text: all }),
    });
    useGuide.setState({ text });
  } catch (e) {
    failed(e);
  } finally {
    useGuide.setState({ busy: false });
  }
}

/** Adds the guide to the city's lore, as its own section. */
export function saveGuideToLore() {
  const { city, text } = useGuide.getState();
  const t = city != null ? get().doc?.cities[city] : undefined;
  if (!t || !text.trim()) return;
  const body = text.replace(/^#\s.*\n/, '').trim();
  const notes = `${(t.notes ?? '').trim()}${t.notes?.trim() ? '\n\n' : ''}## Travel guide\n${body}`;
  commit(`Travel guide of ${t.name}`, { cities: { [t.id]: { ...t, notes } } });
  toast('Added to the lore of ' + t.name, 'ok', { label: 'Undo', run: undo });
}

// ── A world from one sentence ────────────────────────────────────────────────

/** The instruction that turns today's Earth into the world of an idea, step by step. */
export function ideaPrompt(idea: string): string {
  return `Build a whole new world from this idea: « ${idea.trim()} »

This world starts as today's real Earth; reshape it into the world of the idea. Work step by step, with your tools, and tell me briefly what you do at each step:
1. Write the premise (write_lore, kind world): the point of divergence, the key dates since, and the rules this world follows.
2. Redraw the political map: list_countries, then decide which countries exist now. Merge countries (MOVE all their regions to the survivor, then DELETE COUNTRY), split them (NEW then MOVE regions), create new ones, rename them (RENAME COUNTRY), set capitals, vassals (edit_country overlord) and alliances. Use whole regions; take region ids from get_country. Do the big picture first, every continent, then refine.
3. Give every new or reshaped country a fitting flag (set_flag with an SVG you draw) and its main ones a coat of arms (set_arms), and colours that read well next to their neighbours.
4. Fill their details (edit_country fields) and write the lore of the 10–15 most important countries (write_lore), telling the shared history from each side.
5. Save the result as a chapter of the timeline (timeline add) named after this world, with its date.
Finish with a short tour of the world you made, and three ideas to go further.`;
}

/** An idea waiting for its new world to open, to be sent to the chat then. */
export const usePendingIdea = create<{ idea: string | null }>(() => ({ idea: null }));

export function setPendingIdea(idea: string) {
  usePendingIdea.setState({ idea: idea.trim() || null });
}
