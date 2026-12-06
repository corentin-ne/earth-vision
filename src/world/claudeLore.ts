// Writing lore with Claude, by copy and paste. The app writes a request — the world's premise,
// a dossier of what the map knows about each country, region or city, and a strict answer
// format — that the user pastes into Claude. Claude answers with blocks keyed by the ids the
// dossier gave ("=== COUNTRY FRA | France"), which the app reads back into the lore, the details
// fields and the premise, as one undo step.
//
// The answer format is plain text on purpose: a long JSON answer breaks on one stray quote and is
// lost entirely when Claude runs out of room, while blocks survive both — the complete ones are
// kept and the rest asked for again.
import type { Patch, WorldDoc } from '../types';
import { cityFacts, countryFacts, countryFactsText, listNames, regionFacts, regionLabel, type Ctx } from './dossier';

export type LoreTarget = { kind: 'country'; cid: string } | { kind: 'region'; id: number } | { kind: 'city'; id: number };

export const targetKey = (t: LoreTarget) => (t.kind === 'country' ? `country:${t.cid}` : `${t.kind}:${t.id}`);

export function targetName(doc: WorldDoc, t: LoreTarget): string {
  if (t.kind === 'country') return doc.countries[t.cid]?.name ?? t.cid;
  if (t.kind === 'region') return doc.regions[t.id]?.name ?? `#${t.id}`;
  return doc.cities[t.id]?.name ?? `#${t.id}`;
}

/** Countries cost a full article; regions and cities a paragraph. */
const COST = { country: 1, region: 0.25, city: 0.25 };

/**
 * Splits a request into batches Claude answers comfortably in one go (about a dozen countries,
 * or four dozen regions). Countries come first, so the regions and cities written later can
 * follow their country's lore.
 */
export function batchTargets(targets: LoreTarget[], budget = 12): LoreTarget[][] {
  const order = { country: 0, region: 1, city: 2 };
  const sorted = [...targets].sort((a, b) => order[a.kind] - order[b.kind]);
  const out: LoreTarget[][] = [];
  let cur: LoreTarget[] = [];
  let cost = 0;
  for (const t of sorted) {
    if (cur.length && (cost + COST[t.kind] > budget || cur[0].kind !== t.kind)) {
      out.push(cur);
      cur = [];
      cost = 0;
    }
    cur.push(t);
    cost += COST[t.kind];
  }
  if (cur.length) out.push(cur);
  return out;
}

/**
 * Countries in an order where neighbours come together (longest shared borders first), so a
 * batch of a dozen holds a neighbourhood that can share one history. Islands join the batch of
 * the nearest country.
 */
export function neighbourOrder(ctx: Ctx, cids: string[]): string[] {
  const { doc, engine } = ctx;
  const want = new Set(cids.filter((c) => doc.countries[c]));
  const owner = (rid: number) => doc.regions[rid]?.cid ?? '';
  const area: Record<string, number> = {};
  for (const r of Object.values(doc.regions)) area[r.cid] = (area[r.cid] ?? 0) + r.area;
  const links = new Map<string, [string, number][]>();
  for (const cid of want) {
    const f = engine.frontier(cid, owner);
    links.set(
      cid,
      [...f.with].filter(([k]) => want.has(k)).map(([k, v]) => [k, v.km] as [string, number]).sort((a, b) => b[1] - a[1]),
    );
  }
  const at = (cid: string) => doc.countries[cid].label ?? [0, 0];
  const out: string[] = [];
  const seen = new Set<string>();
  const left = () => [...want].filter((c) => !seen.has(c));
  while (seen.size < want.size) {
    const rest = left();
    // Next start: the land nearest to where the last group ended, the biggest country at first.
    let start: string;
    if (!out.length) start = rest.sort((a, b) => (area[b] ?? 0) - (area[a] ?? 0))[0];
    else {
      const [x, y] = at(out[out.length - 1]);
      start = rest.sort((a, b) => Math.hypot(at(a)[0] - x, at(a)[1] - y) - Math.hypot(at(b)[0] - x, at(b)[1] - y))[0];
    }
    // Grow along the longest borders.
    const queue = [start];
    seen.add(start);
    while (queue.length) {
      const c = queue.shift()!;
      out.push(c);
      for (const [n] of links.get(c) ?? [])
        if (!seen.has(n)) {
          seen.add(n);
          queue.push(n);
        }
    }
  }
  return out;
}

