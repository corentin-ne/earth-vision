// The world as an encyclopedia: every country's article (facts, details, lore, the regions and
// cities that have lore of their own, what mentions it), read full screen, its [[links]] leading
// from article to article.
import { useMemo, useState } from 'react';
import type { MultiPolygon } from 'geojson';
import type { WorldDoc } from '../types';
import { useWorld, engine, countryAggregates, select, countryBounds } from '../world/store';
import { mapCtl } from '../map/controller';
import { Flag } from './common';
import { Icon } from './icons';
import { Window } from './Windows';
import { LoreText, followLink, type Target } from './Lore';
import { openClaude } from './LoreTools';
import { openLoreTab } from './CountryPanel';
import { fmtArea, fmtCompact } from '../util';

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();

/** An article's key: a country code, "r:12" for a region, "c:7" for a city. */
const keyOf = (t: Target): string | null => (t.kind === 'country' ? t.cid : t.kind === 'region' ? `r:${t.id}` : t.kind === 'city' ? `c:${t.id}` : null);

export function EncyclopediaWindow() {
  const open = useWorld((s) => s.encyclopedia);
  if (open === null) return null;
  return <Encyclopedia at={open} onClose={() => useWorld.setState({ encyclopedia: null })} />;
}

function Encyclopedia({ at, onClose }: { at: string; onClose: () => void }) {
  const doc = useWorld((s) => s.doc)!;
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'all' | 'lore' | 'none'>('all');
  const go = (key: string) => useWorld.setState({ encyclopedia: key });
  const list = useMemo(() => {
    const ql = norm(q);
    return Object.values(doc.countries)
      .filter((c) => (!ql || norm(c.name).includes(ql)) && (filter === 'all' || (filter === 'lore') === !!c.notes?.trim()))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [doc.countries, q, filter]);
  const written = Object.values(doc.countries).filter((c) => c.notes?.trim()).length;

  return (
    <Window icon="book" title={`Encyclopedia of ${doc.meta.title}`} onClose={onClose} wide startFull className="encyclopedia">
      <div className={'ency' + (at ? ' has-article' : '')}>
        <nav className="ency-list">
          <div className="search-mini">
            <Icon name="search" size={14} />
            <input placeholder="Find a country" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
          </div>
          <div className="ency-filters">
            {(
              [
                ['all', `All ${Object.keys(doc.countries).length}`],
                ['lore', `Written ${written}`],
                ['none', `To write ${Object.keys(doc.countries).length - written}`],
              ] as const
            ).map(([v, label]) => (
              <button key={v} className={filter === v ? 'on' : ''} onClick={() => setFilter(v)}>
                {label}
              </button>
            ))}
          </div>
          <div className="ency-items">
            {list.map((c) => (
              <button key={c.cid} className={at === c.cid ? 'on' : ''} onClick={() => go(c.cid)}>
                <Flag country={c} size={14} />
                <span className="grow">{c.name}</span>
                {!c.notes?.trim() && <small>—</small>}
              </button>
            ))}
          </div>
        </nav>
        <main className="ency-article">
          {at ? (
            <>
              <button className="link ency-back" onClick={() => go('')}>
                <Icon name="arrowLeft" size={14} /> All countries
              </button>
              <Article key={at} at={at} go={go} onClose={onClose} />
            </>
          ) : (
            <div className="ency-welcome">
              <Icon name="book" size={36} />
              <h2>{doc.meta.title}</h2>
              <p>
                {Object.keys(doc.countries).length} countries, {written} with an article.
              </p>
              {doc.bible?.trim() && <LoreText text={doc.bible} onLink={(t) => { const k = keyOf(t); if (k) go(k); }} />}
            </div>
          )}
        </main>
      </div>
    </Window>
  );
}

function Article({ at, go, onClose }: { at: string; go: (key: string) => void; onClose: () => void }) {
  const doc = useWorld((s) => s.doc)!;
  const onLink = (t: Target) => {
    const k = keyOf(t);
    if (k) go(k);
    else {
      onClose();
      followLink(t);
    }
  };
  if (at.startsWith('r:') || at.startsWith('c:')) return <PlaceArticle at={at} onLink={onLink} go={go} />;
  const c = doc.countries[at];
  if (!c) return <p className="hint">This country no longer exists.</p>;
  return <CountryArticle cid={at} onLink={onLink} go={go} onClose={onClose} />;
}

function CountryArticle({ cid, onLink, go, onClose }: { cid: string; onLink: (t: Target) => void; go: (key: string) => void; onClose: () => void }) {
  const doc = useWorld((s) => s.doc)!;
  const c = doc.countries[cid];
  const agg = countryAggregates(doc)[cid];
  const popKey = doc.settings.stats.find((s) => s.scale)?.key;
  const cap = c.capital != null ? doc.cities[c.capital] : undefined;
  const alliances = doc.alliances.filter((a) => a.members.includes(cid)).map((a) => a.name);
  const overlord = c.overlord ? doc.countries[c.overlord] : undefined;
  const vassals = Object.values(doc.countries).filter((x) => x.overlord === cid);
  const places = useMemo(() => {
    const regions = Object.values(doc.regions).filter((r) => r.cid === cid && r.notes?.trim());
    return regions.map((r) => ({ key: `r:${r.id}`, name: r.name }));
  }, [doc.regions, cid]);
  const shape = useMemo(() => silhouette(doc, cid), [doc, cid]);
  const fields = Object.entries(c.fields ?? {}).filter(([k, v]) => v?.trim() && doc.settings.fields.includes(k));
  const mentions = useMentions(c.name, cid);
  return (
    <article className="ency-page">
      <header className="ency-head">
        <Flag country={c} size={44} />
        <div className="grow">
          <h1>{c.name}</h1>
          <p className="ency-facts">
            {[cap ? `Capital ${cap.name}` : null, agg ? fmtArea(agg.area) : null, popKey && agg ? `${fmtCompact(agg.vals[popKey] ?? 0)} ${popKey.toLowerCase()}` : null, agg ? `${agg.regions} regions` : null]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        {shape && (
          <svg className="ency-shape" viewBox="0 0 100 100" aria-hidden>
            <path d={shape} style={{ fill: c.color }} />
          </svg>
        )}
      </header>
      {(fields.length > 0 || alliances.length > 0 || overlord || vassals.length > 0) && (
        <dl className="ency-table">
          {fields.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{/^https?:\/\//.test(v) ? <a href={v} target="_blank" rel="noreferrer">{v}</a> : v}</dd>
            </div>
          ))}
          {alliances.length > 0 && (
            <div>
              <dt>Alliances</dt>
              <dd>{alliances.join(', ')}</dd>
            </div>
          )}
          {overlord && (
            <div>
              <dt>Overlord</dt>
              <dd>
                <button className="lore-link" onClick={() => go(overlord.cid)}>
                  {overlord.name}
                </button>
              </dd>
            </div>
          )}
          {vassals.length > 0 && (
            <div>
              <dt>Vassals</dt>
              <dd>
                {vassals.map((v, i) => (
                  <span key={v.cid}>
                    {i > 0 && ', '}
                    <button className="lore-link" onClick={() => go(v.cid)}>
                      {v.name}
                    </button>
                  </span>
                ))}
              </dd>
            </div>
          )}
        </dl>
      )}
      {c.notes?.trim() ? <LoreText text={c.notes} onLink={onLink} /> : <p className="hint">No article yet.</p>}
      {places.length > 0 && (
        <section className="ency-more">
          <h4 className="lore-h">Regions</h4>
          <div className="ency-links">
            {places.map((p) => (
              <button key={p.key} className="lore-link" onClick={() => go(p.key)}>
                {p.name}
              </button>
            ))}
          </div>
        </section>
      )}
      {mentions.length > 0 && (
        <section className="ency-more">
          <h4 className="lore-h">Mentioned in</h4>
          <div className="ency-links">
            {mentions.map((m) => (
              <button key={m.key} className="lore-link" onClick={() => go(m.key)}>
                {m.name}
              </button>
            ))}
          </div>
        </section>
      )}
      <div className="actions ency-actions">
        <button
          className="btn"
          onClick={() => {
            onClose();
            openLoreTab(cid);
          }}
        >
          <Icon name="edit" size={15} /> Edit
        </button>
        <button className="btn" onClick={() => openClaude(cid)}>
          <Icon name="sparkle" size={15} /> Write with Claude
        </button>
        <button
          className="btn ghost"
          onClick={() => {
            onClose();
            select({ cid });
            mapCtl?.fitBounds(countryBounds(cid), 6, { keepDetails: true });
          }}
        >
          <Icon name="target" size={15} /> On the map
        </button>
      </div>
    </article>
  );
}

function PlaceArticle({ at, onLink, go }: { at: string; onLink: (t: Target) => void; go: (key: string) => void }) {
  const doc = useWorld((s) => s.doc)!;
  const id = Number(at.slice(2));
  const place = at.startsWith('r:') ? doc.regions[id] : doc.cities[id];
  const owner = at.startsWith('r:') ? doc.regions[id]?.cid : undefined;
  const country = owner ? doc.countries[owner] : undefined;
  const mentions = useMentions(place?.name ?? '', at);
  if (!place) return <p className="hint">This place no longer exists.</p>;
  return (
    <article className="ency-page">
      <header className="ency-head">
        <Icon name={at.startsWith('r:') ? 'flat' : 'city'} size={28} />
        <div className="grow">
          <h1>{place.name}</h1>
          {country && (
            <p className="ency-facts">
              Region of{' '}
              <button className="lore-link" onClick={() => go(country.cid)}>
                {country.name}
              </button>
            </p>
          )}
        </div>
      </header>
      {place.notes?.trim() ? <LoreText text={place.notes} onLink={onLink} /> : <p className="hint">No article yet.</p>}
      {mentions.length > 0 && (
        <section className="ency-more">
          <h4 className="lore-h">Mentioned in</h4>
          <div className="ency-links">
            {mentions.map((m) => (
              <button key={m.key} className="lore-link" onClick={() => go(m.key)}>
                {m.name}
              </button>
            ))}
          </div>
        </section>
      )}
    </article>
  );
}

/** The articles whose lore links to `name`. */
function useMentions(name: string, self: string): { key: string; name: string }[] {
  const doc = useWorld((s) => s.doc)!;
  return useMemo(() => {
    if (!name) return [];
    const n = norm(name);
    const has = (t?: string) => !!t && [...t.matchAll(/\[\[([^\]|]+)/g)].some((m) => norm(m[1]) === n);
    const out: { key: string; name: string }[] = [];
    for (const c of Object.values(doc.countries)) if (c.cid !== self && has(c.notes)) out.push({ key: c.cid, name: c.name });
    for (const r of Object.values(doc.regions)) if (`r:${r.id}` !== self && has(r.notes)) out.push({ key: `r:${r.id}`, name: r.name });
    for (const c of Object.values(doc.cities)) if (`c:${c.id}` !== self && has(c.notes)) out.push({ key: `c:${c.id}`, name: c.name });
    return out.slice(0, 40);
  }, [doc, name, self]);
}

/** The country's outline as an SVG path in a 100×100 box (lengths kept true around its middle). */
function silhouette(doc: WorldDoc, cid: string): string | null {
  const ids = Object.values(doc.regions)
    .filter((r) => r.cid === cid)
    .map((r) => r.id);
  if (!ids.length) return null;
  const g: MultiPolygon | null = engine.merge(ids);
  if (!g) return null;
  // Keep the biggest pieces only: a country with a thousand islets still reads as its mainland.
  const polys = g.coordinates
    .map((p) => ({ p, size: ringSize(p[0]) }))
    .sort((a, b) => b.size - a.size)
    .filter((x, i, all) => i === 0 || x.size > all[0].size * 0.002)
    .slice(0, 60)
    .map((x) => x.p);
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of polys)
    for (const [x, y] of p[0]) {
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  const k = Math.cos((((y0 + y1) / 2) * Math.PI) / 180);
  const w = (x1 - x0) * k;
  const h = y1 - y0;
  const s = 96 / Math.max(w, h, 1e-9);
  const ox = (100 - w * s) / 2;
  const oy = (100 - h * s) / 2;
  const pt = ([x, y]: number[]) => `${(ox + (x - x0) * k * s).toFixed(1)},${(oy + (y1 - y) * s).toFixed(1)}`;
  return polys.map((p) => p.map((ring) => `M${ring.map(pt).join('L')}Z`).join('')).join('');
}

function ringSize(ring: number[][]): number {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1]);
  return Math.abs(a / 2);
}
