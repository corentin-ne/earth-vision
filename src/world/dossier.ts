// What the map already knows about a country, a region or a city: its land and where that land
// lies in the real world, what it gained and lost compared to the real world, its borders and
// what lies on each side, its cities, ties and lore. Shown above the lore, and handed to Claude
// so the stories it writes agree with the map.
import type { City, Region, RegionGeom, WorldDoc } from '../types';
import type { GeoEngine } from '../geo/engine';
import { bbox, pointInGeom } from '../geo/engine';
import { realCityPop, realCountryName, realSharesOf, type EarthIndex, type RealShare as PlaceShare } from './origins';

export interface Ctx {
  doc: WorldDoc;
  geoms: Record<number, RegionGeom>;
  engine: GeoEngine;
  /** The real-world index; without it the facts say nothing of the real world. */
  earth: EarthIndex | null;
  /** Language of the names of real countries ("fr"). */
  lang: string;
  iso2: Record<string, string>;
  /** City id → owning country, see cityOwnersOf. */
  owners: Record<number, string>;
}

export interface RealShare {
  /** Today's country, its code and readable name. */
  code: string;
  country: string;
  /** Share of the land, 0–1. */
  share: number;
  /** The world's regions on that land. */
  regions: Region[];
}

export interface Neighbour {
  /** '' for unclaimed land. */
  cid: string;
  name: string;
  km: number;
  ours: Region[];
  theirs: Region[];
}

export interface CountryFacts {
  cid: string;
  name: string;
  area: number;
  /** Population, when the world keeps one. */
  pop?: number;
  capital?: City;
  /** Biggest first, the capital first of all. */
  cities: City[];
  regions: Region[];
  states: { name: string; regions: number }[];
  /** Where its land lies in the real world, biggest share first. */
  real: RealShare[];
  /** The real country it stands for (same code, or most of its land), when there is one. */
  counterpart?: { code: string; name: string };
  /** Land of that real country held by others in this world. */
  lost: { cid: string; name: string; regions: Region[] }[];
  neighbours: Neighbour[];
  coastKm: number;
  alliances: string[];
  overlord?: string;
  vassals: string[];
  /** Regions it occupies abroad / its regions occupied by others. */
  occupies: Region[];
  occupiedBy: { name: string; regions: Region[] }[];
  fields: Record<string, string>;
  lore: string;
}

/** Biggest first; cities without a population are ranked by the real city at the same place. */
function rankCities(ctx: Ctx, cities: City[]): City[] {
  const size = (c: City) => c.pop ?? (ctx.earth ? realCityPop(ctx.earth, c.lng, c.lat) : 0);
  return cities.map((c) => [c, size(c)] as const).sort((a, b) => b[1] - a[1] || a[0].name.localeCompare(b[0].name)).map(([c]) => c);
}

/** The real places under a region (with its shape, so a merged region names all of them). */
export function sharesOf(ctx: Ctx, r: Region): PlaceShare[] {
  return ctx.earth ? realSharesOf(ctx.earth, r, ctx.geoms[r.id]) : [];
}

/** Today's countries under a region, with their share of it. */
function countriesUnder(ctx: Ctx, r: Region): Map<string, number> {
  const out = new Map<string, number>();
  for (const s of sharesOf(ctx, r)) out.set(s.country, (out.get(s.country) ?? 0) + s.share);
  return out;
}

export { cityOwnersOf } from './owners';

function popKey(doc: WorldDoc): { key: string; scale: boolean } | null {
  const s = doc.settings.stats.find((x) => /^pop/i.test(x.key));
  return s ? { key: s.key, scale: s.scale } : null;
}

