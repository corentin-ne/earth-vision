// Claude's extra windows and buttons: a city's travel guide (with its plan drawn), talking to
// someone of a country, renaming a country's places in its language.
import { useMemo, useState } from 'react';
import type { CityPlan, RegionGeom } from '../types';
import { Window } from './Windows';
import { Icon } from './icons';
import { Markdown } from './Markdown';
import { useWorld, toast } from '../world/store';
import { useHasKey, openAISettings } from '../ai/settings';
import { useGuide, writeGuide, saveGuideToLore, renamePlaces, useAIJobs } from '../ai/features';
import { talkTo, ROLES } from '../ai/chat';
import { planOf, hasPlan } from '../world/city';
import { copyText } from '../world/lists';
import { download } from '../util';

// ── Travel guide ─────────────────────────────────────────────────────────────

/** The plan of a city as a small drawing: quarters, then lines and stations. */
function PlanSketch({ plan }: { plan: CityPlan }) {
  const svg = useMemo(() => {
    const pts: [number, number][] = [];
    const rings = (g: RegionGeom) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates);
    for (const d of Object.values(plan.districts)) for (const p of rings(d.geom)) for (const r of p) pts.push(...(r as [number, number][]));
    for (const s of Object.values(plan.stations)) pts.push([s.lng, s.lat]);
    if (!pts.length) return null;
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const [w, s, e, n] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    const k = Math.cos((((s + n) / 2) * Math.PI) / 180);
    const W = 600;
    const span = Math.max((e - w) * k, n - s, 1e-6);
    const scale = (W - 40) / span;
    const H = Math.max(160, Math.min(420, (n - s) * scale + 40));
    const X = (x: number) => 20 + (x - w) * k * scale;
    const Y = (y: number) => H - 20 - (y - s) * scale;
    const path = (g: RegionGeom) =>
      rings(g)
        .flatMap((p) => p.map((r) => 'M' + (r as [number, number][]).map(([x, y]) => `${X(x).toFixed(1)},${Y(y).toFixed(1)}`).join('L') + 'Z'))
        .join('');
    return { W, H, X, Y, path };
  }, [plan]);
  if (!svg) return null;
  const { W, H, X, Y, path } = svg;
  return (
    <svg className="guide-map" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Plan of the city">
      {Object.values(plan.districts).map((d) => (
        <path key={d.id} d={path(d.geom)} fill={d.color} fillOpacity={0.45} stroke={d.color} strokeWidth={1} />
      ))}
      {Object.values(plan.lines)
        .filter((l) => !l.hidden)
        .map((l) => {
          const ps = l.stops.map((id) => plan.stations[id]).filter(Boolean);
          const pts = [...ps, ...(l.loop && ps.length > 2 ? [ps[0]] : [])].map((p) => `${X(p.lng).toFixed(1)},${Y(p.lat).toFixed(1)}`).join(' ');
          return <polyline key={l.id} points={pts} fill="none" stroke={l.color} strokeWidth={l.mode === 'bus' ? 1.5 : 3} strokeLinejoin="round" />;
        })}
      {Object.values(plan.stations).map((s) => (
        <circle key={s.id} cx={X(s.lng)} cy={Y(s.lat)} r={2.6} fill="#fff" stroke="#222" strokeWidth={0.8}>
          <title>{s.name}</title>
        </circle>
      ))}
    </svg>
  );
}

export function GuideWindow() {
  const { city, text, busy } = useGuide();
  const doc = useWorld((s) => s.doc);
  const [wish, setWish] = useState('');
  if (city == null || !doc?.cities[city]) return null;
  const t = doc.cities[city];
  const close = () => useGuide.setState({ city: null, text: '' });
  const html = () =>
    `<!doctype html><meta charset="utf-8"><title>${t.name} — travel guide</title><style>body{font:16px/1.6 Georgia,serif;max-width:760px;margin:40px auto;padding:0 16px;color:#222}h1,h2,h3{font-family:system-ui,sans-serif}</style><h1>${t.name}</h1>${document.querySelector('.guide-window .guide-map')?.outerHTML ?? ''}${document.querySelector('.guide-window .guide-text')?.innerHTML ?? ''}`;
  return (
    <Window icon="book" title={`Travel guide · ${t.name}`} onClose={close} wide className="guide-window">
      {hasPlan(city) && <PlanSketch plan={planOf(city)} />}
      <div className="guide-text">{text ? <Markdown text={text} links /> : busy ? <p className="hint">Claude is writing the guide…</p> : null}</div>
      <div className="actions">
        <input className="ai-wish" value={wish} placeholder="Wish for another version: for families, by night, in 1900…" onChange={(e) => setWish(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
        <button className="btn" disabled={busy} onClick={() => writeGuide(city, wish)}>
          <Icon name="redo" size={14} /> Write again
        </button>
        <button className="btn primary" disabled={busy || !text} onClick={saveGuideToLore} title="Adds it to the city's lore, as a section">
          <Icon name="check" size={14} /> Add to the lore
        </button>
        <button className="btn ghost" disabled={!text} onClick={() => copyText(text).then((ok) => ok && toast('Copied', 'ok'))}>
          <Icon name="copy" size={14} />
        </button>
        <button className="btn ghost" disabled={!text} onClick={() => download(new Blob([html()], { type: 'text/html' }), `${t.name} - guide.html`)} title="Download as a page to print or share">
          <Icon name="download" size={14} />
        </button>
      </div>
    </Window>
  );
}

export function GuideButton({ cityId }: { cityId: number }) {
  const ok = useHasKey();
  return (
    <button className="chip-btn" onClick={() => (ok ? import('../ai/features').then((m) => m.openGuide(cityId)) : openAISettings('key'))} title="A travel guide to this city, written by Claude from its lore, quarters and transit">
      <Icon name="book" size={12} /> Travel guide
    </button>
  );
}

// ── A country ────────────────────────────────────────────────────────────────

export function CountryAIActions({ cid }: { cid: string }) {
  const ok = useHasKey();
  const naming = useAIJobs((s) => !!s.names[cid]);
  const [role, setRole] = useState('historian');
  if (!ok) return null;
  return (
    <div className="ai-country-ai">
      <select value={role} onChange={(e) => setRole(e.target.value)} title="Who to talk to">
        {ROLES.map((r) => (
          <option key={r.id} value={r.id}>
            {r.label}
          </option>
        ))}
      </select>
      <button className="chip-btn" onClick={() => talkTo(cid, role)} title="Talk with someone of this country, who answers with its views and grudges">
        <Icon name="people" size={12} /> Talk to them
      </button>
      <button
        className="chip-btn"
        disabled={naming}
        onClick={() => {
          const style = prompt('Names of its regions and cities in which language or style? (empty: the language its lore and details give)', '');
          if (style !== null) void renamePlaces(cid, style);
        }}
        title="Rename its regions and cities in its own language, consistently (one undo)"
      >
        <Icon name="text" size={12} /> {naming ? 'Renaming…' : 'Names in its language'}
      </button>
    </div>
  );
}
