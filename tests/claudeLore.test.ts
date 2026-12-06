import { describe, expect, it } from 'vitest';
import type { Polygon } from 'geojson';
import type { WorldDoc } from '../src/types';
import { GeoEngine } from '../src/geo/engine';
import { buildEarthIndex } from '../src/world/origins';
import { countryFacts, countryFactsText, type Ctx } from '../src/world/dossier';
import { batchTargets, lorePrompt, mergeLore, missingTargets, parseLoreAnswer, planLore, splitSections, type LoreTarget } from '../src/world/claudeLore';

const sq = (x: number, y: number, s = 1): Polygon => ({ type: 'Polygon', coordinates: [[[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]]] });

/**
 * A 4×2 strip. The "real world" has two countries, RRR (x < 2) and SSS (x ≥ 2). In this world
 * AAA holds three columns (one taken from SSS), BBB the last one.
 */
function world(): Ctx {
  const geoms: Record<number, Polygon> = {};
  const regions: WorldDoc['regions'] = {};
  for (let i = 0; i < 8; i++) {
    const x = i % 4;
    const y = Math.floor(i / 4);
    geoms[i] = sq(x, y);
    regions[i] = { id: i, name: `R${i}`, cid: x < 3 ? 'AAA' : 'BBB', area: 100, cx: x + 0.5, cy: y + 0.5, vals: { Population: 1000 } };
  }
  regions[2] = { ...regions[2], name: 'Rhin ouest' };
  const doc: WorldDoc = {
    meta: { id: 'w', title: 'Strip', created: 0, modified: 0, source: 'blank' },
    settings: { stats: [{ key: 'Population', scale: true }], fields: ['Langue', 'Président'], palette: [] },
    countries: {
      AAA: { cid: 'AAA', name: 'Aland', color: '#FF0000', stats: {}, fields: { Président: 'Ada' }, capital: 1, notes: 'Founded on a river.\n\n## Origines\nOld words.' },
      BBB: { cid: 'BBB', name: 'Bland', color: '#00FF00', stats: {}, fields: {} },
    },
    regions,
    cities: { 1: { id: 1, name: 'Acity', lng: 0.5, lat: 0.5, capital: true, pop: 5000 }, 2: { id: 2, name: 'Bcity', lng: 3.5, lat: 1.5, capital: false } },
    water: [],
    alliances: [{ id: 'x', name: 'League', color: '#000', members: ['AAA', 'BBB'] }],
  };
  const engine = new GeoEngine();
  engine.build(geoms);
  const earth = buildEarthIndex({
    regions: {
      type: 'FeatureCollection',
      features: Object.values(regions).map((r) => ({ type: 'Feature', properties: { name: r.id === 2 ? 'Pfalz' : `R${r.id}`, cid: (r.id % 4) < 2 ? 'RRR' : 'SSS' }, geometry: geoms[r.id] })),
    },
    countries: [
      { cid: 'RRR', name: 'Realand' },
      { cid: 'SSS', name: 'Sealand' },
    ],
  });
  return { doc, geoms, engine, earth, lang: 'en', iso2: {}, owners: { 1: 'AAA', 2: 'BBB' } };
}

describe('country facts', () => {
  it('knows where its land lies in the real world, its borders and what lies on each side', () => {
    const ctx = world();
    const f = countryFacts(ctx, 'AAA')!;
    expect(f.area).toBe(600);
    expect(f.pop).toBe(6000);
    expect(f.capital?.name).toBe('Acity');
    expect(f.real.map((s) => [s.code, Math.round(s.share * 3)])).toEqual([
      ['RRR', 2],
      ['SSS', 1],
    ]);
    const b = f.neighbours.find((n) => n.cid === 'BBB')!;
    expect(Math.round(b.km)).toBeGreaterThan(200);
    expect(b.ours.map((r) => r.id).sort()).toEqual([2, 6]);
    expect(b.theirs.map((r) => r.id).sort()).toEqual([3, 7]);
    // Bland stands for the real Sealand (most of its land), part of which Aland holds.
    const g = countryFacts(ctx, 'BBB')!;
    expect(g.counterpart?.code).toBe('SSS');
    expect(g.lost.map((l) => [l.cid, l.regions.map((r) => r.id).sort()])).toEqual([['AAA', [2, 6]]]);
    const text = countryFactsText(ctx, f);
    expect(text).toContain('Rhin ouest [Pfalz]');
    expect(text).toContain('Alliances: League');
  });
});