export function countryFacts(ctx: Ctx, cid: string): CountryFacts | null {
  const { doc, engine, earth } = ctx;
  const c = doc.countries[cid];
  if (!c) return null;
  const regions = Object.values(doc.regions)
    .filter((r) => r.cid === cid)
    .sort((a, b) => b.area - a.area);
  const area = regions.reduce((t, r) => t + r.area, 0);
  const pk = popKey(doc);
  const pop = pk ? (pk.scale ? regions.reduce((t, r) => t + (r.vals?.[pk.key] ?? 0), 0) : c.stats[pk.key]) : undefined;
  const ranked = rankCities(
    ctx,
    Object.values(doc.cities).filter((x) => ctx.owners[x.id] === cid && !x.hidden),
  );
  const cities = [...ranked.filter((x) => x.id === c.capital), ...ranked.filter((x) => x.id !== c.capital)];
  const capital = c.capital != null ? doc.cities[c.capital] : undefined;

  const states = Object.entries(c.states ?? {})
    .map(([k, s]) => ({ name: s.name, regions: regions.filter((r) => r.state === k).length }))
    .filter((s) => s.regions)
    .sort((a, b) => b.regions - a.regions);

  // The real world under its land.
  const real: RealShare[] = [];
  let counterpart: CountryFacts['counterpart'];
  const lost: CountryFacts['lost'] = [];
  if (earth) {
    const by = new Map<string, RealShare>();
    const add = (code: string, r: Region, part: number, list: boolean) => {
      let s = by.get(code);
      if (!s) by.set(code, (s = { code, country: code ? realCountryName(earth, code, ctx.lang, ctx.iso2) : '', share: 0, regions: [] }));
      s.share += area ? (r.area * part) / area : 0;
      if (list) s.regions.push(r);
    };
    for (const r of regions) {
      const under = [...countriesUnder(ctx, r)].sort((a, b) => b[1] - a[1]);
      const known = under.reduce((t, [, v]) => t + v, 0);
      // What is not over any real division was raised from the sea.
      if (known < 0.75) add('', r, 1 - known, !under.length || under[0][1] < 0.25);
      under.forEach(([code, v], i) => add(code, r, v, i === 0 || v >= 0.25));
    }
    real.push(...[...by.values()].sort((a, b) => b.share - a.share));
    // The real country it stands for: the same code, else the one under most of its land.
    const same = by.get(cid) ?? (earth.countryNames[cid] ? { code: cid } : null);
    const main = real.find((s) => s.code);
    const code = same?.code ?? (main && main.share >= 0.5 ? main.code : undefined);
    if (code) {
      counterpart = { code, name: realCountryName(earth, code, ctx.lang, ctx.iso2) };
      const held = new Map<string, Region[]>();
      for (const r of Object.values(doc.regions)) {
        if (r.cid === cid || (countriesUnder(ctx, r).get(code) ?? 0) < 0.25) continue;
        const l = held.get(r.cid);
        if (l) l.push(r);
        else held.set(r.cid, [r]);
      }
      for (const [k, rs] of held) lost.push({ cid: k, name: k ? doc.countries[k]?.name ?? k : '', regions: rs.sort((a, b) => b.area - a.area) });
      lost.sort((a, b) => b.regions.reduce((t, r) => t + r.area, 0) - a.regions.reduce((t, r) => t + r.area, 0));
    }
  }

  const owner = (rid: number) => doc.regions[rid]?.cid ?? '';
  const f = engine.frontier(cid, owner);
  const neighbours: Neighbour[] = [...f.with]
    .map(([k, v]) => ({
      cid: k,
      name: k ? doc.countries[k]?.name ?? k : '',
      km: v.km,
      ours: [...v.ours].map((id) => doc.regions[id]).filter(Boolean).sort((a, b) => b.area - a.area),
      theirs: [...v.theirs].map((id) => doc.regions[id]).filter(Boolean).sort((a, b) => b.area - a.area),
    }))
    .sort((a, b) => b.km - a.km);

  const alliances = doc.alliances.filter((a) => a.members.includes(cid)).map((a) => a.name);
  const vassals = Object.values(doc.countries)
    .filter((x) => x.overlord === cid)
    .map((x) => x.name);
  const occupies = Object.values(doc.regions).filter((r) => r.occ === cid && r.cid !== cid);
  const occBy = new Map<string, Region[]>();
  for (const r of regions) if (r.occ && r.occ !== cid) (occBy.get(r.occ) ?? occBy.set(r.occ, []).get(r.occ)!).push(r);

  return {
    cid,
    name: c.name,
    area,
    pop,
    capital,
    cities,
    regions,
    states,
    real,
    counterpart,
    lost,
    neighbours,
    coastKm: f.coastKm,
    alliances,
    overlord: c.overlord ? doc.countries[c.overlord]?.name : undefined,
    vassals,
    occupies,
    occupiedBy: [...occBy].map(([k, rs]) => ({ name: doc.countries[k]?.name ?? k, regions: rs })),
    fields: c.fields,
    lore: c.notes ?? '',
  };
}

export interface RegionFacts {
  region: Region;
  country?: { cid: string; name: string };
  state?: string;
  /** The real divisions under it, biggest share first. */
  real: (PlaceShare & { countryName: string })[];
  /** Neighbouring regions, with their country when it is another one. */
  neighbours: { region: Region; country?: string }[];
  cities: City[];
  coast: boolean;
}

export function regionFacts(ctx: Ctx, id: number): RegionFacts | null {
  const { doc, engine, earth } = ctx;
  const r = doc.regions[id];
  if (!r) return null;
  const c = doc.countries[r.cid];
  const real = earth ? sharesOf(ctx, r).map((p) => ({ ...p, countryName: realCountryName(earth, p.country, ctx.lang, ctx.iso2) })) : [];
  const g = ctx.geoms[id];
  const box = g ? bbox(g) : null;
  const cities = box
    ? rankCities(ctx, Object.values(doc.cities)
        .filter((x) => !x.hidden && x.lng >= box[0] && x.lng <= box[2] && x.lat >= box[1] && x.lat <= box[3] && pointInGeom([x.lng, x.lat], g!)))
    : [];
  const f = engine.frontier(`#${id}`, (rid) => (rid === id ? `#${id}` : String(rid)));
  return {
    region: r,
    country: c ? { cid: c.cid, name: c.name } : undefined,
    state: r.state ? c?.states?.[r.state]?.name : undefined,
    real,
    neighbours: [...f.with.keys()]
      .map((k) => doc.regions[Number(k)])
      .filter(Boolean)
      .map((n) => ({ region: n, country: n.cid !== r.cid ? doc.countries[n.cid]?.name ?? (n.cid ? n.cid : undefined) : undefined })),
    cities,
    coast: f.coastKm > 0,
  };
}

