import { beforeEach, describe, expect, it } from 'vitest';
import type { Polygon } from 'geojson';
import type { WorldBundle } from '../src/types';
import { useWorld, loadWorld, undo, redo, currentBundle } from '../src/world/store';
import { readProposals, previewProposal, previewBefore, keepPreview, dropPreview, acceptProposal, setProposalStatus, takeBack, canTakeBack, decisionsText, describeAction, lockOf, dependentsOf, planFor, changeBounds } from '../src/world/proposals';
import { exportAmap, importAmap } from '../src/io/amap';

const sq = (x: number, y: number, s = 1): Polygon => ({ type: 'Polygon', coordinates: [[[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]]] });

const REPORT = `# Partie T — Test

Ce que fait cette partie.

## Ouest

### T-1 — Le R1 passe à Bland
**Ce qui change** : R1.
**Confiance** : haute

### T-2 — Découper le sud de R0
**Confiance** : faible
#### Détail
Un sous-titre reste dans l'item.

## Données

### T-3 — Fusion et nom
Texte.

## Tableau
| a | b |
`;

const PLAN = `[T-1] MOVE 1 -> BBB
[T-2] CARVE 0 | Sud | 0,1 1,1 1,1.4 0,1.4
[T-2] MOVE @Sud -> BBB          (remarque)
[T-2] POP REGION @Sud -> 30
[T-3] MERGE 2 -> 3
[T-3] RENAME REGION 3 -> Grand R3
[T-9] RENAME COUNTRY AAA -> Alland
[T-4] NEW CCC | Cland | Bville | cl
[T-4] MOVE 3 -> CCC
`;

function world(): WorldBundle {
  const geoms = { 0: sq(0, 1), 1: sq(1, 1), 2: sq(0, 0), 3: sq(1, 0) };
  const regions = Object.fromEntries(
    Object.keys(geoms).map((k) => {
      const id = Number(k);
      return [id, { id, name: `R${id}`, cid: id < 2 ? 'AAA' : 'BBB', area: 12300, cx: 0, cy: 0, vals: { Population: 100 } }];
    }),
  );
  return {
    doc: {
      meta: { id: 't', title: 'T', created: 0, modified: 0, source: 'blank' },
      settings: { stats: [{ key: 'Population', scale: true }], fields: [], palette: ['#ff0000', '#00ff00', '#0000ff'] },
      countries: {
        AAA: { cid: 'AAA', name: 'Aland', color: '#ff0000', stats: {}, fields: {} },
        BBB: { cid: 'BBB', name: 'Bland', color: '#00ff00', stats: {}, fields: {} },
      },
      regions,
      cities: { 0: { id: 0, name: 'Bville', lng: 1.5, lat: 0.5, capital: false } },
      water: [],
      alliances: [],
      proposals: readProposals('Test', [REPORT], PLAN),
    },
    geoms,
    flags: {},
  };
}

const S = () => useWorld.getState();
const item = (id: string) => S().doc!.proposals!.items.find((p) => p.id === id)!;

describe('reading a report', () => {
  it('splits items, groups, confidence and actions', () => {
    const b = readProposals('Test', [REPORT], PLAN);
    expect(b.items.map((p) => p.id)).toEqual(['T-1', 'T-2', 'T-3', 'T-9', 'T-4']);
    expect(b.parts.T.title).toBe('Partie T — Test');
    expect(b.parts.T.intro).toContain('Ce que fait cette partie');
    expect(b.parts.T.intro).toContain('## Tableau');
    const [t1, t2, t3, t9] = b.items;
    expect(t1).toMatchObject({ title: 'Le R1 passe à Bland', group: 'Ouest', confidence: 'high', actions: ['MOVE 1 -> BBB'] });
    expect(t2.confidence).toBe('low');
    expect(t2.body).toContain('#### Détail');
    expect(t2.actions[1]).toBe('MOVE @Sud -> BBB');
    expect(t3.group).toBe('Données');
    expect(t9.title).toBe('T-9');
  });
});

