// City plans in the interface: making one, its quarters and lines in the city's details, the
// part of a plan picked on the map, the bar shown while working on a plan right on the map, and
// the chip that appears when zoomed in on a city that has one.
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { toast, undoable, updateCity, useWorld, select, type Layers, type PlanSel } from '../world/store';
import {
  DISTRICT_COLORS,
  DENSITY_COLORS,
  LINE_COLORS,
  MODES,
  MODE_LIST,
  addLine,
  clearDistricts,
  clearLines,
  deleteDistrict,
  deleteLine,
  deleteStation,
  densityColors,
  districtsArea,
  districtsPop,
  districtTitle,
  hasLine,
  importLines,
  lineFacts,
  linesAt,
  networkStats,
  numberDistricts,
  planAt,
  removePlan,
  removeStop,
  setLinesHidden,
  setPlanHidden,
  setUnit,
  sharePopulation,
  sortedDistricts,
  transitBox,
  transitIn,
  updateDistrict,
  updateLine,
  updateStation,
} from '../world/city';
import { drawQuarter, editLine, flyToPlan, growPlan, refetchQuarters, startPlan, stopEditing, usePlanUi } from '../world/planActions';
export { planBack } from '../world/planActions';
import { FINEST, MAIN, fetchTransit, type RealLine, type TransitKind } from '../io/osm';
import type { CityPlan, District, LngLat, TransitLine, TransitMode } from '../types';
import { NumberField, Stat, TextField } from './common';
import { Icon, type IconName } from './icons';
import { fmtCompact, fmtInt } from '../util';
import { mapCtl } from '../map/controller';
import { Z } from '../map/cityLayer';
import { bbox, labelPoint } from '../geo/engine';
import './plan.css';

function usePlan(id: number): CityPlan | null {
  return useWorld((s) => s.doc?.cityPlans?.[id] ?? null);
}

const fmtKm2 = (a: number) => (a >= 10 ? fmtInt(a) : a.toFixed(1)) + ' km²';

/** A destructive button that asks once more before it acts (and forgets the question after a few seconds). */
export function ConfirmButton({ label, onConfirm, icon = 'trash' }: { label: string; onConfirm: () => void; icon?: IconName }) {
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (!asking) return;
    const t = setTimeout(() => setAsking(false), 4000);
    return () => clearTimeout(t);
  }, [asking]);
  return (
    <button
      className={'btn small ghost danger' + (asking ? ' asking' : '')}
      onClick={() => {
        if (!asking) return setAsking(true);
        setAsking(false);
        onConfirm();
      }}
    >
      <Icon name={icon} size={14} /> {asking ? 'Sure? Tap again' : label}
    </button>
  );
}

function Swatches({ colors, value, onChange }: { colors: string[]; value: string; onChange: (c: string) => void }) {
  return (
    <div className="plan-swatches">
      {colors.map((c) => (
        <button key={c} className={'swatch' + (c === value.toUpperCase() ? ' on' : '')} style={{ background: c }} onClick={() => onChange(c)} title={c} aria-label={c} />
      ))}
      <label className="swatch custom" title="Another colour">
        <input type="color" value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#cccccc'} onChange={(e) => onChange(e.target.value.toUpperCase())} />
        <Icon name="plus" size={14} />
      </label>
    </div>
  );
}

/** A small round toggle for a map layer, with its icon and name. */
function LayerChip({ k, icon, label }: { k: keyof Layers; icon: IconName; label: string }) {
  const on = useWorld((s) => s.layers[k]);
  return (
    <button
      className={'plan-chip' + (on ? ' on' : '')}
      aria-pressed={on}
      onClick={() => useWorld.setState((s) => ({ layers: { ...s.layers, [k]: !s.layers[k], ...(k !== 'cityPlans' && !s.layers[k] ? { cityPlans: true } : {}) } }))}
    >
      <Icon name={icon} size={14} /> {label}
    </button>
  );
}

function Busy({ text }: { text: string }) {
  return (
    <div className="plan-busy" role="status">
      <span className="plan-spinner" aria-hidden /> {text}
    </div>
  );
}

// ── In the city's details ────────────────────────────────────────────────────

/** The plan part of a city's details: an offer to make one, or the plan itself. */
export function CityPlanSection({ id }: { id: number }) {
  const plan = usePlan(id);
  const busy = usePlanUi((s) => s.busy[id]);
  const city = useWorld((s) => s.doc?.cities[id]);
  if (!city) return null;
  if (!plan)
    return (
      <div className="plan-offer">
        <div className="plan-offer-art" aria-hidden>
          <Icon name="districts" size={26} />
        </div>
        <div className="grow">
          <strong>City plan</strong>
          <p>Its quarters, the towns around it and its metro, tram and train lines — drawn right on the map when you zoom in.</p>
        </div>
        <button className="btn primary" onClick={() => void startPlan(id)}>
          <Icon name="plus" size={15} /> Create the plan
        </button>
      </div>
    );
  return <PlanBody id={id} plan={plan} busy={busy} />;
}