// ── Sections ─────────────────────────────────────────────────────────────────

const SECTIONS: Record<string, string[]> = {
  en: ['Origins', 'Borders', 'People & language', 'Government', 'Relations', 'Culture'],
  fr: ['Origines', 'Frontières', 'Peuple et langue', 'Gouvernement', 'Relations', 'Culture'],
  es: ['Orígenes', 'Fronteras', 'Pueblo y lengua', 'Gobierno', 'Relaciones', 'Cultura'],
  de: ['Ursprünge', 'Grenzen', 'Volk und Sprache', 'Regierung', 'Beziehungen', 'Kultur'],
  it: ['Origini', 'Confini', 'Popolo e lingua', 'Governo', 'Relazioni', 'Cultura'],
  pt: ['Origens', 'Fronteiras', 'Povo e língua', 'Governo', 'Relações', 'Cultura'],
};

/** The usual sections of a country's lore, in the given language (English when unknown). */
export function sectionNames(lang: string): string[] {
  return SECTIONS[lang.slice(0, 2).toLowerCase()] ?? SECTIONS.en;
}

/** "fr" → "French" (in English, for the instructions). */
export function languageName(lang: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(lang) ?? lang;
  } catch {
    return lang;
  }
}

export interface Section {
  head: string | null;
  body: string;
}

/** Lore cut at its "## " headings; the text before the first heading has no head. */
export function splitSections(text: string): Section[] {
  const out: Section[] = [];
  let cur: Section = { head: null, body: '' };
  for (const line of text.split('\n')) {
    const m = /^\s*#{2,3}\s+(.+?)\s*#*\s*$/.exec(line);
    if (m) {
      if (cur.head !== null || cur.body.trim()) out.push(cur);
      cur = { head: m[1], body: '' };
    } else cur.body += (cur.body ? '\n' : '') + line;
  }
  if (cur.head !== null || cur.body.trim()) out.push(cur);
  return out.map((s) => ({ head: s.head, body: s.body.trim() }));
}

export function joinSections(secs: Section[]): string {
  return secs
    .map((s) => (s.head === null ? s.body : `## ${s.head}${s.body ? `\n${s.body}` : ''}`))
    .filter(Boolean)
    .join('\n\n');
}

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export type MergeMode = 'keep' | 'replace';

/**
 * New lore into old. `replace` takes the new text. `keep` leaves every word already written
 * where it is and adds what is new: the sections the old lore does not have, and an opening
 * paragraph if it had none.
 */
export function mergeLore(old: string, incoming: string, mode: MergeMode): string {
  const next = tidy(incoming);
  if (mode === 'replace' || !old.trim()) return next;
  const a = splitSections(old);
  const b = splitSections(next);
  const heads = new Set(a.filter((s) => s.head !== null).map((s) => norm(s.head!)));
  const out = [...a];
  const intro = b.find((s) => s.head === null && s.body);
  if (intro && !(a[0]?.head === null && a[0].body)) out.unshift(intro);
  for (const s of b) if (s.head !== null && !heads.has(norm(s.head))) out.push(s);
  return joinSections(out);
}