describe('reviewing', () => {
  beforeEach(() => loadWorld(world()));

  it('previews, then goes back', async () => {
    expect(await previewProposal('T-1')).toEqual([]);
    expect(S().doc!.regions[1].cid).toBe('BBB');
    expect(item('T-1').status).toBeUndefined();
    await dropPreview();
    expect(S().doc!.regions[1].cid).toBe('AAA');
    expect(S().past.length).toBe(0);
  });

  it('accepts in one undo step, with undo and redo', async () => {
    await previewProposal('T-2');
    keepPreview();
    await Promise.resolve();
    await Promise.resolve();
    const sud = Object.values(S().doc!.regions).find((r) => r.name === 'Sud')!;
    expect(sud.cid).toBe('BBB');
    expect(sud.vals?.Population).toBe(30);
    expect(S().doc!.regions[0].vals?.Population).toBe(70);
    expect(item('T-2').status).toBe('accepted');
    expect(S().doc!.proposals!.named?.Sud).toBe(sud.id);
    expect(S().past.length).toBe(1);
    expect(S().past[0].label).toBe('Accept T-2');
    undo();
    expect(S().doc!.regions[sud.id]).toBeUndefined();
    expect(item('T-2').status).toBeUndefined();
    redo();
    expect(S().doc!.regions[sud.id].cid).toBe('BBB');
    expect(item('T-2').status).toBe('accepted');
  });

  it('takes an accepted item back, and knows when the map changed since', async () => {
    await acceptProposal('T-1');
    await new Promise((r) => setTimeout(r, 0));
    expect(canTakeBack(item('T-1'))).toBe('ok');
    takeBack('T-1');
    expect(S().doc!.regions[1].cid).toBe('AAA');
    expect(item('T-1').status).toBeUndefined();
    await acceptProposal('T-1');
    await new Promise((r) => setTimeout(r, 0));
    await acceptProposal('T-3'); // renames nothing T-1 touched
    await new Promise((r) => setTimeout(r, 0));
    expect(canTakeBack(item('T-1'))).toBe('ok');
    useWorld.setState({});
    const { transferRegions } = await import('../src/world/store');
    transferRegions([1], 'AAA');
    expect(canTakeBack(item('T-1'))).toBe('changed');
  });

  it('merges keep the target, and later actions follow merged ids', async () => {
    await acceptProposal('T-3');
    await new Promise((r) => setTimeout(r, 0));
    expect(S().doc!.regions[2]).toBeUndefined();
    expect(S().doc!.regions[3].name).toBe('Grand R3');
    expect(S().doc!.proposals!.merged?.[2]).toBe(3);
    expect(describeAction(S().doc!, S().doc!.proposals!, 'MOVE 2 -> AAA')).toBe('Give Grand R3 to Aland');
  });

  it('gives a new country the capital it names, once it has its land', async () => {
    expect(await acceptProposal('T-4')).toEqual([]);
    await new Promise((r) => setTimeout(r, 0));
    expect(S().doc!.countries.CCC.capital).toBe(0);
    expect(S().doc!.cities[0].capital).toBe(true);
  });

  it('a carved piece larger than the rest still leaves the region its id', async () => {
    const w = world();
    w.doc.proposals = readProposals('C', [], '[T-5] CARVE 0 | Grand | 0,1 1,1 1,1.8 0,1.8\n[T-6] MOVE 0 -> BBB\n');
    loadWorld(w);
    expect(await acceptProposal('T-5')).toEqual([]);
    await new Promise((r) => setTimeout(r, 0));
    const big = S().doc!.proposals!.named!.Grand;
    expect(big).not.toBe(0);
    expect(S().doc!.regions[big].area).toBeGreaterThan(S().doc!.regions[0].area);
    expect(S().doc!.regions[0].name).toBe('R0');
  });

  it('frames what a change touched, in preview and once accepted', async () => {
    const book = () => S().doc!.proposals!;
    // T-2 cuts R0 (its neighbour R1's outline is touched too), never the whole of Bland it gives to.
    await previewProposal('T-2');
    const inside = (x: number[] | null) => !!x && x[0] >= 0 && x[1] >= 1 && x[2] <= 2 && x[3] <= 2 && x[0] === 0;
    expect(inside(changeBounds(book(), item('T-2')))).toBe(true);
    keepPreview();
    await new Promise((r) => setTimeout(r, 0));
    expect(inside(changeBounds(book(), item('T-2')))).toBe(true);
    await previewProposal('T-1');
    expect(changeBounds(book(), item('T-1'))).toEqual([1, 1, 2, 2]);
  });

  it('keeps statuses in the saved file', async () => {
    setProposalStatus('T-9', 'refused');
    setProposalStatus('T-3', 'later');
    await acceptProposal('T-1');
    await new Promise((r) => setTimeout(r, 0));
    const back = importAmap(await exportAmap(currentBundle()), 't.map');
    const items = back.doc.proposals!.items;
    expect(items.find((p) => p.id === 'T-9')!.status).toBe('refused');
    expect(items.find((p) => p.id === 'T-3')!.status).toBe('later');
    expect(items.find((p) => p.id === 'T-1')!.applied?.undo.regions?.[1]?.cid).toBe('AAA');
    expect(decisionsText(back.doc.proposals!)).toContain('Accepted (1): T-1');
  });
});