function PlanBody({ id, plan, busy }: { id: number; plan: CityPlan; busy?: string }) {
  const tab = usePlanUi((s) => s.tab);
  const nd = Object.keys(plan.districts).length;
  const stats = networkStats(plan);
  const area = districtsArea(plan);
  return (
    <section className="plan">
      <header className="plan-head">
        <span className="plan-head-icon">
          <Icon name="districts" size={18} />
        </span>
        <div className="grow">
          <strong>City plan</strong>
          <small>{[nd ? `${nd} ${nd > 1 ? 'quarters' : 'quarter'}` : 'No quarter yet', area ? fmtKm2(area) : null, stats.lines ? `${stats.lines} line${stats.lines > 1 ? 's' : ''}` : null].filter(Boolean).join(' · ')}</small>
        </div>
        <button className="btn small" onClick={() => flyToPlan(id)} title="Zoom in on the plan">
          <Icon name="target" size={14} /> View
        </button>
      </header>
      <div className="plan-view">
        <label className="toggle" title="Draw this plan on the map when zoomed in">
          <input type="checkbox" checked={!plan.hidden} onChange={(e) => setPlanHidden(id, !e.target.checked)} />
          <span className="switch" />
          On the map
        </label>
        <div className="plan-chips" title="What every plan shows">
          <LayerChip k="planQuarters" icon="districts" label="Quarters" />
          <LayerChip k="planTransit" icon="train" label="Transit" />
          <LayerChip k="planStreets" icon="route" label="Streets" />
        </div>
      </div>
      {busy && <Busy text={busy} />}
      <div className="segmented plan-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'quarters'} className={tab === 'quarters' ? 'on' : ''} onClick={() => usePlanUi.setState({ tab: 'quarters' })}>
          <Icon name="districts" size={15} /> Quarters <small>{nd || ''}</small>
        </button>
        <button role="tab" aria-selected={tab === 'transit'} className={tab === 'transit' ? 'on' : ''} onClick={() => usePlanUi.setState({ tab: 'transit' })}>
          <Icon name="train" size={15} /> Transit <small>{stats.lines || ''}</small>
        </button>
      </div>
      {tab === 'quarters' ? <QuartersTab id={id} plan={plan} busy={!!busy} /> : <TransitTab id={id} plan={plan} />}
      <div className="plan-foot">
        <ConfirmButton label="Remove the plan" onConfirm={() => removePlan(id)} />
      </div>
    </section>
  );
}

function ActionTile({ icon, title, sub, onClick, disabled }: { icon: IconName; title: string; sub: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button className="plan-action" onClick={onClick} disabled={disabled}>
      <Icon name={icon} size={19} />
      <strong>{title}</strong>
      <small>{sub}</small>
    </button>
  );
}