describe('lore with Claude', () => {
  it('asks in batches, countries first', () => {
    const t: LoreTarget[] = [{ kind: 'region', id: 1 }, ...Array.from({ length: 13 }, (_, i) => ({ kind: 'country' as const, cid: `C${i}` }))];
    const b = batchTargets(t, 12);
    expect(b.map((x) => x.length)).toEqual([12, 1, 1]);
    expect(b[0][0].kind).toBe('country');
    expect(b[2][0].kind).toBe('region');
  });

  it('writes a request with the premise, the format and the dossier', () => {
    const ctx = world();
    ctx.doc.bible = 'Borders follow rivers.';
    const p = lorePrompt(ctx, [{ kind: 'country', cid: 'AAA' }, { kind: 'region', id: 7 }], { lang: 'fr' });
    expect(p).toContain('Write in French');
    expect(p).toContain('> Borders follow rivers.');
    expect(p).toContain('=== COUNTRY AAA | Aland');
    expect(p).toContain('## COUNTRY AAA | Aland');
    expect(p).toContain('## REGION 7 | R7');
    expect(p).toContain('Langue: —');
    expect(p).toContain('## Origines');
    expect(p).not.toContain('=== WORLD');
  });

  it('quotes what written neighbours say of their borders, so the next batch agrees with them', () => {
    const ctx = world();
    ctx.doc.countries.AAA.notes = 'Intro.\n\n## Origines\nOld.\n\n## Frontières\nThe Blue river parts us from Bland.';
    const p = lorePrompt(ctx, [{ kind: 'country', cid: 'BBB' }], { lang: 'fr' });
    expect(p).toContain('Neighbours already written');
    expect(p).toContain('- Aland (AAA): Frontières: The Blue river parts us from Bland.');
    expect(p).not.toContain('Old.');
    // A neighbour asked for in the same batch is not quoted.
    expect(lorePrompt(ctx, [{ kind: 'country', cid: 'BBB' }, { kind: 'country', cid: 'AAA' }], { lang: 'fr' })).not.toContain('Neighbours already written');
  });

  it('reads blocks out of a whole pasted answer, details and a cut-off last block included', () => {
    const answer = [
      'Sure! Here is the lore:',
      '```',
      '=== COUNTRY AAA | Aland',
      'Langue : aländais',
      'Capital: not a field, so text',
      '## Frontières',
      'The river.',
      '',
      '=== REGION 7 | R7',
      'Hills.',
      '=== CITY 2 | Bcity',
      'A port that was cut',
    ].join('\n');
    const { blocks, ended } = parseLoreAnswer(answer, ['Langue', 'Président']);
    expect(ended).toBe(false);
    expect(blocks.map((b) => [b.kind, b.key, b.complete])).toEqual([
      ['country', 'AAA', true],
      ['region', '7', true],
      ['city', '2', false],
    ]);
    expect(blocks[0].fields).toEqual({ Langue: 'aländais' });
    expect(blocks[0].text.startsWith('Capital: not a field')).toBe(true);
  });

  it('keeps what was written and adds the new sections, or replaces it, as one patch', () => {
    const ctx = world();
    const answer = '=== COUNTRY AAA | Aland\nLangue: aländais\nPrésident: Bob\nA new opening.\n## Origines\nNew words.\n## Frontières\nThe river.\n=== REGION 7 | R7\nHills.\n=== END';
    const { blocks, ended } = parseLoreAnswer(answer, ctx.doc.settings.fields);
    expect(ended).toBe(true);
    const keep = planLore(ctx.doc, blocks, 'keep');
    const a = keep.patch.countries!.AAA!;
    expect(splitSections(a.notes!).map((s) => s.head)).toEqual([null, 'Origines', 'Frontières']);
    expect(a.notes).toContain('Old words.');
    expect(a.notes).not.toContain('New words.');
    expect(a.notes).not.toContain('A new opening.');
    expect(a.fields).toEqual({ Président: 'Ada', Langue: 'aländais' });
    expect(keep.patch.regions![7]!.notes).toBe('Hills.');
    expect(keep.changes.map((c) => c.status)).toEqual(['added', 'new']);

    const rep = planLore(ctx.doc, blocks, 'replace');
    expect(rep.patch.countries!.AAA!.notes).toContain('New words.');
    expect(rep.patch.countries!.AAA!.fields.Président).toBe('Bob');
    expect(missingTargets(ctx.doc, [{ kind: 'country', cid: 'AAA' }, { kind: 'country', cid: 'BBB' }], rep)).toEqual([{ kind: 'country', cid: 'BBB' }]);
  });

  it('proposes a premise when the world has none, and names what it does not know', () => {
    const ctx = world();
    expect(lorePrompt(ctx, [{ kind: 'country', cid: 'BBB' }], { lang: 'en' })).toContain('=== WORLD');
    const { blocks } = parseLoreAnswer('=== WORLD\nRivers rule.\n=== COUNTRY ZZZ | Nowhere\nText\n=== COUNTRY x | bland\nFound by name.\n=== END');
    const plan = planLore(ctx.doc, blocks, 'keep');
    expect(plan.patch.bible).toBe('Rivers rule.');
    expect(plan.unknown).toEqual(['ZZZ Nowhere']);
    expect(plan.patch.countries!.BBB!.notes).toBe('Found by name.');
  });

  it('merges lore section by section', () => {
    expect(mergeLore('', 'X', 'keep')).toBe('X');
    expect(mergeLore('Intro', '## A\nnew', 'keep')).toBe('Intro\n\n## A\nnew');
    expect(mergeLore('## A\nold', '## a\nnew\n## B\nb', 'keep')).toBe('## A\nold\n\n## B\nb');
  });
});