describe('locks', () => {
  beforeEach(() => {
    const w = world();
    w.doc.proposals = readProposals('L', [REPORT], PLAN + '[T-3] NEEDS T-1|T-9, T-2\n[T-2b] RENAME REGION 0 -> Autre\n');
    loadWorld(w);
  });

  it('unlocks an item once what it needs is accepted', async () => {
    const book = () => S().doc!.proposals!;
    expect(lockOf(book(), item('T-3'))).toEqual({ kind: 'needs', missing: ['T-1|T-9', 'T-2'] });
    await acceptProposal('T-9');
    await new Promise((r) => setTimeout(r, 0));
    expect(lockOf(book(), item('T-3'))).toEqual({ kind: 'needs', missing: ['T-2'] });
    await acceptProposal('T-2');
    await new Promise((r) => setTimeout(r, 0));
    expect(lockOf(book(), item('T-3'))).toBeNull();
    await acceptProposal('T-3');
    await new Promise((r) => setTimeout(r, 0));
    expect(dependentsOf(book(), 'T-2')).toEqual(['T-3']);
    takeBack('T-2');
    expect(item('T-2').status).toBe('accepted');
  });

  it('a locked item brings what it needs along, in preview and when accepted', async () => {
    expect(planFor(S().doc!.proposals!, item('T-3'))).toEqual({ needs: ['T-1', 'T-2'], swap: null, blocked: null });
    expect(await previewProposal('T-3')).toEqual([]);
    expect(S().doc!.regions[1].cid).toBe('BBB'); // T-1, shown with it
    expect(S().doc!.regions[2]).toBeUndefined(); // T-3 itself
    await dropPreview();
    expect(S().doc!.regions[1].cid).toBe('AAA');
    expect(S().doc!.regions[2]).toBeDefined();
    expect(await acceptProposal('T-3')).toEqual([]);
    await new Promise((r) => setTimeout(r, 0));
    expect(['T-1', 'T-2', 'T-3'].map((x) => item(x).status)).toEqual(['accepted', 'accepted', 'accepted']);
    expect(item('T-9').status).toBeUndefined();
  });

  it('a refused need is not brought along', () => {
    setProposalStatus('T-1', 'refused');
    expect(planFor(S().doc!.proposals!, item('T-3')).needs).toEqual(['T-9', 'T-2']);
  });

  it('shows the map before and after a preview', async () => {
    await previewProposal('T-1');
    expect(S().doc!.regions[1].cid).toBe('BBB');
    previewBefore(true);
    expect(S().doc!.regions[1].cid).toBe('AAA');
    previewBefore(false);
    expect(S().doc!.regions[1].cid).toBe('BBB');
    previewBefore(true);
    keepPreview();
    await new Promise((r) => setTimeout(r, 0));
    expect(S().doc!.regions[1].cid).toBe('BBB');
    expect(item('T-1').status).toBe('accepted');
    await previewProposal('T-2');
    previewBefore(true);
    await dropPreview();
    expect(S().future.length).toBe(0);
    expect(Object.values(S().doc!.regions).some((r) => r.name === 'Sud')).toBe(false);
  });

  it('items that do the same land another way lock each other', async () => {
    const w = world();
    w.doc.proposals = readProposals('X', [], '[T-1] MOVE 1 -> BBB\n[T-7] RENAME REGION 1 -> Sept\n[T-7] EXCLUDES T-1\n');
    loadWorld(w);
    await acceptProposal('T-1');
    await new Promise((r) => setTimeout(r, 0));
    expect(lockOf(S().doc!.proposals!, item('T-7'))).toEqual({ kind: 'variant', taken: 'T-1' });
    takeBack('T-1');
    await acceptProposal('T-7');
    await new Promise((r) => setTimeout(r, 0));
    expect(lockOf(S().doc!.proposals!, item('T-1'))).toEqual({ kind: 'variant', taken: 'T-7' });
  });

  it('never hands out a freed region id again, and a merged piece is found by its name', async () => {
    const w = world();
    w.doc.proposals = readProposals('I', [], '[T-1] CARVE 0 | A | 0,1 1,1 1,1.3 0,1.3\n[T-1] MERGE @A -> 1\n[T-2] CARVE 0 | B | 0,1.5 1,1.5 1,1.8 0,1.8\n[T-3] RENAME REGION @A -> Un\n');
    loadWorld(w);
    await acceptProposal('T-1');
    await new Promise((r) => setTimeout(r, 0));
    const a = S().doc!.proposals!.named!.A;
    expect(S().doc!.regions[a]).toBeUndefined();
    await acceptProposal('T-2');
    await new Promise((r) => setTimeout(r, 0));
    expect(S().doc!.proposals!.named!.B).not.toBe(a);
    expect(await acceptProposal('T-3')).toEqual([]);
    await new Promise((r) => setTimeout(r, 0));
    expect(S().doc!.regions[1].name).toBe('Un');
  });

  it('a variant needs what its item needs', () => {
    const b = readProposals('V', [REPORT], PLAN + '[T-2] NEEDS T-1\n[T-2b] RENAME REGION 0 -> Autre\n');
    expect(b.items.find((p) => p.id === 'T-2b')!.needs).toEqual(['T-1']);
  });

  it('variants exclude each other, and choosing the other one swaps them', async () => {
    const book = () => S().doc!.proposals!;
    expect(item('T-2b').variantOf).toBe('T-2');
    await acceptProposal('T-2b');
    await new Promise((r) => setTimeout(r, 0));
    expect(S().doc!.regions[0].name).toBe('Autre');
    expect(lockOf(book(), item('T-2'))).toEqual({ kind: 'variant', taken: 'T-2b' });
    expect(planFor(book(), item('T-2'))).toEqual({ needs: [], swap: 'T-2b', blocked: null });
    expect(await acceptProposal('T-2')).toEqual([]);
    await new Promise((r) => setTimeout(r, 0));
    expect(item('T-2b').status).toBeUndefined();
    expect(item('T-2').status).toBe('accepted');
    expect(S().doc!.regions[0].name).toBe('R0');
  });
});