function QuartersTab({ id, plan, busy }: { id: number; plan: CityPlan; busy: boolean }) {
  const city = useWorld((s) => s.doc!.cities[id]);
  const density = useWorld((s) => s.layers.planDensity);
  const sel = useWorld((s) => (s.planSel?.city === id && s.planSel.kind === 'district' ? s.planSel.id : null));
  const [all, setAll] = useState(false);
  const list = sortedDistricts(plan);
  const sum = districtsPop(plan);
  const pop = city.pop ?? 0;
  const unit = plan.unit ?? 'Quarter';
  const shown = all ? list : list.slice(0, 12);
  const scale = density ? densityColors(plan) : null;
  return (
    <div className="plan-page">
      <div className="plan-actions">
        <ActionTile icon="plus" title="Grow the city" sub="Tap the towns around it" onClick={() => void growPlan(id)} disabled={busy} />
        <ActionTile icon="pen" title="Draw a quarter" sub="Your own shape" onClick={() => drawQuarter(id)} />
      </div>
      {!list.length && !busy && (
        <div className="callout">
          <p>No quarters yet. Take the real ones of {city.name}, or draw your own.</p>
          <div className="actions">
            <button className="btn small primary" onClick={() => void refetchQuarters(id)}>
              <Icon name="globe" size={14} /> Real quarters
            </button>
          </div>
        </div>
      )}
      {list.length > 0 && (
        <>
          {pop > 0 && sum !== pop && (
            <div className="callout plan-pop">
              <p>{sum ? `The quarters add up to ${fmtCompact(sum)}; the city has ${fmtCompact(pop)}.` : `Nobody lives in the quarters yet: the city has ${fmtCompact(pop)} people.`}</p>
              <div className="actions">
                <button className="btn primary small" onClick={() => sharePopulation(id, pop)} title={sum ? 'Each quarter keeps its share of the total' : 'By area, to start with'}>
                  <Icon name="people" size={14} /> Share {fmtCompact(pop)}
                </button>
                {sum > 0 && (
                  <button className="btn small" onClick={() => updateCity(id, { pop: sum }, 'Set city population')}>
                    City = {fmtCompact(sum)}
                  </button>
                )}
              </div>
            </div>
          )}
          {!pop && sum > 0 && (
            <button className="btn small" onClick={() => updateCity(id, { pop: sum }, 'Set city population')}>
              <Icon name="people" size={14} /> City population = quarters: {fmtCompact(sum)}
            </button>
          )}
          <div className="plan-list" role="list">
            {shown.map((d) => (
              <button
                key={d.id}
                role="listitem"
                className={sel === d.id ? 'on' : ''}
                onClick={() => {
                  useWorld.setState({ planSel: { city: id, kind: 'district', id: d.id, at: labelPoint(d.geom) ?? undefined } });
                  focusOn(d);
                }}
              >
                <span className="plan-badge" style={{ background: scale ? scale.colors[d.id] ?? '#c9ced8' : d.color }}>
                  {d.num ?? ''}
                </span>
                <span className="grow name">{d.name}</span>
                <small>{d.pop ? fmtCompact(d.pop) : fmtKm2(d.area)}</small>
              </button>
            ))}
          </div>
          {list.length > shown.length && (
            <button className="btn small ghost" onClick={() => setAll(true)}>
              Show all {list.length}
            </button>
          )}
          <label className="toggle">
            <input type="checkbox" checked={density} onChange={(e) => useWorld.setState((s) => ({ layers: { ...s.layers, planDensity: e.target.checked } }))} />
            <span className="switch" />
            <Icon name="people" size={15} /> Colour by density
          </label>
          {scale && (
            <div className="plan-scale" title="People per km²">
              <small>{fmtCompact(scale.min)}</small>
              <span style={{ background: `linear-gradient(90deg, ${DENSITY_COLORS.join(',')})` }} />
              <small>{fmtCompact(scale.max)} /km²</small>
            </div>
          )}
          <details className="plan-more">
            <summary>
              <Icon name="tune" size={14} /> More
            </summary>
            <label className="field-row">
              <span>Called</span>
              <TextField value={unit} placeholder="Arrondissement, Quartier, Borough…" onCommit={(v) => setUnit(id, v)} />
            </label>
            <div className="actions">
              <button className="btn small" onClick={() => numberDistricts(id)} title="1 at the centre, then outwards">
                <Icon name="list" size={14} /> Number from the centre
              </button>
              <ConfirmButton label="Remove every quarter" onConfirm={() => clearDistricts(id)} />
            </div>
          </details>
        </>
      )}
    </div>
  );
}

/** Flies to a quarter, keeping it in the part of the map the panels leave free. */
function focusOn(d: District) {
  mapCtl?.fitBox(bbox(d.geom), { minZoom: Z.quarterNames, maxZoom: 14.5 });
}