function tidy(text: string): string {
  return text
    .split('\n')
    .map((l) => l.replace(/\s+$/, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ── The request ──────────────────────────────────────────────────────────────

export interface PromptOpts {
  /** Language code of the lore ("fr"). */
  lang: string;
  /** Lore of other countries to stay consistent with, by cid (the countries of the regions and cities asked for). */
  includeCountryLore?: boolean;
  /** A change just made to the map (a proposal accepted): the lore is rewritten to agree with it. */
  change?: string;
}

function excerpt(text: string, max = 1500): string {
  const t = text.trim();
  return t.length <= max ? t : `${t.slice(0, max).replace(/\s+\S*$/, '')} […]`;
}

function quote(text: string): string {
  return text
    .trim()
    .split('\n')
    .map((l) => `> ${l}`)
    .join('\n');
}

/** What a neighbour's lore says about its borders and ties (else its opening). */
function neighbourPart(notes: string, secs: string[]): string {
  const en = sectionNames('en');
  const want = new Set([secs[1], secs[4], en[1], en[4]].map(norm));
  const parts = splitSections(notes).filter((s) => s.head && want.has(norm(s.head)));
  return parts.length ? parts.map((s) => `${s.head}: ${s.body}`).join(' ') : notes;
}

/** The request for one batch, ready to paste into Claude. */
export function lorePrompt(ctx: Ctx, batch: LoreTarget[], opts: PromptOpts): string {
  const { doc } = ctx;
  const lang = languageName(opts.lang);
  const secs = sectionNames(opts.lang);
  const fields = doc.settings.fields;
  const countries = batch.filter((t): t is Extract<LoreTarget, { kind: 'country' }> => t.kind === 'country');
  const regions = batch.filter((t): t is Extract<LoreTarget, { kind: 'region' }> => t.kind === 'region');
  const cities = batch.filter((t): t is Extract<LoreTarget, { kind: 'city' }> => t.kind === 'city');
  const nCountries = Object.keys(doc.countries).length;
  const bible = doc.bible?.trim();
  const L: string[] = [];

  L.push(`You are helping me write the lore of my world "${doc.meta.title}", an alternate-history map of the Earth (${nCountries} countries) made in Earth Vision.`);
  L.push(`Write in ${lang}.`);
  L.push('');
  L.push('# The premise of this world (canon: everything you write must agree with it)');
  L.push(bible ? quote(bible) : '> (Not written yet. Work it out from the map below, and start your answer with a WORLD block that proposes one: what changed in history, and the rules the world follows.)');
  L.push('');
  if (opts.change?.trim()) {
    L.push('# What just changed on the map');
    L.push('This change was just made to the map. The dossier below already shows the map as it is now.');
    L.push(quote(opts.change));
    L.push('');
    L.push('Rewrite the whole article of each country below so it agrees with the map as it is now: tell how this change came about in the history of this world, and fix anything the old article says that no longer holds (borders, regions, capital, neighbours). Keep everything else the old article says.');
    L.push('');
  }
  L.push('# What to write');
  if (countries.length)
    L.push(
      `- For each country (${countries.length}): an encyclopedia article of about 150 words for a tiny country up to 400 for a large one, in sections that start with "## ": ${secs.slice(0, 5).join(', ')} (add "## ${secs[5]}" if there is something worth saying).`,
    );
  if (regions.length) L.push(`- For each region (${regions.length}): 40 to 90 words — what it is like, its people, how it came to belong to its country.`);
  if (cities.length) L.push(`- For each city (${cities.length}): 40 to 90 words — what it is known for, its place in its country.`);
  L.push('- Explain why borders lie where they do. The dossier lists, for every border, the regions on each side and the real place each one is ([in brackets]): use the real geography there — rivers, mountain crests, coasts, straits, deserts, marshes, forests, plateaus, watersheds — and the history of this world.');
  L.push('- Countries asked for together share one history: when land went from one to another (see "Land of the real … held by others"), tell the same story from both sides.');
  L.push('- Stick to the map: names, capitals, sizes, alliances, overlords and borders are as the dossier says. Do not invent countries.');
  L.push('- Existing lore is canon: keep its facts (you may expand on them). So is the lore of the neighbours already written, quoted after the dossier.');
  L.push('- Link names with [[Name]]: countries, regions and cities named in this request, written exactly as here.');
  L.push('');
  L.push('# Answer format (important: my app reads your answer automatically)');
  L.push('Answer with a single code block (```) holding only blocks like these, nothing before or after:');
  L.push('');
  L.push('```');
  if (!bible) L.push('=== WORLD', 'The premise, in a few paragraphs.', '');
  const ex = countries[0] ? doc.countries[countries[0].cid] : null;
  if (countries.length) {
    L.push(`=== COUNTRY ${ex?.cid ?? 'ABC'} | ${ex?.name ?? 'Name'}`);
    if (fields.length) L.push(`${fields[0]}: value`);
    L.push(`## ${secs[0]}`, 'Text…', `## ${secs[1]}`, 'Text…', '');
  }
  if (regions.length) {
    const r = doc.regions[regions[0].id];
    L.push(`=== REGION ${regions[0].id} | ${r?.name ?? 'Name'}`, 'Text…', '');
  }
  if (cities.length) {
    const c = doc.cities[cities[0].id];
    L.push(`=== CITY ${cities[0].id} | ${c?.name ?? 'Name'}`, 'Text…', '');
  }
  L.push('=== END');
  L.push('```');
  L.push('');
  L.push('- Each block starts with its line exactly as given below ("=== COUNTRY <code> | <name>", "=== REGION <number> | <name>", "=== CITY <number> | <name>").');
  if (countries.length && fields.length)
    L.push(`- Right under a COUNTRY line you may fill these details, one per line as "Field: value": ${fields.join(', ')}. Only those marked "—" (empty) below, and only when you are sure what the field means; skip the others.`);
  L.push('- Write sections as "## Title" lines; no other markdown headings.');
  L.push('- Finish with "=== END". If you run out of room, stop after a complete block and still write "=== END": I will ask for the rest.');
  L.push('');
  L.push('# Dossier');

  const inBatch = new Set(countries.map((t) => t.cid));
  // Neighbours outside the batch whose lore is written: canon to agree with, longest border first.
  const written = new Map<string, number>();
  for (const t of countries) {
    const f = countryFacts(ctx, t.cid);
    if (!f) continue;
    L.push('');
    L.push(`## COUNTRY ${f.cid} | ${f.name}`);
    L.push(countryFactsText(ctx, f));
    if (fields.length) L.push(`Details: ${fields.map((k) => `${k}: ${f.fields[k]?.trim() || '—'}`).join(' · ')}`);
    L.push(f.lore.trim() ? `Existing lore:\n${quote(f.lore)}` : 'Existing lore: none');
    for (const n of f.neighbours)
      if (n.cid && !inBatch.has(n.cid) && doc.countries[n.cid]?.notes?.trim()) written.set(n.cid, Math.max(written.get(n.cid) ?? 0, n.km));
  }
  if (written.size) {
    L.push('', '## Neighbours already written (canon: agree with them, do not rewrite them)');
    for (const [cid] of [...written].sort((a, b) => b[1] - a[1]).slice(0, 10)) {
      const c = doc.countries[cid];
      L.push(`- ${c.name} (${cid}): ${excerpt(neighbourPart(c.notes!, secs), 900).replace(/\n+/g, ' ')}`);
    }
  }

  // The countries of the regions and cities asked for, so they follow their country's lore.
  const parents = new Map<string, true>();
  const regionLines: string[] = [];
  for (const t of regions) {
    const f = regionFacts(ctx, t.id);
    if (!f) continue;
    if (f.country) parents.set(f.country.cid, true);
    const r = f.region;
    const parts = [
      f.country ? `in ${f.country.name} (${f.country.cid})` : 'unclaimed',
      f.state ? `state of ${f.state}` : null,
      f.real.length ? `real world: ${f.real.filter((p, i) => i === 0 || p.share >= 0.2).map((p) => `${p.name} (${p.countryName})`).join(' + ')}` : 'not on the real map (raised from the sea)',
      `${Math.round(r.area).toLocaleString('en-US')} km²`,
      f.coast ? 'on the coast' : null,
    ].filter(Boolean);
    regionLines.push('', `## REGION ${r.id} | ${r.name}`, parts.join(' · '));
    if (f.neighbours.length) regionLines.push(`Neighbours: ${listNames(f.neighbours.map((n) => `${regionLabel(ctx, n.region)}${n.country ? ` (${n.country})` : ''}`), 10)}`);
    if (f.cities.length) regionLines.push(`Cities: ${listNames(f.cities.map((c) => c.name), 6)}`);
    regionLines.push(r.notes?.trim() ? `Existing lore:\n${quote(r.notes)}` : 'Existing lore: none');
  }
  const cityLines: string[] = [];
  for (const t of cities) {
    const f = cityFacts(ctx, t.id);
    if (!f) continue;
    if (f.country) parents.set(f.country.cid, true);
    const c = f.city;
    const parts = [
      f.country ? `in ${f.country.name} (${f.country.cid})` : 'in no country',
      f.capital ? 'its capital' : null,
      f.region ? `region ${regionLabel(ctx, f.region)}` : null,
      c.pop ? `population ${c.pop.toLocaleString('en-US')}` : null,
      `at ${c.lat.toFixed(2)}, ${c.lng.toFixed(2)}`,
    ].filter(Boolean);
    cityLines.push('', `## CITY ${c.id} | ${c.name}`, parts.join(' · '));
    cityLines.push(c.notes?.trim() ? `Existing lore:\n${quote(c.notes)}` : 'Existing lore: none');
  }
  if (parents.size && opts.includeCountryLore !== false) {
    L.push('', '## Their countries (context, not to rewrite)');
    for (const cid of parents.keys()) {
      const c = doc.countries[cid];
      if (!c) continue;
      L.push(`- ${c.name} (${cid})${c.notes?.trim() ? `: ${excerpt(c.notes).replace(/\n+/g, ' ')}` : ''}`);
    }
  }
  L.push(...regionLines, ...cityLines);
  return L.join('\n');
}

// ── Reading the answer ───────────────────────────────────────────────────────

export interface LoreBlock {
  kind: 'world' | 'country' | 'region' | 'city';
  key: string;
  title: string;
  /** "Field: value" lines found right under the block's first line, for known fields. */
  fields: Record<string, string>;
  text: string;
  /** Followed by another block or the end mark: not cut off. */
  complete: boolean;
}

const KINDS: Record<string, LoreBlock['kind'] | 'end'> = {
  country: 'country',
  pays: 'country',
  region: 'region',
  city: 'city',
  ville: 'city',
  world: 'world',
  monde: 'world',
  end: 'end',
  fin: 'end',
};

const HEAD = /^\s*(?:[*_`]+)?\s*={3,}\s*([\p{L}]+)\b[ \t]*([^|\n]*?)\s*(?:\|\s*(.*?))?\s*=*\s*(?:[*_`]+)?\s*$/u;

/**
 * The blocks of an answer. Whatever surrounds them (a greeting, the code fence, a closing
 * remark) is ignored, so the whole answer can be pasted. `fields` lists the world's detail
 * fields, the only "Key: value" lines taken as details.
 */
export function parseLoreAnswer(answer: string, fields: string[] = []): { blocks: LoreBlock[]; ended: boolean } {
  const known = new Map(fields.map((f) => [norm(f), f]));
  const blocks: LoreBlock[] = [];
  let cur: (LoreBlock & { lines: string[] }) | null = null;
  let ended = false;
  const close = (complete: boolean) => {
    if (!cur) return;
    const lines = cur.lines;
    // Details come first, before any text or heading.
    let i = 0;
    while (i < lines.length && !lines[i].trim()) i++;
    for (; i < lines.length; i++) {
      const m = /^\s*[-*]?\s*([\p{L}][\p{L}\p{N} '’-]{0,40}?)\s*:\s*(.+?)\s*$/u.exec(lines[i]);
      const key = m && known.get(norm(m[1]));
      if (!m || !key) break;
      cur.fields[key] = m[2];
    }
    cur.text = tidy(lines.slice(i).join('\n'));
    cur.complete = complete;
    const { lines: _l, ...block } = cur;
    if (block.text || Object.keys(block.fields).length) blocks.push(block);
    cur = null;
  };
  for (const raw of answer.replace(/\r\n?/g, '\n').split('\n')) {
    if (/^\s*```/.test(raw)) continue;
    const m = HEAD.exec(raw);
    const kind = m ? KINDS[norm(m[1]).replace(/\s/g, '')] : undefined;
    if (m && kind) {
      close(true);
      if (kind === 'end') {
        ended = true;
        break;
      }
      cur = { kind, key: m[2].trim(), title: (m[3] ?? '').trim(), fields: {}, text: '', complete: false, lines: [] };
      continue;
    }
    cur?.lines.push(raw);
  }
  close(false);
  return { blocks, ended };
}

// ── Applying it ──────────────────────────────────────────────────────────────

export interface LoreChange {
  target: LoreTarget | { kind: 'world' };
  name: string;
  status: 'new' | 'added' | 'replaced' | 'unchanged';
  before: string;
  after: string;
  fields: { key: string; before: string; after: string }[];
}

export interface LorePlan {
  patch: Patch;
  changes: LoreChange[];
  /** Blocks naming nothing in this world. */
  unknown: string[];
  /** The last block, cut off before its end. */
  cut: string | null;
}

function findCountry(doc: WorldDoc, b: LoreBlock): string | null {
  const k = b.key.toUpperCase();
  if (doc.countries[k]) return k;
  const exact = Object.keys(doc.countries).find((cid) => cid.toUpperCase() === k);
  if (exact) return exact;
  const name = norm(b.title || b.key);
  return Object.values(doc.countries).find((c) => norm(c.name) === name)?.cid ?? null;
}

function findNumbered<T extends { id: number; name: string }>(items: Record<number, T>, b: LoreBlock): number | null {
  const id = Number(b.key);
  // The id wins: Claude may write the name a little differently.
  if (b.key && Number.isInteger(id) && items[id]) return id;
  const name = norm(b.title || b.key);
  const hits = Object.values(items).filter((x) => norm(x.name) === name);
  return hits.length === 1 ? hits[0].id : null;
}

/** What an answer changes, and the patch that does it (one undo step). */
export function planLore(doc: WorldDoc, blocks: LoreBlock[], mode: MergeMode): LorePlan {
  const patch: Patch = {};
  const changes: LoreChange[] = [];
  const unknown: string[] = [];
  const cutBlock = blocks.find((b) => !b.complete);
  const status = (before: string, after: string): LoreChange['status'] => (after === before ? 'unchanged' : !before.trim() ? 'new' : mode === 'replace' ? 'replaced' : 'added');
  for (const b of blocks) {
    if (!b.complete) continue;
    if (b.kind === 'world') {
      const before = doc.bible ?? '';
      const after = mode === 'replace' || !before.trim() ? tidy(b.text) : before;
      if (after !== before) patch.bible = after;
      changes.push({ target: { kind: 'world' }, name: 'Premise of the world', status: status(before, after), before, after, fields: [] });
      continue;
    }
    if (b.kind === 'country') {
      const cid = findCountry(doc, b);
      if (!cid) {
        unknown.push(`${b.key} ${b.title}`.trim());
        continue;
      }
      const c = patch.countries?.[cid] ?? doc.countries[cid];
      const before = c.notes ?? '';
      const after = b.text ? mergeLore(before, b.text, mode) : before;
      const fieldChanges: LoreChange['fields'] = [];
      const nextFields = { ...c.fields };
      for (const [k, v] of Object.entries(b.fields)) {
        const old = c.fields[k] ?? '';
        if (old.trim() && mode === 'keep') continue;
        if (old === v) continue;
        nextFields[k] = v;
        fieldChanges.push({ key: k, before: old, after: v });
      }
      if (after !== before || fieldChanges.length) (patch.countries ??= {})[cid] = { ...c, notes: after || undefined, fields: nextFields };
      changes.push({ target: { kind: 'country', cid }, name: c.name, status: fieldChanges.length && after === before ? 'added' : status(before, after), before, after, fields: fieldChanges });
      continue;
    }
    if (b.kind === 'region') {
      const id = findNumbered(doc.regions, b);
      if (id == null) {
        unknown.push(`REGION ${b.key} ${b.title}`.trim());
        continue;
      }
      const r = patch.regions?.[id] ?? doc.regions[id];
      const before = r.notes ?? '';
      const after = mergeLore(before, b.text, mode);
      if (after !== before) (patch.regions ??= {})[id] = { ...r, notes: after || undefined };
      changes.push({ target: { kind: 'region', id }, name: r.name, status: status(before, after), before, after, fields: [] });
      continue;
    }
    const id = findNumbered(doc.cities, b);
    if (id == null) {
      unknown.push(`CITY ${b.key} ${b.title}`.trim());
      continue;
    }
    const c = patch.cities?.[id] ?? doc.cities[id];
    const before = c.notes ?? '';
    const after = mergeLore(before, b.text, mode);
    if (after !== before) (patch.cities ??= {})[id] = { ...c, notes: after || undefined };
    changes.push({ target: { kind: 'city', id }, name: c.name, status: status(before, after), before, after, fields: [] });
  }
  return { patch, changes, unknown, cut: cutBlock ? cutBlock.title || cutBlock.key : null };
}

/** The targets of a batch the answer did not cover (or cut off): to ask for again. */
export function missingTargets(doc: WorldDoc, batch: LoreTarget[], plan: LorePlan): LoreTarget[] {
  const got = new Set(plan.changes.map((c) => (c.target.kind === 'world' ? 'world' : targetKey(c.target))));
  return batch.filter((t) => !got.has(targetKey(t)) && (t.kind !== 'country' || doc.countries[t.cid]));
}
