// Proposed changes to a world, reviewed one by one: read from a report (markdown, one heading per
// item, "### A-5 — Title") and a plan (one action per line, "[A-5] MOVE 12,13 -> ABC"), kept in the
// world itself, and applied, previewed or taken back as single undo steps.
import { intersection, difference, type Geom } from 'polyclip-ts';
import type { LngLat, Patch, Proposal, ProposalBook, ProposalStatus, RegionGeom, WorldDoc } from '../types';
import { useWorld, commit, engine, endGroup, inGroup, undo, redo, toast, transferRegions, createCountry, deleteCountry, cutRegions, mergeRegions, addCity, updateCity, updateRegion, updateCountry, freeColor } from './store';
import { pointInGeom, geomArea, labelPoint, bbox } from '../geo/engine';
import { cityOwnersOf, distanceToEdgeKm } from './owners';
import { loadBarriers } from '../geo/barriers';
import { snapBorder } from './natural';

const get = () => useWorld.getState();

// ── Reading a report ─────────────────────────────────────────────────────────

const ITEM = /^(#{2,4})\s+(?:\*\*)?([A-Z]-\d+[a-z]?)(?:\*\*)?\s*[—–:-]+\s*(.+?)\s*$/;
const HEADING = /^(#{1,6})\s+(.*?)\s*$/;

function confidenceOf(body: string): Proposal['confidence'] {
  const m = body.match(/confiance\**\s*:?\**\s*:?\s*\**\s*(haute|élevée|moyenne|faible|high|medium|low)/i);
  if (!m) return undefined;
  const w = m[1].toLowerCase();
  return w === 'haute' || w === 'élevée' || w === 'high' ? 'high' : w === 'moyenne' || w === 'medium' ? 'medium' : 'low';
}

/**
 * "[A-5] MOVE 12,13 -> ABC" lines, by item, without trailing remarks in brackets; "[A-5] NEEDS
 * A-3, A-4|B-2" lines say what must be accepted first.
 */
export function readPlan(plan: string): Map<string, string[]> {
  return readPlanFull(plan).actions;
}

function readPlanFull(plan: string): { actions: Map<string, string[]>; needs: Map<string, string[]>; excludes: Map<string, string[]> } {
  const actions = new Map<string, string[]>();
  const needs = new Map<string, string[]>();
  const excludes = new Map<string, string[]>();
  for (const raw of plan.split(/\r?\n/)) {
    const m = raw.match(/^\s*\[([A-Z]-\d+[a-z]?)\]\s+(.+?)\s*$/);
    if (!m) continue;
    const line = m[2].replace(/\s{2,}\(.*\)\s*$/, '').replace(/\s+#\s.*$/, '').trim();
    if (line.startsWith('NEEDS ')) {
      const list = line.slice(6).split(',').map((x) => x.replace(/\s+/g, '')).filter(Boolean);
      needs.set(m[1], [...(needs.get(m[1]) ?? []), ...list]);
      continue;
    }
    if (line.startsWith('EXCLUDES ')) {
      // Both ways: either item locks the other.
      for (const x of line.slice(9).split(',').map((y) => y.trim()).filter(Boolean)) {
        excludes.set(m[1], [...new Set([...(excludes.get(m[1]) ?? []), x])]);
        excludes.set(x, [...new Set([...(excludes.get(x) ?? []), m[1]])]);
      }
      continue;
    }
    if (!actions.has(m[1])) actions.set(m[1], []);
    actions.get(m[1])!.push(line);
  }
  return { actions, needs, excludes };
}

/**
 * A book of proposals from reports and their plan. Each report is one part (its letter is the
 * one its items use); what is not an item — the overview, the notes between items — becomes the
 * part's introduction, so nothing is lost.
 */
export function readProposals(title: string, reports: string[], plan: string, intro?: string): ProposalBook {
  const { actions, needs, excludes } = readPlanFull(plan);
  const book: ProposalBook = { title, intro, parts: {}, items: [] };
  const seen = new Set<string>();
  for (const md of reports) {
    const lines = md.split(/\r?\n/);
    let partTitle = '';
    const introLines: string[] = [];
    let cur: { p: Proposal; level: number; body: string[] } | null = null;
    let group: string | undefined;
    let groupLevel = 0;
    let letter = '';
    const close = () => {
      if (!cur) return;
      cur.p.body = cur.body.join('\n').trim().replace(/\n?-{3,}\s*$/, '').trim();
      cur.p.confidence = confidenceOf(cur.p.body);
      cur = null;
    };
    for (const line of lines) {
      const item = line.match(ITEM);
      const head = line.match(HEADING);
      if (item) {
        close();
        const [, hashes, id, t] = item;
        letter ||= id[0];
        const p: Proposal = { id, title: t.replace(/\*+/g, '').replace(/\s+/g, ' ').trim(), group: group && groupLevel < hashes.length ? group : undefined, body: '', actions: actions.get(id) ?? [] };
        if (seen.has(id)) continue;
        seen.add(id);
        book.items.push(p);
        cur = { p, level: hashes.length, body: [] };
        continue;
      }
      if (head) {
        const level = head[1].length;
        if (cur && level > cur.level) {
          cur.body.push(line);
          continue;
        }
        close();
        if (level === 1 && !partTitle) {
          partTitle = head[2].replace(/\*\*/g, '');
          continue;
        }
        group = head[2].replace(/\*\*/g, '').replace(/^[\dIVX]+\.\s*/, '');
        groupLevel = level;
        introLines.push(line);
        continue;
      }
      if (cur) cur.body.push(line);
      else introLines.push(line);
    }
    close();
    if (!letter) continue;
    book.parts[letter] = { title: partTitle || `Part ${letter}`, intro: introLines.join('\n').trim() || undefined };
  }
  // Actions whose item the reports do not describe still show: a variant ("J-5b") right after
  // the item it varies, anything else under its tag.
  for (const [id, a] of actions) {
    if (seen.has(id)) continue;
    const base = id.match(/^(.*\d)([a-z])$/);
    const of = base ? book.items.findIndex((p) => p.id === base[1]) : -1;
    if (base && of >= 0) {
      const b = book.items[of];
      let at = of + 1;
      while (at < book.items.length && book.items[at].id.startsWith(b.id) && /[a-z]$/.test(book.items[at].id)) at++;
      book.items.splice(at, 0, { id, title: `${b.title} — variant ${base[2]}`, group: b.group, body: `Variant ${base[2]} of **${b.id}**: see its description. Accept one of them, not both.`, actions: a, confidence: b.confidence, variantOf: b.id });
    } else {
      book.items.push({ id, title: id, body: '', actions: a });
      book.parts[id[0]] ??= { title: `Part ${id[0]}` };
    }
  }
  for (const p of book.items) {
    // A variant needs what its item needs, unless it says otherwise.
    const own = needs.get(p.id) ?? (p.variantOf ? needs.get(p.variantOf) : undefined);
    if (own) p.needs = own;
    if (excludes.has(p.id)) p.excludes = excludes.get(p.id);
  }
  return book;
}

// ── What must come first ─────────────────────────────────────────────────────

export type Lock = { kind: 'needs'; missing: string[] } | { kind: 'variant'; taken: string };

/** Why an item cannot be accepted yet: what it needs that is not accepted, or a variant (or an item it excludes) chosen instead. */
export function lockOf(book: ProposalBook, p: Proposal): Lock | null {
  if (p.status === 'accepted') return null;
  const accepted = new Set(book.items.filter((x) => x.status === 'accepted').map((x) => x.id));
  const family = p.variantOf ?? p.id;
  const taken = book.items.find(
    (x) => x.id !== p.id && accepted.has(x.id) && (x.id === family || x.variantOf === family || p.excludes?.includes(x.id) || x.excludes?.includes(p.id)),
  );
  if (taken) return { kind: 'variant', taken: taken.id };
  const missing = (p.needs ?? []).filter((n) => !n.split('|').some((x) => accepted.has(x)));
  return missing.length ? { kind: 'needs', missing } : null;
}

/** Accepted items that need this one and nothing else in its place (taking it back would leave them hanging). */
export function dependentsOf(book: ProposalBook, id: string): string[] {
  const accepted = new Set(book.items.filter((x) => x.status === 'accepted').map((x) => x.id));
  return book.items
    .filter((x) => accepted.has(x.id) && (x.needs ?? []).some((n) => n.split('|').includes(id) && !n.split('|').some((o) => o !== id && accepted.has(o))))
    .map((x) => x.id);
}

/**
 * What previewing or accepting an item brings along when it is locked: the items it needs (to
 * accept first, in order: for "A|B" the first one that can be) and the variant it replaces (taken
 * back first). `blocked` says why it cannot be done at all.
 */
export function planFor(book: ProposalBook, p: Proposal): { needs: string[]; swap: string | null; blocked: string | null } {
  const none = { needs: [], swap: null, blocked: null };
  if (p.status === 'accepted') return none;
  const byId = new Map(book.items.map((x) => [x.id, x]));
  const accepted = new Set(book.items.filter((x) => x.status === 'accepted').map((x) => x.id));
  let swap: string | null = null;
  const lock = lockOf(book, p);
  if (lock?.kind === 'variant') {
    const taken = byId.get(lock.taken)!;
    const deps = dependentsOf(book, taken.id);
    if (deps.length) return { ...none, blocked: `${taken.id} is accepted instead, and ${deps.join(', ')} need${deps.length > 1 ? '' : 's'} it` };
    if (!taken.applied) return { ...none, blocked: `${taken.id} is accepted instead and cannot be taken back` };
    swap = taken.id;
    accepted.delete(taken.id);
  }
  const needs: string[] = [];
  const seen = new Set<string>([p.id]);
  const visit = (x: Proposal): string | null => {
    for (const n of x.needs ?? []) {
      const alts = n.split('|');
      if (alts.some((a) => accepted.has(a) || needs.includes(a))) continue;
      let ok = false;
      for (const a of alts) {
        const y = byId.get(a);
        if (!y || seen.has(a) || y.status === 'refused') continue;
        const l = lockOf(book, y);
        if (l?.kind === 'variant' && l.taken !== swap) continue;
        seen.add(a);
        if (visit(y)) continue;
        needs.push(a);
        ok = true;
        break;
      }
      if (!ok) return `it needs ${alts.join(' or ')}, which cannot be accepted`;
    }
    return null;
  };
  const why = visit(p);
  return why ? { ...none, blocked: why } : { needs, swap, blocked: null };
}

// ── What an item touches ─────────────────────────────────────────────────────

const VERB = /^(\S+)\s*(.*)$/;

function resolver(book: ProposalBook, named: Record<string, number>, merged: Record<number, number>) {
  return (s: string): number | undefined => {
    s = s.trim();
    // A named piece merged into another region is found in that region.
    let id = s.startsWith('@') ? (named[s.slice(1).trim()] ?? book.named?.[s.slice(1).trim()] ?? NaN) : Number(s);
    if (!Number.isFinite(id)) return undefined;
    for (let i = 0; i < 50; i++) {
      const next = merged[id] ?? book.merged?.[id];
      if (next == null) break;
      id = next;
    }
    return get().doc!.regions[id] ? id : undefined;
  };
}

/** The regions and countries an item names, to show it on the map. */
export function placesOf(book: ProposalBook, p: Proposal): { regions: number[]; countries: string[] } {
  const rid = resolver(book, {}, {});
  const regions = new Set<number>();
  const countries = new Set<string>();
  const doc = get().doc!;
  for (const a of p.actions) {
    const [, verb, rest] = a.match(VERB) ?? [];
    const [lhs, rhs] = (rest ?? '').split('->').map((x) => x?.trim());
    const ids = (s: string) => s.split(',').map(rid).filter((x): x is number => x !== undefined);
    if (verb === 'MOVE') {
      ids(lhs).forEach((x) => regions.add(x));
      countries.add(rhs);
    } else if (verb === 'MERGE') [...ids(lhs), ...ids(rhs ?? '')].forEach((x) => regions.add(x));
    else if (verb === 'CARVE') ids(rest.split('|')[0]).forEach((x) => regions.add(x));
    else if (verb === 'RENAME' && rest.startsWith('REGION ')) ids(rest.slice(7).split('->')[0]).forEach((x) => regions.add(x));
    else if (verb === 'RENAME' && rest.startsWith('COUNTRY ')) countries.add(rest.slice(8).split('->')[0].trim());
    else if (verb === 'NEW' || verb === 'CAPITAL') countries.add(rest.split(/[|\s]/)[0].trim());
    else if (verb === 'POP') ids((rest.match(/^REGION\s+(.+?)\s*->/) ?? [])[1] ?? '').forEach((x) => regions.add(x));
    else if (verb === 'SNAP') rest.split(/[|\s]+/).forEach((c) => countries.add(c));
  }
  for (const id of regions) if (doc.regions[id]?.cid) countries.add(doc.regions[id].cid);
  // Once accepted, the countries that gave land count too.
  for (const r of Object.values(p.applied?.undo.regions ?? {})) if (r?.cid) countries.add(r.cid);
  return { regions: [...regions], countries: [...countries].filter((c) => c && doc.countries[c]) };
}

/** Bounds of what an item touches, to fly there. */
export function boundsOf(book: ProposalBook, p: Proposal): [number, number, number, number] | null {
  const { regions, countries } = placesOf(book, p);
  const { geoms, doc } = get();
  const ids = regions.length ? regions : Object.values(doc!.regions).filter((r) => countries.includes(r.cid)).map((r) => r.id);
  let b: [number, number, number, number] | null = null;
  for (const id of ids) {
    const g = geoms[id];
    if (!g) continue;
    const x = bbox(g);
    b = b ? [Math.min(b[0], x[0]), Math.min(b[1], x[1]), Math.max(b[2], x[2]), Math.max(b[3], x[3])] : x;
  }
  return b;
}

type Box = [number, number, number, number];

const pointsOf = (g: RegionGeom) => (g.type === 'Polygon' ? g.coordinates.flat() : g.coordinates.flat(2));
const ptKey = (c: number[]) => `${c[0].toFixed(5)},${c[1].toFixed(5)}`;

/**
 * Bounds of what an item changed on the map, from its undo step (the one previewed, or the one kept
 * when it was accepted): the land that changed country, the outlines that moved, the cities.
 * Falls back to the places it names when it changed no land (a rename).
 */
export function changeBounds(book: ProposalBook, p: Proposal): Box | null {
  const { past, future, proposalPreview: pv, doc, geoms } = get();
  let fwd: Patch = {};
  let inv: Patch;
  let undone = false;
  if (pv?.id === p.id && pv.group) {
    const e = [...past, ...future].find((x) => x.group === pv.group);
    if (!e) return boundsOf(book, p);
    [fwd, inv, undone] = [e.fwd, e.inv, !!pv.before];
  } else if (p.status === 'accepted' && p.applied) inv = p.applied.undo;
  else return boundsOf(book, p);

  let b: Box | null = null;
  const add = (x: Box | null) => {
    if (x) b = b ? [Math.min(b[0], x[0]), Math.min(b[1], x[1]), Math.max(b[2], x[2]), Math.max(b[3], x[3])] : x;
  };
  // Each touched region before and after the change. The map shows one of the two (before while
  // a preview is undone); the patch on the other side holds what differs.
  const pick = <T,>(now: T | undefined, o: Record<number, T | null> | undefined, k: number, useOther: boolean): T | null =>
    useOther && o && k in o ? (o[k] ?? null) : (now ?? null);
  const keys = [...new Set([fwd.regions, fwd.geoms, inv.regions, inv.geoms].flatMap((o) => Object.keys(o ?? {})).map(Number))];
  const rows = keys.map((k) => ({
    beforeG: pick(geoms[k], inv.geoms, k, !undone),
    afterG: pick(geoms[k], fwd.geoms, k, undone),
    beforeR: pick(doc!.regions[k], inv.regions, k, !undone),
    afterR: pick(doc!.regions[k], fwd.regions, k, undone),
  }));
  if (rows.length > 400) {
    // Half the world (snapping every border): all of it.
    for (const r of rows) if (r.afterG) add(bbox(r.afterG));
  } else {
    // Land that changed country: where a region lies now, who had it before.
    const before = rows.filter((r) => r.beforeG && r.beforeR).map((r) => ({ g: r.beforeG!, cid: r.beforeR!.cid, box: bbox(r.beforeG!) }));
    for (const r of rows) {
      if (!r.afterG || !r.afterR) continue;
      const at = labelPoint(r.afterG);
      if (!at) continue;
      const was = before.find((x) => at[0] >= x.box[0] && at[0] <= x.box[2] && at[1] >= x.box[1] && at[1] <= x.box[3] && pointInGeom(at, x.g));
      if (was && was.cid !== r.afterR.cid) add(bbox(r.afterG));
    }
    // Outlines that moved: points there after and not before, and the other way.
    const pts = (gs: (RegionGeom | null)[]) => gs.filter((g): g is RegionGeom => !!g).flatMap(pointsOf);
    const bPts = pts(rows.map((r) => r.beforeG));
    const aPts = pts(rows.map((r) => r.afterG));
    const bSet = new Set(bPts.map(ptKey));
    const aSet = new Set(aPts.map(ptKey));
    for (const c of aPts) if (!bSet.has(ptKey(c))) add([c[0], c[1], c[0], c[1]]);
    for (const c of bPts) if (!aSet.has(ptKey(c))) add([c[0], c[1], c[0], c[1]]);
  }
  // A city (a capital) is a point: a little room around it.
  for (const patch of [fwd, inv])
    for (const [k, c] of Object.entries(patch.cities ?? {}))
      for (const x of [c, doc!.cities[+k]]) if (x) add([x.lng - 1.5, x.lat - 1, x.lng + 1.5, x.lat + 1]);
  return b ?? boundsOf(book, p);
}

/** An action in words: "Give Texas, Oklahoma to Mexique". */
export function describeAction(doc: WorldDoc, book: ProposalBook, a: string): string {
  const [, verb, rest = ''] = a.match(VERB) ?? [];
  const [lhs, rhs] = rest.split('->').map((x) => x?.trim());
  const rname = (s: string) => {
    s = s.trim();
    if (s.startsWith('@')) return `“${s.slice(1).trim()}”`;
    const id = Number(s);
    let at = id;
    for (let i = 0; i < 50 && book.merged?.[at] != null; i++) at = book.merged[at];
    return doc.regions[at]?.name ?? doc.regions[id]?.name ?? `region ${s}`;
  };
  const cname = (c: string) => doc.countries[c]?.name ?? c;
  const list = (s: string) => {
    const names = s.split(',').map(rname);
    return names.length > 6 ? `${names.slice(0, 5).join(', ')} and ${names.length - 5} more` : names.join(', ');
  };
  switch (verb) {
    case 'NEW': {
      const [code, name, cap, langs] = rest.split('|').map((x) => x.trim());
      return `New country ${name} (${code})${cap && cap !== '—' ? `, capital ${cap}` : ''}${langs ? ` · ${langs}` : ''}`;
    }
    case 'MOVE':
      return `Give ${list(lhs)} to ${cname(rhs)}`;
    case 'MERGE':
      return `Merge ${list(lhs)} into ${rname(rhs)}`;
    case 'CARVE': {
      const [id, name] = rest.split('|').map((x) => x.trim());
      return `Cut “${name}” out of ${rname(id)}`;
    }
    case 'RENAME': {
      const [kind, ...r] = rest.split(' ');
      const [what, to] = r.join(' ').split('->').map((x) => x.trim());
      if (kind === 'REGION') return `Rename ${rname(what)} → ${to}`;
      if (kind === 'COUNTRY') return `Rename ${cname(what)} → ${to}`;
      if (kind === 'CITY') return `Rename ${doc.cities[+what]?.name ?? `city ${what}`} → ${to}`;
      return a;
    }
    case 'CAPITAL':
      return `Capital of ${cname(lhs)}: ${rhs}`;
    case 'DELETE': {
      const [kind, what] = rest.split(' ');
      return kind === 'COUNTRY' ? `Remove the country ${cname(what)}` : `Remove the region ${rname(what)}`;
    }
    case 'POP': {
      const m = rest.match(/^REGION\s+(.+?)\s*->\s*([\d_ .,]+)/);
      return m ? `Population of ${rname(m[1])}: ${Number(m[2].replace(/[_ ,.]/g, '')).toLocaleString()}` : a;
    }
    case 'CITY': {
      const [kind, ...r] = rest.split(' ');
      const body = r.join(' ');
      if (kind === 'ADD') {
        const [cid, name, , flag] = body.split('|').map((x) => x.trim());
        return `Add the city ${name} in ${cname(cid)}${flag === 'capital' ? ', as its capital' : ''}`;
      }
      if (kind === 'ONTO') {
        const [c, to] = body.split('->').map((x) => x.trim());
        return `Move ${doc.cities[+c]?.name ?? `city ${c}`} into ${rname(to)}`;
      }
      return a;
    }
    case 'UNFLAG':
      return `${doc.cities[+rest.split(' ')[1]]?.name ?? 'A city'} is no longer marked as a capital`;
    case 'SNAP': {
      if (rest.trim() === 'ALL') return 'Every border follows the rivers and crests near it (big moves are left as they are)';
      const [x, y] = rest.split(/[|\s]+/);
      return `Border ${cname(x)} – ${cname(y)} follows the rivers and crests`;
    }
    default:
      return a;
  }
}

// ── Applying ─────────────────────────────────────────────────────────────────

interface Run {
  problems: string[];
  named: Record<string, number>;
  merged: Record<number, number>;
}

function popKey(doc: WorldDoc): string {
  return doc.settings.stats.find((s) => /^pop/i.test(s.key))?.key ?? 'Population';
}

function setCapital(cid: string, cityId: number) {
  const doc = get().doc!;
  const c = doc.countries[cid];
  const city = doc.cities[cityId];
  if (!c || !city) return false;
  const patch: Patch = { countries: { [cid]: { ...c, capital: cityId } }, cities: { [cityId]: { ...city, capital: true } } };
  if (c.capital != null && c.capital !== cityId && doc.cities[c.capital]) patch.cities![c.capital] = { ...doc.cities[c.capital], capital: false };
  commit(`Capital of ${c.name}`, patch);
  return true;
}

/** Where a city given by its position should stand: on the country's land, or the nearest within 30 km. */
function onLand(cid: string, p: LngLat): LngLat {
  const { doc, geoms } = get();
  let best = Infinity;
  let at: LngLat = p;
  for (const r of Object.values(doc!.regions)) {
    if (r.cid !== cid || !geoms[r.id]) continue;
    if (pointInGeom(p, geoms[r.id])) return p;
    const d = distanceToEdgeKm(p, geoms[r.id]);
    if (d < best) [best, at] = [d, (labelPoint(geoms[r.id]) as LngLat | null) ?? [r.cx, r.cy]];
  }
  return best < 30 ? at : p;
}

/** Runs an item's actions on the world; returns what could not be done. */
async function runActions(book: ProposalBook, p: Proposal): Promise<Run> {
  const run: Run = { problems: [], named: {}, merged: {} };
  const rid = resolver(book, run.named, run.merged);
  const ids = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);
  const carvedFrom: Record<number, number> = {};
  const capitals: [string, string][] = [];
  for (const a of p.actions) {
    const fail = (why: string) => run.problems.push(`${a.length > 70 ? a.slice(0, 70) + '…' : a} — ${why}`);
    const [, verb, rest = ''] = a.match(VERB) ?? [];
    const [lhs, rhs] = rest.split('->').map((x) => x?.trim());
    try {
      const doc = get().doc!;
      switch (verb) {
        case 'NEW': {
          const [code, name, cap, langs] = rest.split('|').map((x) => x.trim());
          if (doc.countries[code]) {
            fail('that code is taken');
            break;
          }
          if (cap && cap !== '—' && cap !== '-') capitals.push([code, cap]);
          createCountry(name, [], { cid: code, color: freeColor([]), fields: langs && doc.settings.fields.includes('Langue') ? { Langue: langs } : {} });
          break;
        }
        case 'MOVE': {
          const list = ids(lhs).map(rid);
          if (list.some((x) => x === undefined)) fail('a region is missing');
          if (!get().doc!.countries[rhs]) {
            fail(`no country ${rhs}`);
            break;
          }
          transferRegions(list.filter((x): x is number => x !== undefined), rhs);
          break;
        }
        case 'MERGE': {
          const target = rid(rhs);
          const list = ids(lhs).map(rid).filter((x): x is number => x !== undefined);
          if (target === undefined || !list.length) {
            fail('a region is missing');
            break;
          }
          const name = doc.regions[target].name;
          const kept = mergeRegions([...new Set([...list, target])], { keep: target, name, quiet: true });
          if (kept == null) {
            fail('the regions could not be merged');
            break;
          }
          for (const x of list) if (x !== kept) run.merged[x] = kept;
          break;
        }
        case 'CARVE': {
          const [idS, name, ringS = ''] = rest.split('|').map((x) => x.trim());
          const id = rid(idS);
          if (id === undefined) {
            fail('the region is missing');
            break;
          }
          const ring = ringS.split(/\s+/).map((q) => q.split(',').map(Number) as LngLat);
          if (ring.length < 3 || ring.some((q) => q.length !== 2 || q.some((v) => !Number.isFinite(v)))) {
            fail('the outline is unreadable');
            break;
          }
          if (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1]) ring.push(ring[0]);
          const poly = [[ring]] as unknown as Geom;
          let inside: RegionGeom | null = null;
          const mk = (m: number[][][][]): RegionGeom => (m.length === 1 ? { type: 'Polygon', coordinates: m[0] } : { type: 'MultiPolygon', coordinates: m });
          const cut = cutRegions([id], (g) => {
            const gg = (g.type === 'Polygon' ? [g.coordinates] : g.coordinates) as unknown as Geom;
            const a1 = intersection(gg, poly) as unknown as number[][][][];
            const b1 = difference(gg, poly) as unknown as number[][][][];
            if (!a1.length || !b1.length) return null;
            inside = mk(a1);
            // The rest comes first: it keeps the region's id, the piece cut out gets a new one.
            return [mk(b1), inside];
          }, { keepFirst: true });
          const pieces = cut[id];
          if (!pieces || !inside) {
            fail('the outline does not cut the region');
            break;
          }
          const ia = geomArea(inside);
          const g = get().geoms;
          const pid = pieces.find((x) => Math.abs(geomArea(g[x]) - ia) < ia * 0.01 + 1e-6) ?? pieces[1];
          const before = doc.regions[id].name;
          updateRegion(pid, { name });
          for (const x of pieces) if (x !== pid) updateRegion(x, { name: before });
          run.named[name] = pid;
          carvedFrom[pid] = pieces.find((x) => x !== pid) ?? id;
          break;
        }
        case 'RENAME': {
          const [kind, ...r] = rest.split(' ');
          const [what, to] = r.join(' ').split('->').map((x) => x.trim());
          if (kind === 'REGION') {
            const id = rid(what);
            if (id === undefined) fail('the region is missing');
            else updateRegion(id, { name: to });
          } else if (kind === 'COUNTRY') {
            if (!doc.countries[what]) fail('the country is missing');
            else updateCountry(what, { name: to });
          } else if (kind === 'CITY') {
            if (!doc.cities[+what]) fail('the city is missing');
            else updateCity(+what, { name: to });
          } else fail('unknown kind');
          break;
        }
        case 'CAPITAL': {
          if (!doc.countries[lhs]) {
            fail('the country is missing');
            break;
          }
          const all = Object.values(doc.cities).filter((c) => c.name === rhs);
          const own = all.length > 1 ? cityOwnersOf(doc, get().geoms) : {};
          const c = all.find((x) => own[x.id] === lhs) ?? all[0];
          if (!c) fail(`no city called ${rhs}`);
          else setCapital(lhs, c.id);
          break;
        }
        case 'DELETE': {
          const [kind, what] = rest.split(' ');
          if (kind === 'COUNTRY') {
            if (Object.values(doc.regions).some((r) => r.cid === what)) fail('the country still has land');
            else deleteCountry(what);
          } else if (kind === 'REGION') {
            const id = rid(what);
            if (id === undefined) fail('the region is missing');
            else commit('Remove region', { regions: { [id]: null }, geoms: { [id]: null } });
          }
          break;
        }
        case 'POP': {
          const m = rest.match(/^REGION\s+(.+?)\s*->\s*([\d_ .,]+)/);
          const id = m ? rid(m[1]) : undefined;
          if (!m || id === undefined) {
            fail('unreadable');
            break;
          }
          const n = Number(m[2].replace(/[_ ,.]/g, ''));
          const key = popKey(doc);
          const r = doc.regions[id];
          const old = r.vals?.[key] ?? 0;
          commit('Population', { regions: { [id]: { ...r, vals: { ...(r.vals ?? {}), [key]: n } } } });
          // A piece just cut out takes its people from the region it was cut from.
          const src = carvedFrom[id] != null ? get().doc!.regions[carvedFrom[id]] : undefined;
          if (src) commit('Population', { regions: { [src.id]: { ...src, vals: { ...(src.vals ?? {}), [key]: Math.max(0, (src.vals?.[key] ?? 0) + old - n) } } } });
          break;
        }
        case 'CITY': {
          const [kind, ...r] = rest.split(' ');
          const body = r.join(' ');
          if (kind === 'ADD') {
            const [cid, name, pos = '', flag] = body.split('|').map((x) => x.trim());
            const q = pos.split(',').map((x) => Number(x.trim())) as LngLat;
            if (q.length !== 2 || q.some((v) => !Number.isFinite(v))) {
              fail('unreadable position');
              break;
            }
            const at = onLand(cid, q);
            const id = addCity(at[0], at[1], name);
            if (flag === 'capital') setCapital(cid, id);
          } else if (kind === 'ONTO') {
            const [c, to] = body.split('->').map((x) => x.trim());
            const id = rid(to);
            if (id === undefined || !doc.cities[+c]) {
              fail('city or region missing');
              break;
            }
            const lp = (labelPoint(get().geoms[id]) as LngLat | null) ?? [doc.regions[id].cx, doc.regions[id].cy];
            updateCity(+c, { lng: lp[0], lat: lp[1] });
          } else fail('unknown kind');
          break;
        }
        case 'UNFLAG': {
          const id = +rest.split(' ')[1];
          if (!doc.cities[id]) fail('the city is missing');
          else if (!Object.values(doc.countries).some((k) => k.capital === id)) updateCity(id, { capital: false });
          break;
        }
        case 'SNAP': {
          if (rest.trim() === 'ALL') {
            await loadBarriers();
            run.problems.push(...snapEverything());
            break;
          }
          const [x, y] = rest.split(/[|\s]+/);
          if (!doc.countries[x] || !doc.countries[y]) {
            fail('a country is missing');
            break;
          }
          await loadBarriers();
          snapBorder(x, y);
          break;
        }
        default:
          fail('unknown action');
      }
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
    }
  }
  // A new country's capital, once its land is given: the city of that name on its land.
  for (const [cid, name] of capitals) {
    const doc = get().doc!;
    if (!doc.countries[cid] || doc.countries[cid].capital != null) continue;
    const all = Object.values(doc.cities).filter((c) => c.name === name);
    const own = all.length ? cityOwnersOf(doc, get().geoms) : {};
    const c = all.find((x) => own[x.id] === cid);
    if (c) setCapital(cid, c.id);
    else run.problems.push(`capital of ${doc.countries[cid].name}: no city called ${name} on its land`);
  }
  return run;
}

/** Countries too small to snap: their borders are drawn by hand. */
const TINY_KM2 = 600;

/**
 * Snaps every border of the world onto its rivers and crests. A border whose snap would move a
 * lot of land (over 3 000 km², or 3% of the smaller country) is left as it is and reported.
 */
function snapEverything(): string[] {
  const left: string[] = [];
  const area = () => {
    const a: Record<string, number> = {};
    for (const r of Object.values(get().doc!.regions)) if (r.cid) a[r.cid] = (a[r.cid] ?? 0) + r.area;
    return a;
  };
  const pairs = new Set<string>();
  const doc = get().doc!;
  const sizes = area();
  for (const r of Object.values(doc.regions))
    for (const m of engine.neighbors(r.id)) {
      const o = doc.regions[m]?.cid;
      if (!r.cid || !o || o === r.cid || !doc.countries[r.cid] || !doc.countries[o]) continue;
      if ((sizes[r.cid] ?? 0) < TINY_KM2 || (sizes[o] ?? 0) < TINY_KM2) continue;
      pairs.add([r.cid, o].sort().join('|'));
    }
  for (const p of [...pairs].sort()) {
    const [a, b] = p.split('|');
    const before = { doc: get().doc!, geoms: get().geoms };
    const was = area();
    if (!snapBorder(a, b)) continue;
    const now = area();
    const delta = (now[a] ?? 0) - (was[a] ?? 0);
    if (Math.abs(delta) <= 3000 && Math.abs(delta) <= Math.min(was[a] ?? 0, was[b] ?? 0) * 0.03) continue;
    revertTo(before);
    const name = (c: string) => get().doc!.countries[c]?.name ?? c;
    left.push(`${name(a)} – ${name(b)}: left as it is (the snap would move ${Math.round(Math.abs(delta)).toLocaleString()} km²; snap it by hand to decide)`);
  }
  return left;
}

/** Puts back the regions, shapes and countries that changed since `before` (one commit). */
function revertTo(before: { doc: WorldDoc; geoms: Record<number, RegionGeom> }) {
  const { doc, geoms } = get();
  const patch: Patch = { regions: {}, geoms: {}, countries: {} };
  for (const k of new Set([...Object.keys(doc!.regions), ...Object.keys(before.doc.regions)]))
    if (doc!.regions[+k] !== before.doc.regions[+k]) patch.regions![+k] = before.doc.regions[+k] ?? null;
  for (const k of new Set([...Object.keys(geoms), ...Object.keys(before.geoms)]))
    if (geoms[+k] !== before.geoms[+k]) patch.geoms![+k] = before.geoms[+k] ?? null;
  for (const k of new Set([...Object.keys(doc!.countries), ...Object.keys(before.doc.countries)]))
    if (doc!.countries[k] !== before.doc.countries[k]) patch.countries![k] = before.doc.countries[k] ?? null;
  commit('Snap left out', patch);
}

// ── Reviewing ────────────────────────────────────────────────────────────────

const STATUS_WORD: Record<ProposalStatus | 'open', string> = { accepted: 'Accept', refused: 'Refuse', later: 'Later', open: 'Review again' };

function withItem(book: ProposalBook, id: string, change: (p: Proposal) => Proposal, run?: Run): ProposalBook {
  return {
    ...book,
    items: book.items.map((p) => (p.id === id ? change(p) : p)),
    named: run && Object.keys(run.named).length ? { ...book.named, ...run.named } : book.named,
    merged: run && Object.keys(run.merged).length ? { ...book.merged, ...run.merged } : book.merged,
  };
}

/** How the places a change touched look now: if they changed since, taking it back is not safe. */
function printOf(undoPatch: Patch): string {
  const { doc, geoms } = get();
  const parts: string[] = [];
  for (const k of Object.keys(undoPatch.regions ?? {}).sort()) {
    const r = doc!.regions[+k];
    parts.push(r ? `r${k}:${r.cid}:${r.name}:${Math.round(r.area)}` : `r${k}:-`);
  }
  for (const k of Object.keys(undoPatch.geoms ?? {}).sort()) parts.push(`g${k}:${geoms[+k] ? Math.round(geomArea(geoms[+k]) * 1e4) : '-'}`);
  for (const k of Object.keys(undoPatch.countries ?? {}).sort()) {
    const c = doc!.countries[k];
    parts.push(c ? `c${k}:${c.name}:${c.capital ?? ''}` : `c${k}:-`);
  }
  for (const k of Object.keys(undoPatch.cities ?? {}).sort()) {
    const c = doc!.cities[+k];
    parts.push(c ? `t${k}:${c.name}:${c.capital ? 1 : 0}` : `t${k}:-`);
  }
  return parts.join('|');
}

/** Sets where an item stands, with no change to the map (refuse, later, back to review). */
export function setProposalStatus(id: string, status: ProposalStatus | undefined) {
  const book = get().doc?.proposals;
  const p = book?.items.find((x) => x.id === id);
  if (!book || !p || p.status === status) return;
  commit(`${STATUS_WORD[status ?? 'open']} ${id}`, { proposals: withItem(book, id, (x) => ({ ...x, status })) });
  endGroup();
}

let previewSeq = 0;

/**
 * Shows an item on the map: its actions are applied as one undo step, to keep (accept) or to
 * drop (go back). A locked item is shown with what it brings along (see `planFor`). Resolves to
 * the problems met, if any.
 */
export async function previewProposal(id: string, alone = false): Promise<string[]> {
  const { doc, proposalPreview } = get();
  const book = doc?.proposals;
  const p = book?.items.find((x) => x.id === id);
  if (!book || !p) return ['no such proposal'];
  if (proposalPreview) await dropPreview();
  if (p.status === 'accepted') return ['already on the map'];
  const plan = alone ? { needs: [], swap: null, blocked: null } : planFor(book, p);
  if (plan.blocked) return [plan.blocked];
  if (alone) {
    const lock = lockOf(book, p);
    if (lock) return [lock.kind === 'needs' ? `accept ${lock.missing.join(', ').replace(/\|/g, ' or ')} first` : `${lock.taken} is accepted instead`];
  }
  endGroup();
  const group = `proposal:${id}:${++previewSeq}`;
  let run: Run = { problems: [], named: {}, merged: {} };
  const problems: string[] = [];
  await inGroup(group, `Preview ${id}`, async () => {
    let b = book;
    if (plan.swap) {
      const taken = book.items.find((x) => x.id === plan.swap)!;
      commit(`Take back ${taken.id}`, { ...taken.applied!.undo });
    }
    // What it needs first, each seeing the pieces the ones before it named.
    for (const n of plan.needs) {
      const r = await runActions(b, book.items.find((x) => x.id === n)!);
      problems.push(...r.problems.map((x) => `${n}: ${x}`));
      b = { ...b, named: { ...b.named, ...r.named }, merged: { ...b.merged, ...r.merged } };
    }
    run = await runActions(b, p);
    problems.push(...run.problems);
  });
  const top = get().past[get().past.length - 1];
  const changed = top?.group === group;
  useWorld.setState({
    proposalPreview: { id, group: changed ? group : null, problems, named: run.named, merged: run.merged, needs: plan.needs, swap: plan.swap },
  });
  return problems;
}

/** Shows the map as it was before the previewed change (true), or with it again (false). */
export function previewBefore(before: boolean) {
  const pv = get().proposalPreview;
  if (!pv?.group || !!pv.before === before) return;
  if (before) {
    if (get().past[get().past.length - 1]?.group !== pv.group) return;
    undo();
  } else {
    if (get().future[get().future.length - 1]?.group !== pv.group) return;
    redo();
  }
  useWorld.setState({ proposalPreview: { ...pv, before } });
}

/** Leaves the preview: the map goes back to how it was. */
export async function dropPreview() {
  const pv = get().proposalPreview;
  if (!pv) return;
  if (pv.before) {
    // Already undone: it only waits on the redo stack.
    const future = get().future;
    if (future[future.length - 1]?.group === pv.group) useWorld.setState({ future: future.slice(0, -1) });
  } else {
    const top = get().past[get().past.length - 1];
    if (pv.group && top?.group === pv.group) undo();
  }
  useWorld.setState({ proposalPreview: null });
}

/**
 * Keeps what the preview shows: the item is accepted, in the same undo step as its changes. A
 * locked item's preview is dropped and it is accepted again with what it brings along, each a step.
 */
export function keepPreview(): void | Promise<string[]> {
  let pv = get().proposalPreview;
  const book = get().doc?.proposals;
  if (!pv || !book) return;
  if (pv.needs?.length || pv.swap) {
    const id = pv.id;
    return dropPreview().then(() => acceptProposal(id));
  }
  if (pv.before) {
    previewBefore(false);
    pv = get().proposalPreview!;
  }
  const past = get().past;
  const top = past[past.length - 1];
  if (pv.group && top?.group !== pv.group) {
    toast('The map changed during the preview: preview it again to accept it', 'error');
    useWorld.setState({ proposalPreview: null });
    return;
  }
  const undoPatch: Patch = top && pv.group ? { ...top.inv } : {};
  delete undoPatch.proposals;
  const run: Run = { problems: pv.problems, named: pv.named, merged: pv.merged };
  const hasUndo = Object.keys(undoPatch).length > 0;
  const next = withItem(book, pv.id, (x) => ({ ...x, status: 'accepted', applied: hasUndo ? { undo: undoPatch, print: printOf(undoPatch), at: Date.now() } : undefined }), run);
  const label = `Accept ${pv.id}`;
  if (pv.group) {
    void inGroup(pv.group, label, () => commit(label, { proposals: next })).then(() => endGroup());
  } else {
    commit(label, { proposals: next });
    endGroup();
  }
  useWorld.setState({ proposalPreview: null });
}

/** Accepts one item that is not locked: applies it and keeps it. */
async function acceptAlone(id: string): Promise<string[]> {
  const problems = await previewProposal(id, true);
  if (get().proposalPreview?.id === id) keepPreview();
  // keepPreview's last commit lands a tick later: let it, before the next item reads the book.
  await new Promise((r) => setTimeout(r, 0));
  return problems;
}

/** Accepts an item, with what it brings along when it is locked: the variant it replaces is taken back, what it needs is accepted first. */
export async function acceptProposal(id: string): Promise<string[]> {
  const book = get().doc?.proposals;
  const p = book?.items.find((x) => x.id === id);
  if (!book || !p) return ['no such proposal'];
  if (p.status === 'accepted') return ['already on the map'];
  const plan = planFor(book, p);
  if (plan.blocked) return [plan.blocked];
  if (get().proposalPreview) await dropPreview();
  const problems: string[] = [];
  if (plan.swap) takeBack(plan.swap);
  for (const n of plan.needs) problems.push(...(await acceptAlone(n)).map((x) => `${n}: ${x}`));
  problems.push(...(await acceptAlone(id)));
  return problems;
}

/** Whether taking an accepted item back is safe: the places it touched have not changed since. */
export function canTakeBack(p: Proposal): 'ok' | 'changed' | 'no' {
  if (p.status !== 'accepted' || !p.applied) return 'no';
  return printOf(p.applied.undo) === p.applied.print ? 'ok' : 'changed';
}

/** Takes an accepted item back off the map; it goes back to the list to review. */
export function takeBack(id: string) {
  const book = get().doc?.proposals;
  const p = book?.items.find((x) => x.id === id);
  if (!book || !p?.applied) return;
  const deps = dependentsOf(book, id);
  if (deps.length) {
    toast(`${deps.join(', ')} need${deps.length > 1 ? '' : 's'} it: take ${deps.length > 1 ? 'them' : 'it'} back first`, 'error');
    return;
  }
  endGroup();
  const next = withItem(book, id, (x) => ({ ...x, status: undefined, applied: undefined }));
  commit(`Take back ${id}`, { ...p.applied.undo, proposals: next });
  endGroup();
}

/** The decisions as text, to send back to whoever wrote the proposals. */
export function decisionsText(book: ProposalBook): string {
  const by = (s: ProposalStatus | undefined) => book.items.filter((p) => p.status === s).map((p) => p.id);
  const line = (label: string, ids: string[]) => `${label} (${ids.length}): ${ids.join(', ') || '—'}`;
  return [book.title, line('Accepted', by('accepted')), line('Refused', by('refused')), line('Later', by('later')), line('To review', by(undefined))].join('\n');
}

/**
 * Runs map actions written in the plan language ("MOVE 12,13 -> ABC", "CARVE 7 | Name | …")
 * outside any book of proposals (Claude's chat uses it). Returns what could not be done, and
 * the regions created by name (a CARVE's new piece), usable by later actions as "@Name".
 */
export async function runActionList(actions: string[], named: Record<string, number> = {}): Promise<{ problems: string[]; named: Record<string, number> }> {
  const book: ProposalBook = { title: '', parts: {}, items: [], named: { ...named } };
  const run = await runActions(book, { id: 'AI-1', title: '', body: '', actions });
  return { problems: run.problems, named: { ...named, ...run.named } };
}