export interface CityFacts {
  city: City;
  country?: { cid: string; name: string };
  region?: Region;
  capital: boolean;
}

export function cityFacts(ctx: Ctx, id: number): CityFacts | null {
  const { doc } = ctx;
  const city = doc.cities[id];
  if (!city) return null;
  const cid = ctx.owners[id];
  const c = cid ? doc.countries[cid] : undefined;
  let region: Region | undefined;
  for (const r of Object.values(doc.regions)) {
    if (r.cid !== cid) continue;
    const g = ctx.geoms[r.id];
    if (g && pointInGeom([city.lng, city.lat], g)) {
      region = r;
      break;
    }
  }
  return { city, country: c ? { cid: c.cid, name: c.name } : undefined, region, capital: !!c && c.capital === id };
}

// ── As text ──────────────────────────────────────────────────────────────────

const int = (n: number) => Math.round(n).toLocaleString('en-US');
const km = (n: number) => `${int(n)} km`;

/** "Paris, Lyon, Marseille and 12 more" */
export function listNames(names: string[], max = 12): string {
  if (names.length <= max) return names.join(', ');
  return `${names.slice(0, max).join(', ')} and ${names.length - max} more`;
}

/** The real divisions under a region in a few words: "Rheinland-Pfalz + Saarland". */
export function realLabel(shares: PlaceShare[]): string {
  const main = shares.filter((s, i) => i === 0 || s.share >= 0.2).slice(0, 3);
  const rest = shares.length - main.length;
  const covered = main.reduce((t, s) => t + s.share, 0);
  return main.map((s) => s.name).join(' + ') + (rest > 0 && covered < 0.7 ? ` + ${rest} more` : '');
}

/** A region's name, with the real divisions under it when they differ: "Palatinat [Rheinland-Pfalz + Saarland]". */
export function regionLabel(ctx: Ctx, r: Region): string {
  const real = realLabel(sharesOf(ctx, r));
  return real && real !== r.name ? `${r.name} [${real}]` : r.name;
}

/** The country's facts as plain lines, for Claude (and for copying). */
export function countryFactsText(ctx: Ctx, f: CountryFacts, opts: { maxRegions?: number } = {}): string {
  const max = opts.maxRegions ?? 14;
  const L: string[] = [];
  const head = [f.capital ? `Capital: ${f.capital.name}` : 'No capital', `Area: ${km(f.area)}²`, f.pop != null ? `Population: ${int(f.pop)}` : null, `${f.regions.length} regions`];
  L.push(head.filter(Boolean).join(' · '));
  const ties = [f.alliances.length ? `Alliances: ${f.alliances.join(', ')}` : null, f.overlord ? `Vassal of ${f.overlord}` : null, f.vassals.length ? `Overlord of: ${f.vassals.join(', ')}` : null].filter(Boolean);
  if (ties.length) L.push(ties.join(' · '));
  if (f.states.length) L.push(`States: ${f.states.map((s) => s.name).join(', ')}`);
  if (f.real.length) {
    L.push('Its land in the real world (today’s countries):');
    for (const s of f.real) {
      const pct = s.share >= 0.01 ? `${Math.round(s.share * 100)}%` : '<1%';
      L.push(`- ${s.code ? `${s.country} (${s.code})` : 'Land not on the real map (raised from the sea)'} ${pct}: ${listNames(s.regions.map((r) => regionLabel(ctx, r)), max)}`);
    }
  }
  if (f.counterpart && f.lost.length) {
    L.push(`Land of the real ${f.counterpart.name} held by others here:`);
    for (const l of f.lost) L.push(`- ${l.cid ? `${l.name} (${l.cid})` : 'nobody (unclaimed)'}: ${listNames(l.regions.map((r) => regionLabel(ctx, r)), max)}`);
  }
  if (f.neighbours.length || f.coastKm) {
    L.push('Borders (the regions along each one, ours | theirs):');
    for (const n of f.neighbours)
      L.push(`- ${n.cid ? `${n.name} (${n.cid})` : 'unclaimed land'}, ${km(n.km)}: ${listNames(n.ours.map((r) => regionLabel(ctx, r)), 8)} | ${listNames(n.theirs.map((r) => regionLabel(ctx, r)), 8)}`);
    if (f.coastKm > 1) L.push(`- coast or shore (sea, lakes, wide rivers): ${km(f.coastKm)}`);
  }
  if (f.occupies.length) L.push(`Occupies abroad: ${listNames(f.occupies.map((r) => r.name))}`);
  for (const o of f.occupiedBy) L.push(`Occupied by ${o.name}: ${listNames(o.regions.map((r) => r.name))}`);
  if (f.cities.length) L.push(`Main cities: ${f.cities.slice(0, 10).map((c) => `${c.name}${c.pop ? ` (${int(c.pop)})` : ''}`).join(', ')}`);
  return L.join('\n');
}
