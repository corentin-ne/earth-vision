import { describe, expect, it } from 'vitest';
import type { Polygon } from 'geojson';
import type { WorldBundle } from '../src/types';
import { sseReader } from '../src/ai/client';
import { buildParts, DEFAULT_PARTS, fill } from '../src/ai/prompt';
import { useWorld, loadWorld, undo } from '../src/world/store';
import { runTool, worldBrief } from '../src/ai/tools';

const sq = (x: number, y: number, s = 1): Polygon => ({ type: 'Polygon', coordinates: [[[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]]] });

function bundle(): WorldBundle {
  const geoms: WorldBundle['geoms'] = {};
  const regions: WorldBundle['doc']['regions'] = {};
  for (let i = 0; i < 4; i++) {
    geoms[i] = sq(i, 0);
    regions[i] = { id: i, name: `R${i}`, cid: i < 2 ? 'AAA' : 'BBB', area: 100, cx: i + 0.5, cy: 0.5 };
  }
  return {
    doc: {
      meta: { id: 'w-ai', title: 'Strip', created: 0, modified: 0, source: 'blank' },
      settings: { stats: [], fields: ['Leader'], palette: [] },
      countries: {
        AAA: { cid: 'AAA', name: 'Aland', color: '#ff0000', stats: {}, fields: {}, notes: 'Aland fought [[Bland]] in 1201.' },
        BBB: { cid: 'BBB', name: 'Bland', color: '#00ff00', stats: {}, fields: {} },
      },
      regions,
      cities: {},
      water: [],
      alliances: [],
    },
    geoms,
    flags: {},
  };
}