function TransitTab({ id, plan }: { id: number; plan: CityPlan }) {
  const [picker, setPicker] = useState<TransitKind | null>(null);
  const [mode, setMode] = useState<TransitMode>('metro');
  const sel = useWorld((s) => (s.planSel?.city === id && s.planSel.kind === 'line' ? s.planSel.id : null));
  const lines = Object.values(plan.lines);
  const stats = networkStats(plan);
  const groups = MODE_LIST.map((m) => [m, lines.filter((l) => l.mode === m).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))] as const).filter(([, ls]) => ls.length);
  return (
    <div className="plan-page">
      <div className="plan-actions">
        <ActionTile icon="globe" title="Real lines" sub="Metro, tram, RER…" onClick={() => setPicker(picker ? null : 'rail')} />
        <ActionTile
          icon="plus"
          title={`New ${MODES[mode].label.toLowerCase()} line`}
          sub="Then tap its stations"
          onClick={() => {
            const line = addLine(id, mode);
            editLine(id, line);
          }}
        />
      </div>
      <div className="segmented plan-modes" title="The kind of line New line creates">
        {MODE_LIST.map((m) => (
          <button key={m} className={mode === m ? 'on' : ''} onClick={() => setMode(m)}>
            {MODES[m].label}
          </button>
        ))}
      </div>
      {picker && <TransitPicker id={id} kind={picker} onKind={setPicker} onClose={() => setPicker(null)} />}
      {lines.length > 0 && (
        <div className="stats compact">
          <Stat label="Lines">{stats.lines}</Stat>
          <Stat label="Stations">{stats.stations}</Stat>
          <Stat label="Network">{stats.km.toFixed(0)} km</Stat>
        </div>
      )}
      {groups.map(([m, ls]) => {
        const hidden = ls.filter((l) => l.hidden).length;
        return (
          <div key={m} className="plan-group">
            <div className="plan-group-head">
              <span className="grow">{MODES[m].plural}</span>
              <button className="btn small ghost" onClick={() => setLinesHidden(id, ls.map((l) => l.id), hidden < ls.length)} title={hidden < ls.length ? 'Hide them all on the map' : 'Show them all'}>
                <Icon name={hidden < ls.length ? 'eyeOff' : 'eye'} size={14} /> {hidden < ls.length ? 'Hide all' : 'Show all'}
              </button>
            </div>
            <div className="plan-list" role="list">
              {ls.map((l) => (
                <div key={l.id} role="listitem" className={'plan-line' + (sel === l.id ? ' on' : '') + (l.hidden ? ' off' : '')}>
                  <button
                    className="grow plan-line-main"
                    onClick={() => {
                      useWorld.setState({ planSel: { city: id, kind: 'line', id: l.id } });
                      focusLine(plan, l);
                    }}
                  >
                    <span className="plan-line-tag" style={{ background: l.color }}>
                      {l.name}
                    </span>
                    <small className="grow">{lineFacts(plan, l)}</small>
                  </button>
                  <button className="icon-btn" onClick={() => setLinesHidden(id, [l.id], !l.hidden)} title={l.hidden ? 'Show on the map' : 'Hide on the map'} aria-label={l.hidden ? `Show ${l.name}` : `Hide ${l.name}`}>
                    <Icon name={l.hidden ? 'eyeOff' : 'eye'} size={15} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        );
      })}
      {lines.length > 1 && (
        <div className="actions">
          <ConfirmButton label="Remove every line" onConfirm={() => clearLines(id)} />
        </div>
      )}
      {!lines.length && !picker && <p className="hint">Bring in the real lines and keep the ones you want, or make your own: create a line, then tap the map where its stations go. A station of another line becomes an interchange.</p>}
    </div>
  );
}

function focusLine(plan: CityPlan, l: TransitLine) {
  const pts = l.stops.map((s) => plan.stations[s]).filter(Boolean);
  if (!pts.length) return;
  mapCtl?.fitBox([Math.min(...pts.map((p) => p.lng)), Math.min(...pts.map((p) => p.lat)), Math.max(...pts.map((p) => p.lng)), Math.max(...pts.map((p) => p.lat))], { minZoom: 10, maxZoom: 14 });
}

/**
 * The real lines of the city, to pick from: every line with a tick, grouped by kind (all of a
 * kind at once, or one by one), a search, and the buses on demand (there are many).
 */
function TransitPicker({ id, kind, onKind, onClose }: { id: number; kind: TransitKind; onKind: (k: TransitKind) => void; onClose: () => void }) {
  const [found, setFound] = useState<RealLine[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [again, setAgain] = useState(0);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');
  const plan = usePlan(id);
  useEffect(() => {
    const box = transitBox(id);
    if (!box) return;
    const stop = new AbortController();
    setFound(null);
    setFailed(false);
    fetchTransit(box, kind, stop.signal)
      .then((lines) => {
        setFound(lines);
        // Rail: everything ticked to start with. Buses: nothing (there may be hundreds).
        setPicked(new Set(kind === 'rail' ? lines.map((l) => l.id) : []));
      })
      .catch(() => !stop.signal.aborted && setFailed(true));
    return () => stop.abort();
  }, [id, kind, again]);
  const fresh = useMemo(() => (found ?? []).filter((l) => !plan || !hasLine(plan, l)), [found, plan]);
  const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const k = fold(q.trim());
  const visible = k ? fresh.filter((l) => fold(`${l.name} ${l.route ?? ''} ${l.network ?? ''}`).includes(k)) : fresh;
  const chosen = fresh.filter((l) => picked.has(l.id));
  const toggle = (ids: string[], on: boolean) =>
    setPicked((p) => {
      const n = new Set(p);
      for (const x of ids) {
        if (on) n.add(x);
        else n.delete(x);
      }
      return n;
    });
  const head = (
    <div className="segmented plan-kinds">
      <button className={kind === 'rail' ? 'on' : ''} onClick={() => onKind('rail')}>
        <Icon name="train" size={14} /> Metro, tram & trains
      </button>
      <button className={kind === 'bus' ? 'on' : ''} onClick={() => onKind('bus')}>
        Buses
      </button>
    </div>
  );
  if (failed)
    return (
      <div className="callout plan-picker">
        {head}
        <p>Could not fetch the real lines (no connection, or the servers are busy).</p>
        <div className="actions">
          <button className="btn small" onClick={() => setAgain(again + 1)}>
            Try again
          </button>
          <button className="btn small" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    );
  if (!found)
    return (
      <div className="callout plan-picker">
        {head}
        <Busy text={kind === 'bus' ? 'Looking for the bus lines here (it can take a while)…' : 'Looking for the metro, tram and suburban lines here…'} />
      </div>
    );
  if (!fresh.length)
    return (
      <div className="callout plan-picker">
        {head}
        <p>{found.length ? 'Every real line here is already in the plan.' : kind === 'bus' ? 'No bus line is known here.' : 'No metro, tram or suburban line is known here. Make your own!'}</p>
        <div className="actions">
          <button className="btn small" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    );
  const groups = MODE_LIST.map((m) => [m, visible.filter((l) => l.mode === m)] as const).filter(([, ls]) => ls.length);
  return (
    <div className="callout plan-picker">
      {head}
      {fresh.length > 8 && (
        <div className="search-mini">
          <Icon name="search" size={14} />
          <input placeholder="Find a line or a terminus" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
        </div>
      )}
      <div className="plan-picks">
        {groups.map(([m, ls]) => {
          const on = ls.filter((l) => picked.has(l.id)).length;
          return (
            <div key={m} className="plan-pick-group">
              <label className="plan-pick-head">
                <input type="checkbox" checked={on === ls.length} ref={(el) => {
                    if (el) el.indeterminate = on > 0 && on < ls.length;
                  }} onChange={(e) => toggle(ls.map((l) => l.id), e.target.checked)} />
                <span className="grow">{MODES[m].plural}</span>
                <small>
                  {on}/{ls.length}
                </small>
              </label>
              {ls.map((l) => (
                <label key={l.id} className={'plan-pick' + (picked.has(l.id) ? ' on' : '')}>
                  <input type="checkbox" checked={picked.has(l.id)} onChange={(e) => toggle([l.id], e.target.checked)} />
                  <span className="plan-line-tag" style={{ background: l.color ?? '#5b6578' }}>
                    {l.name}
                  </span>
                  <span className="grow plan-pick-route">
                    {l.route}
                    {l.network && <em>{l.network}</em>}
                  </span>
                  <small>{l.stops.length}</small>
                </label>
              ))}
            </div>
          );
        })}
      </div>
      <div className="actions">
        <button
          className="btn primary small"
          disabled={!chosen.length}
          onClick={() => {
            const n = importLines(id, chosen);
            if (n) {
              undoable(`${n} line${n > 1 ? 's' : ''} added`);
              usePlanUi.setState({ tab: 'transit' });
              useWorld.setState((s) => ({ layers: { ...s.layers, cityPlans: true, planTransit: true } }));
            } else toast('Nothing new to add');
            onClose();
          }}
        >
          <Icon name="plus" size={14} /> Add {chosen.length} line{chosen.length === 1 ? '' : 's'}
        </button>
        <button className="btn small" onClick={onClose}>
          Cancel
        </button>
      </div>
      <p className="hint">Lines and stations from OpenStreetMap contributors.</p>
    </div>
  );
}

// ── A part of a plan, picked on the map ──────────────────────────────────────

export function planSelView(sel: PlanSel): { key: string; kind: string; title: string; sub?: string; anchor: LngLat; color?: string; body: ReactNode } | null {
  const doc = useWorld.getState().doc;
  const city = doc?.cities[sel.city];
  const plan = doc?.cityPlans?.[sel.city];
  if (!city || !plan) return null;
  if (sel.kind === 'district') {
    const d = plan.districts[sel.id];
    if (!d) return null;
    return { key: `q:${sel.city}:${d.id}`, kind: plan.unit ?? 'Quarter', title: districtTitle(d), sub: [city.name, d.pop ? `${fmtCompact(d.pop)} people` : null].filter(Boolean).join(' · '), anchor: sel.at ?? labelPoint(d.geom) ?? [city.lng, city.lat], color: d.color, body: <QuarterPanel city={sel.city} d={d} plan={plan} /> };
  }
  if (sel.kind === 'line') {
    const l = plan.lines[sel.id];
    if (!l) return null;
    const mid = plan.stations[l.stops[Math.floor(l.stops.length / 2)]];
    return { key: `l:${sel.city}:${l.id}`, kind: `${MODES[l.mode].label} line`, title: l.name, sub: `${city.name} · ${lineFacts(plan, l)}`, anchor: sel.at ?? (mid ? [mid.lng, mid.lat] : [city.lng, city.lat]), color: l.color, body: <LinePanel city={sel.city} line={l} plan={plan} /> };
  }
  const s = plan.stations[sel.id];
  if (!s) return null;
  const on = linesAt(plan, s.id);
  return { key: `s:${sel.city}:${s.id}`, kind: on.length > 1 ? 'Interchange' : 'Station', title: s.name, sub: on.map((l) => l.name).join(' · '), anchor: [s.lng, s.lat], color: on[0]?.color, body: <StationPanel city={sel.city} sid={s.id} plan={plan} /> };
}

function QuarterPanel({ city, d, plan }: { city: number; d: District; plan: CityPlan }) {
  const served = transitIn(plan, d);
  return (
    <div className="panel-body plan-card">
      <div className="plan-card-head">
        <input
          className="plan-num"
          inputMode="numeric"
          placeholder="№"
          title="Its number in the city"
          key={d.id + ':' + (d.num ?? '')}
          defaultValue={d.num ?? ''}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          }}
          onBlur={(e) => {
            const v = e.target.value.trim();
            const num = v === '' ? undefined : Math.round(Number(v));
            if (num !== d.num && (num === undefined || Number.isFinite(num))) updateDistrict(city, d.id, { num }, 'Number the quarter');
          }}
        />
        <TextField className="title-input" value={d.name} onCommit={(name) => name.trim() && updateDistrict(city, d.id, { name: name.trim() }, 'Rename quarter')} />
      </div>
      <div className="stats compact">
        <Stat label="Population">
          <NumberField value={d.pop ?? 0} onCommit={(pop) => updateDistrict(city, d.id, { pop: pop > 0 ? Math.round(pop) : undefined }, 'Set quarter population')} />
        </Stat>
        <Stat label="Area">{fmtKm2(d.area)}</Stat>
        {d.pop ? <Stat label="Density">{fmtInt(d.pop / d.area)} /km²</Stat> : null}
      </div>
      {served.stations > 0 && (
        <div className="plan-on" title="The lines with a station in this quarter">
          {served.lines.map((l) => (
            <button key={l.id} className="plan-line-tag" style={{ background: l.color }} onClick={() => useWorld.setState({ planSel: { city, kind: 'line', id: l.id } })}>
              {l.name}
            </button>
          ))}
          <small>
            {served.stations} station{served.stations > 1 ? 's' : ''}
          </small>
        </div>
      )}
      <Swatches colors={DISTRICT_COLORS} value={d.color} onChange={(color) => updateDistrict(city, d.id, { color }, 'Colour the quarter')} />
      <TextField multiline className="plan-notes" value={d.notes ?? ''} placeholder="What is it like? Landmarks, people, history…" onCommit={(notes) => updateDistrict(city, d.id, { notes: notes.trim() || undefined }, 'Edit lore')} />
      <div className="actions">
        <button className="btn small" onClick={() => select({ city })}>
          <Icon name="city" size={14} /> {useWorld.getState().doc?.cities[city]?.name}
        </button>
        <span className="grow" />
        <button className="btn ghost danger small" onClick={() => deleteDistrict(city, d.id)}>
          <Icon name="trash" size={14} /> Remove
        </button>
      </div>
    </div>
  );
}

function LinePanel({ city, line, plan }: { city: number; line: TransitLine; plan: CityPlan }) {
  return (
    <div className="panel-body plan-card">
      <div className="plan-card-head">
        <span className="plan-line-dot" style={{ background: line.color }} />
        <TextField className="title-input" value={line.name} onCommit={(name) => name.trim() && updateLine(city, line.id, { name: name.trim() }, 'Rename line')} />
      </div>
      <div className="segmented">
        {MODE_LIST.map((m) => (
          <button key={m} className={line.mode === m ? 'on' : ''} onClick={() => updateLine(city, line.id, { mode: m }, 'Change line type')}>
            {MODES[m].label}
          </button>
        ))}
      </div>
      <Swatches colors={LINE_COLORS} value={line.color} onChange={(color) => updateLine(city, line.id, { color }, 'Colour the line')} />
      <small className="plan-facts">{lineFacts(plan, line)}</small>
      <div className="actions">
        <button className="btn small primary" onClick={() => editLine(city, line.id)}>
          <Icon name="pen" size={14} /> {line.stops.length ? 'Extend on the map' : 'Place its stations'}
        </button>
        <button className="btn small" onClick={() => setLinesHidden(city, [line.id], !line.hidden)}>
          <Icon name={line.hidden ? 'eye' : 'eyeOff'} size={14} /> {line.hidden ? 'Show' : 'Hide'}
        </button>
      </div>
      {line.stops.length > 2 && (
        <label className="toggle" title="After its last stop the line runs on to the first">
          <input type="checkbox" checked={!!line.loop} onChange={(e) => updateLine(city, line.id, { loop: e.target.checked || undefined }, e.target.checked ? 'Close the loop' : 'Open the loop')} />
          <span className="switch" />
          Circle line
        </label>
      )}
      {line.stops.length > 0 && (
        <ol className="plan-stops" style={{ '--c': line.color } as CSSProperties}>
          {line.stops.map((sid, i) => {
            const s = plan.stations[sid];
            if (!s) return null;
            const hub = linesAt(plan, sid).filter((l) => l.id !== line.id);
            return (
              <li key={sid + i}>
                <button
                  className="grow"
                  onClick={() => {
                    useWorld.setState({ planSel: { city, kind: 'station', id: sid } });
                    mapCtl?.fitBox([s.lng - 0.004, s.lat - 0.003, s.lng + 0.004, s.lat + 0.003], { minZoom: 13, maxZoom: 15 });
                  }}
                >
                  <span className="stop-dot" />
                  <span className="name">{s.name}</span>
                  {hub.map((l) => (
                    <span key={l.id} className="plan-line-tag tiny" style={{ background: l.color }}>
                      {l.name}
                    </span>
                  ))}
                </button>
                <button className="icon-btn" onClick={() => removeStop(city, line.id, sid)} title={`Take ${s.name} off the line`} aria-label={`Take ${s.name} off the line`}>
                  <Icon name="x" size={13} />
                </button>
              </li>
            );
          })}
        </ol>
      )}
      <div className="actions">
        {line.stops.length > 1 && (
          <button className="btn small" onClick={() => updateLine(city, line.id, { stops: [...line.stops].reverse() }, 'Reverse the line')} title="List the stops from the other end">
            <Icon name="shuffle" size={14} /> Reverse
          </button>
        )}
        <span className="grow" />
        <button className="btn ghost danger small" onClick={() => deleteLine(city, line.id)}>
          <Icon name="trash" size={14} /> Delete line
        </button>
      </div>
    </div>
  );
}

function StationPanel({ city, sid, plan }: { city: number; sid: string; plan: CityPlan }) {
  const s = plan.stations[sid];
  if (!s) return null;
  const on = linesAt(plan, sid);
  return (
    <div className="panel-body plan-card">
      <div className="plan-card-head">
        <span className="stop-dot big" />
        <TextField className="title-input" value={s.name} autoFocus={/^Station \d+$/.test(s.name)} onCommit={(name) => name.trim() && updateStation(city, sid, { name: name.trim() }, 'Rename station')} />
      </div>
      <div className="plan-on">
        {on.map((l) => (
          <button key={l.id} className="plan-line-tag" style={{ background: l.color }} onClick={() => useWorld.setState({ planSel: { city, kind: 'line', id: l.id } })} title={`${MODES[l.mode].label} ${l.name}`}>
            {l.name}
          </button>
        ))}
        {on.length > 1 && <small>Interchange</small>}
      </div>
      <div className="actions">
        <span className="grow" />
        <button className="btn ghost danger small" onClick={() => deleteStation(city, sid)}>
          <Icon name="trash" size={14} /> Remove station
        </button>
      </div>
    </div>
  );
}

// ── Working on the map ───────────────────────────────────────────────────────

/** What a tap does while a plan is being worked on, with the way out. */
export function PlanEditBar({ mobile }: { mobile: boolean }) {
  const edit = useWorld((s) => s.planEdit);
  const city = useWorld((s) => (edit ? s.doc?.cities[edit.city] : undefined));
  const line = useWorld((s) => (edit?.line ? s.doc?.cityPlans?.[edit.city]?.lines[edit.line] : undefined));
  const busy = usePlanUi((s) => (edit ? s.busy[edit.city] : undefined));
  const level = usePlanUi((s) => s.level);
  const draft = usePlanUi((s) => s.draft);
  if (!edit || !city) return null;
  const tap = mobile ? 'Tap' : 'Click';
  let icon: IconName = 'districts';
  let text: ReactNode;
  let extra: ReactNode = null;
  if (edit.mode === 'grow') {
    icon = 'plus';
    text = busy ?? (mobile ? `${tap} the dashed towns to add them to ${city.name}; again to take them out.` : `${tap} the dashed towns to add them to ${city.name} · again to take one out · further out for the town there`);
    extra = (
      <div className="segmented plan-level" title="Size of the areas offered">
        <button className={level === MAIN ? 'on' : ''} onClick={() => usePlanUi.setState({ level: MAIN })}>
          Towns
        </button>
        <button className={level === FINEST ? 'on' : ''} onClick={() => usePlanUi.setState({ level: FINEST })}>
          Quarters
        </button>
      </div>
    );
  } else if (edit.mode === 'draw') {
    icon = 'pen';
    text = draft === 0 ? `${tap} around the quarter, point by point.` : draft < 3 ? 'Keep going…' : mobile ? 'Keep tapping, or Done.' : 'Keep clicking · double-click or Enter to finish · Backspace removes a point';
    extra = (
      <>
        {draft > 0 && (
          <button className="icon-btn" onClick={() => mapCtl?.plans.undoDraftPoint()} title="Remove the last point" aria-label="Remove the last point">
            <Icon name="undo" size={16} />
          </button>
        )}
        {draft > 2 && (
          <button className="btn small" onClick={() => mapCtl?.plans.finishDraft()}>
            Make it
          </button>
        )}
      </>
    );
  } else {
    icon = 'train';
    text = !line ? '' : !line.stops.length ? `${tap} the map where ${line.name}'s first station goes.` : mobile ? `${tap} to extend ${line.name}; on it to add a stop; drag a station to move it.` : `${tap} to extend ${line.name} · on the line for a stop between two · on another line's station for an interchange · drag a station to move it`;
    extra = line ? (
      <span className="plan-line-tag" style={{ background: line.color }}>
        {line.name}
      </span>
    ) : null;
  }
  return (
    <div className="plan-edit glass" role="status">
      <Icon name={icon} size={17} />
      <span className="grow plan-edit-text">
        {busy && <span className="plan-spinner" aria-hidden />} {text}
      </span>
      {extra}
      <button className="btn primary small" onClick={stopEditing}>
        Done
      </button>
    </div>
  );
}

/**
 * Zoomed in on a city that has a plan: its name, and what of plans is shown — one tap to hide
 * the quarters or the lines, or to open the plan.
 */
export function PlanChip({ mobile }: { mobile: boolean }) {
  const [city, setCity] = useState<number | null>(null);
  // On a computer it sits where the other tools show their hints: with the Select tool only.
  const other = useWorld((s) => !mobile && s.tool !== 'select');
  const editing = useWorld((s) => !!s.planEdit);
  const details = useWorld((s) => s.detailsOpen);
  const zen = useWorld((s) => s.zen);
  const on = useWorld((s) => s.layers.cityPlans);
  const name = useWorld((s) => (city != null ? s.doc?.cities[city]?.name : undefined));
  const hasAny = useWorld((s) => Object.keys(s.doc?.cityPlans ?? {}).length > 0);
  useEffect(() => {
    const map = mapCtl?.map;
    if (!map || !hasAny) return setCity(null);
    const find = () => {
      const doc = useWorld.getState().doc;
      if (!doc || map.getZoom() < Z.quarters - 0.6) return setCity(null);
      const c = map.getCenter();
      let id = planAt(doc, [c.lng, c.lat]);
      // Else the city with a plan in view nearest the centre.
      if (id == null) {
        const view = map.getBounds();
        let best = Infinity;
        for (const k of Object.keys(doc.cityPlans ?? {})) {
          const at = doc.cities[Number(k)];
          if (!at || doc.cityPlans![Number(k)].hidden || !view.contains([at.lng, at.lat])) continue;
          const d = Math.hypot(at.lng - c.lng, at.lat - c.lat);
          if (d < best) [best, id] = [d, Number(k)];
        }
      }
      setCity(id);
    };
    find();
    map.on('moveend', find);
    return () => void map.off('moveend', find);
  }, [hasAny]);
  if (city == null || !name || editing || details || zen || other) return null;
  return (
    <div className="plan-float glass">
      <button className="plan-float-name" onClick={() => (select({ city }), useWorld.setState({ detailsOpen: true }))} title="Open the plan">
        <Icon name="districts" size={15} />
        <strong>{name}</strong>
      </button>
      {on ? (
        <>
          <LayerChip k="planQuarters" icon="districts" label="Quarters" />
          <LayerChip k="planTransit" icon="train" label="Lines" />
        </>
      ) : (
        <LayerChip k="cityPlans" icon="eye" label="Show plans" />
      )}
    </div>
  );
}