describe('stream reader', () => {
  const ev = (o: object) => `event: x\ndata: ${JSON.stringify(o)}\n\n`;
  it('rebuilds text and tool calls from events cut anywhere', () => {
    const stream = [
      ev({ type: 'message_start', message: { usage: { input_tokens: 10, cache_read_input_tokens: 5 } } }),
      ev({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
      ev({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hello ' } }),
      ev({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'world' } }),
      ev({ type: 'content_block_stop', index: 0 }),
      ev({ type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 't1', name: 'search', input: {} } }),
      ev({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"que' } }),
      ev({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: 'ry":"Al"}' } }),
      ev({ type: 'content_block_stop', index: 1 }),
      ev({ type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 42 } }),
    ].join('');
    const seen: string[] = [];
    const r = sseReader((d) => seen.push(d));
    for (let i = 0; i < stream.length; i += 7) r.push(stream.slice(i, i + 7));
    const out = r.done();
    expect(seen.join('')).toBe('Hello world');
    expect(out.stop).toBe('tool_use');
    expect(out.content).toEqual([
      { type: 'text', text: 'Hello world' },
      { type: 'tool_use', id: 't1', name: 'search', input: { query: 'Al' } },
    ]);
    expect(out.usage).toMatchObject({ input: 10, cacheRead: 5, output: 42 });
  });
});

describe('prompt parts', () => {
  it('fills the placeholders and keeps only the parts for the use', () => {
    const v = { world: 'Neo', lang: 'French', countries: 3, sections: 'A, B' };
    expect(fill('{world} in {lang}, {countries}: {sections}', v)).toBe('Neo in French, 3: A, B');
    const lore = buildParts(DEFAULT_PARTS, 'lore', v);
    const chat = buildParts(DEFAULT_PARTS, 'chat', v);
    expect(lore).toContain('"Neo"');
    expect(lore).toContain('Length of articles');
    expect(lore).not.toContain('How to work in the chat');
    expect(chat).toContain('How to work in the chat');
    expect(chat).not.toContain('Length of articles');
    const off = DEFAULT_PARTS.map((p) => (p.id === 'style' ? { ...p, on: false } : p));
    expect(buildParts(off, 'lore', v)).not.toContain('How to write');
  });
});

describe('chat tools', () => {
  it('reads the world, writes lore, moves regions, and each change undoes', async () => {
    loadWorld(bundle());
    expect(worldBrief(useWorld.getState().doc!)).toContain('AAA Aland');
    const found = await runTool('search', { query: 'land' });
    expect(found.result).toContain('Aland (AAA)');
    const mention = await runTool('lore_mentioning', { name: 'Bland' });
    expect(mention.result).toContain('1201');

    const w = await runTool('write_lore', { items: [{ kind: 'country', id: 'bbb', text: '## Origins\nBland lost to Aland in 1201.', mode: 'replace' }, { kind: 'world', text: 'Two lands.', mode: 'replace' }] });
    expect(w.done).toContain('Bland');
    expect(useWorld.getState().doc!.countries.BBB.notes).toContain('1201');
    expect(useWorld.getState().doc!.bible).toBe('Two lands.');

    const m = await runTool('map_actions', { actions: ['MOVE 2 -> AAA', 'RENAME COUNTRY BBB -> Blandia'] });
    expect(m.error).toBeFalsy();
    expect(useWorld.getState().doc!.regions[2].cid).toBe('AAA');
    expect(useWorld.getState().doc!.countries.BBB.name).toBe('Blandia');

    const bad = await runTool('map_actions', { actions: ['MOVE 99 -> ZZZ'] });
    expect(bad.result).toMatch(/except/);

    const e = await runTool('edit_country', { code: 'AAA', fields: { Leader: 'Ada' }, overlord: 'BBB' });
    expect(e.done).toBeTruthy();
    expect(useWorld.getState().doc!.countries.AAA.overlord).toBe('BBB');
    expect(useWorld.getState().doc!.countries.AAA.fields.Leader).toBe('Ada');

    undo(); // overlord
    undo(); // fields
    undo(); // rename
    undo(); // move
    expect(useWorld.getState().doc!.regions[2].cid).toBe('BBB');
  });
});

describe('more chat tools', () => {
  it('states, occupation, drawings, arms, stats, cities, proposals and the timeline', async () => {
    const b = bundle();
    b.doc.settings.stats = [{ key: 'Population', scale: true }];
    b.doc.cities = { 1: { id: 1, name: 'Acity', lng: 0.5, lat: 0.5, capital: false } };
    loadWorld(b);
    const doc = () => useWorld.getState().doc!;

    const st = await runTool('states', { code: 'AAA', action: 'create', name: 'North March', region_ids: [0] });
    expect(st.done).toContain('North March');
    const key = Object.keys(doc().countries.AAA.states!)[0];
    expect(doc().regions[0].state).toBe(key);
    expect((await runTool('states', { code: 'AAA', action: 'list' })).result).toContain('North March');

    const oc = await runTool('occupy', { region_ids: [2], occupier: 'AAA' });
    expect(oc.done).toContain('occupies');
    expect(doc().regions[2].occ).toBe('AAA');

    const line = await runTool('draw', { action: 'add', type: 'line', kind: 'front', name: 'Front of 1201', coords: [[1, 0], [2, 1]] });
    expect(line.done).toContain('front line');
    const pin = await runTool('draw', { action: 'add', type: 'pin', name: 'Battle', at: [1.5, 0.5], notes: 'Here Aland won.' });
    expect(pin.error).toBeFalsy();
    expect(Object.keys(doc().marks!)).toHaveLength(2);
    expect((await runTool('draw', { action: 'list' })).result).toContain('Battle');

    const arms = await runTool('set_arms', { code: 'BBB', arms: { field: ['azure', 'azure'], charge: 'lion', chargeTincture: 'or', division: 'plain', ordinary: 'none' } });
    expect(arms.done).toBeTruthy();
    expect(doc().countries.BBB.arms?.charge).toBe('lion');

    const pop = await runTool('set_stats', { code: 'AAA', stats: { population: 2000 } });
    expect(pop.error).toBeFalsy();
    expect((doc().regions[0].vals?.Population ?? 0) + (doc().regions[1].vals?.Population ?? 0)).toBe(2000);

    const c = await runTool('city', { id: 1, name: 'Alpolis', pop: 5000, capital: true });
    expect(c.done).toContain('Alpolis');
    expect(doc().countries.AAA.capital).toBe(1);

    const pr = await runTool('proposals', { action: 'propose', items: [{ title: 'Bland takes R1', body: 'Because.', actions: ['MOVE 1 -> BBB'] }] });
    expect(pr.done).toContain('Bland takes R1');
    const id = doc().proposals!.items[0].id;
    expect(id).toBe('C-1');
    await runTool('proposals', { action: 'accept', id });
    expect(doc().regions[1].cid).toBe('BBB');

    const ch = await runTool('timeline', { action: 'add', name: 'After the war', date: '1202' });
    expect(ch.done).toContain('After the war');
    expect((await runTool('timeline', { action: 'list' })).result).toContain('1202');
  });
});


describe('city plan and transit tools', () => {
  it('draws quarters, invents lines with interchanges, reads the plan back', async () => {
    const b = bundle();
    b.doc.cities = { 1: { id: 1, name: 'Acity', lng: 0.5, lat: 0.5, capital: true, pop: 100000 } };
    loadWorld(b);
    const plan = () => useWorld.getState().doc!.cityPlans![1];

    expect((await runTool('city_plan', { action: 'empty', city_id: 1 })).done).toContain('Acity');
    const q1 = await runTool('city_plan', { action: 'draw_quarter', city_id: 1, name: 'Old Town', outline: [[0.4, 0.4], [0.5, 0.4], [0.5, 0.5], [0.4, 0.5]], pop: 30000 });
    expect(q1.done).toContain('Old Town');
    await runTool('city_plan', { action: 'draw_quarter', city_id: 1, name: 'Harbour', outline: [[0.5, 0.4], [0.6, 0.4], [0.6, 0.5], [0.5, 0.5]] });
    await runTool('city_plan', { action: 'number', city_id: 1 });
    expect(Object.values(plan().districts).map((d) => d.num).sort()).toEqual([1, 2]);

    const m1 = await runTool('transit', { action: 'add_line', city_id: 1, mode: 'metro', name: 'M1', stops: [{ name: 'Castle', at: [0.42, 0.45] }, { name: 'Market', at: [0.48, 0.45] }, { name: 'Docks', at: [0.58, 0.45] }] });
    expect(m1.done).toContain('M1');
    const l1 = Object.values(plan().lines)[0];
    expect(l1.stops).toHaveLength(3);
    const market = l1.stops[1];
    const t1 = await runTool('transit', { action: 'add_line', city_id: 1, mode: 'tram', name: 'T1', stops: [{ station: market }, { name: 'North Gate', at: [0.48, 0.49] }] });
    expect(t1.error).toBeFalsy();
    const read = await runTool('city_plan', { action: 'read', city_id: 1 });
    expect(read.result).toContain('Old Town');
    expect(read.result).toMatch(/Interchanges: Market \(M1\/T1\)/);

    await runTool('transit', { action: 'extend', city_id: 1, line_id: l1.id, stops: [{ name: 'Lighthouse', at: [0.6, 0.46] }] });
    expect(plan().lines[l1.id].stops).toHaveLength(4);
    await runTool('transit', { action: 'edit_station', city_id: 1, station_id: market, name: 'Grand Market' });
    expect(plan().stations[market].name).toBe('Grand Market');
    await runTool('transit', { action: 'delete_line', city_id: 1, line_id: l1.id });
    expect(Object.keys(plan().lines)).toHaveLength(1);
    expect((await runTool('city_plan', { action: 'list' })).result).toContain('Acity');
  });
});

describe('answers of the extra features', async () => {
  const { firstJson, readRenames } = await import('../src/ai/features');
  it('finds the JSON object in an answer, even in a code block with braces in strings', () => {
    expect(firstJson('Here you go:\n```json\n{"FRA": {"Motto": "Liberté {et} égalité"}, "DEU": {"Leader": "Ada"}}\n```\nEnjoy')).toEqual({
      FRA: { Motto: 'Liberté {et} égalité' },
      DEU: { Leader: 'Ada' },
    });
    expect(firstJson('no json here')).toBeNull();
  });
  it('reads renames only for the places asked', () => {
    const a = readRenames('REGION 12 -> Lutèce\n- CITY 4 → « Burdigala »\nREGION 99 -> Nowhere\nsome remark\ncity 5: Tolosa', new Set([12]), new Set([4, 5]));
    expect(a).toEqual(['RENAME REGION 12 -> Lutèce', 'RENAME CITY 4 -> Burdigala', 'RENAME CITY 5 -> Tolosa']);
  });
  it('look_at_map says so when there is no map on screen', async () => {
    loadWorld(bundle());
    const r = await runTool('look_at_map', {});
    expect(r.error).toBe(true);
  });
});

describe('features against a fake Claude', async () => {
  const { vi } = await import('vitest');
  const { useAI } = await import('../src/ai/settings');
  const { fillAllDetails, renamePlaces } = await import('../src/ai/features');
  const answer = (text: string) => {
    const ev = (o: object) => `data: ${JSON.stringify(o)}\n\n`;
    const body = [
      ev({ type: 'message_start', message: { usage: { input_tokens: 5 } } }),
      ev({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
      ev({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }),
      ev({ type: 'content_block_stop', index: 0 }),
      ev({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 9 } }),
    ].join('');
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  it('fills empty details and renames places, each as one undo step', async () => {
    useAI.setState({ key: 'sk-ant-test-key-123456' });
    loadWorld(bundle());
    const fetchMock = vi.fn(async () => answer('```json\n{"AAA": {"Leader": "Queen Ada"}, "BBB": {"Leader": "Duke Bo"}}\n```'));
    vi.stubGlobal('fetch', fetchMock);
    expect(await fillAllDetails(false)).toBe(2);
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>)['x-api-key']).toBe('sk-ant-test-key-123456');
    expect(useWorld.getState().doc!.countries.BBB.fields.Leader).toBe('Duke Bo');

    vi.stubGlobal('fetch', vi.fn(async () => answer('REGION 0 -> Alaborg\nREGION 1 -> Alavik')));
    expect(await renamePlaces('AAA')).toBe(2);
    expect(useWorld.getState().doc!.regions[1].name).toBe('Alavik');
    undo();
    expect(useWorld.getState().doc!.regions[0].name).toBe('R0');
    expect(useWorld.getState().doc!.regions[1].name).toBe('R1');
    undo();
    expect(useWorld.getState().doc!.countries.BBB.fields.Leader).toBeUndefined();
    vi.unstubAllGlobals();
  });
});
