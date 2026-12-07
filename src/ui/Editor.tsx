import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type HTMLAttributes, type RefObject } from 'react';
import { GuideWindow } from './AIExtras';
import { fillAllDetails, usePendingIdea, ideaPrompt } from '../ai/features';
import { askInChat, sendChat } from '../ai/chat';
import { hasKey } from '../ai/settings';
import { MapController, setMapCtl, mapCtl } from '../map/controller';
import {
  useWorld,
  countryAggregates,
  undo,
  redo,
  select,
  setTool,
  setTitle,
  currentBundle,
  countryBounds,
  boundsOf,
  toast,
  type Tool,
  type MapStyleId,
  type MapTab,
  type Layers,
} from '../world/store';
import { CountryPanel } from './CountryPanel';
import { CityPanel, MultiRegionPanel, RegionCard } from './RegionPanels';
import { WorldPanel } from './WorldPanel';
import { AdvancedPanel } from './AdvancedPanel';
import { FlagGallery, FlagLightbox } from './FlagViewer';
import { FlagMaker } from './FlagMaker';
import { CountryPicker, Flag, TextField } from './common';
import type { LngLat } from '../types';
import { Icon, type IconName } from './icons';
import { downloadMap, fileBase } from '../io/files';
import { flushAutosave, onSaveState } from '../world/persist';
import { canShareFiles, download, fmtCompact } from '../util';
import { isNative } from '../native';
import { AllianceLegend, viewAlliance } from './AlliancePanel';
import { SnapCard } from './SnapCard';
import { naturalOn, type RiverLevel } from '../geo/barriers';
import { DrawOptions, MarkPanel, RegionExtras, DRAW_KINDS } from './WorldbuildPanels';
import { DataLayers, FindReplaceWindow, StatsWindow, ThematicLegend, ThematicPicker } from './Windows';
import { PosterDialog } from './PosterDialog';
import { markNoun } from '../world/edits';
import { pathLength, ringArea } from '../geo/measure';
import { PlanChip, PlanEditBar, planBack, planSelView } from './CityPlan';
import { MODES, districtTitle } from '../world/city';
import { flyToPlan, startPlan } from '../world/planActions';
import { bbox, labelPoint } from '../geo/engine';
import { Compass, SpaceBackdrop } from './Sky';
import { BootGlobe, HANDOFF_MS } from './BootGlobe';
import { AtmosphereHalo, ClimateLegend, PaperOverlay, SeaLevelControl } from './MapExtras';
import { NameGeneratorWindow } from './NameGenerator';
import { ClaudeWindow, openClaude } from './LoreTools';
import { EncyclopediaWindow } from './Encyclopedia';
import { ProposalsWindow, openProposals } from './Proposals';
import { guessCulture } from '../world/cultures';
import { AIChatPanel } from './AIChat';
import { AISettingsWindow } from './AISettings';
import { useChat, openChat } from '../ai/chat';
import { useAI, openAISettings, useHasKey } from '../ai/settings';

export function Editor({ onHome }: { onHome: () => void }) {
  useShortcuts();
  const details = useWorld((s) => s.detailsOpen);
  const zen = useWorld((s) => s.zen);
  const past = useWorld((s) => !!s.present);
  const [ready, setReady] = useState(false);
  // Never keep the editor behind the veil, even if the map cannot load (e.g. no WebGL).
  useEffect(() => {
    const t = setTimeout(() => setReady(true), 10_000);
    return () => clearTimeout(t);
  }, []);
  return (
    <div className={'editor' + (details ? ' details-open' : '') + (ready ? ' ready' : '') + (zen ? ' zen' : '') + (past ? ' past' : '')}>
      <SpaceBackdrop />
      <MapView onReady={() => setReady(true)} />
      <AtmosphereHalo />
      <PaperOverlay />
      <LoadingVeil ready={ready} />
      {zen ? (
        <ZenControls />
      ) : (
        <>
          <TopBar onHome={onHome} />
          <ToolDock />
          <Inspector />
          <LayersPanel />
          <Compass />
          <SelectionBubble />
          <DetailsDock />
          <AllianceLegend />
          <ThematicLegend />
          <SnapCard />
          <BrushCursor />
          <PlanFloat />
          <PlanBar />
        </>
      )}
      <HoverTip />
      <SplitHint />
      <MeasureHint />
      <ShortcutsHelp />
      <AdvancedPanel />
      <StatsWindow />
      <FindReplaceWindow />
      <PosterDialog />
      <NamesWindow />
      <EncyclopediaWindow />
      <ProposalsWindow />
      <ClaudeWindow />
      <AISettingsWindow />
      <GuideWindow />
      <PendingIdea />
      {!zen && <AIChatPanel />}
      <FlagGallery />
      <FlagLightbox />
      <FlagMaker />
    </div>
  );
}

function MapView({ onReady }: { onReady: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const readyRef = useRef(onReady);
  readyRef.current = onReady;
  useEffect(() => {
    const ctl = new MapController(ref.current!);
    ctl.onReady = () => readyRef.current();
    setMapCtl(ctl);
    ctl.onHover = (h) => hoverBus.emit(h);
    ctl.onDrawChange = (n) => drawBus.emit(n);
    ctl.onBrush = (b) => brushBus.emit(b);
    (window as unknown as { cmaps: unknown }).cmaps = { ctl, store: useWorld };
    return () => {
      setMapCtl(null);
      ctl.destroy();
    };
  }, []);
  return <div ref={ref} className="map" />;
}

const LOADING_STEPS = ['Unrolling the map', 'Drawing borders', 'Raising mountains', 'Filling the oceans', 'Naming places'];

/** Covers the map while it loads, then fades away; the world's name and a few status lines meanwhile. */
function LoadingVeil({ ready }: { ready: boolean }) {
  const title = useWorld((s) => s.doc?.meta.title ?? '');
  const [step, setStep] = useState(0);
  const [gone, setGone] = useState(false);
  useEffect(() => {
    if (ready) {
      const t = setTimeout(() => setGone(true), HANDOFF_MS + 400);
      return () => clearTimeout(t);
    }
    const t = setInterval(() => setStep((s) => Math.min(LOADING_STEPS.length - 1, s + 1)), 650);
    return () => clearInterval(t);
  }, [ready]);
  if (gone) return null;
  return (
    <div className={'loading-veil' + (ready ? ' out' : '')} aria-busy={!ready}>
      <BootGlobe ready={ready} progress={ready ? 1 : (step + 1) / LOADING_STEPS.length} />
      <div className="loading-text">
        <strong>{title}</strong>
        <span className="loading-step" key={step}>
          {LOADING_STEPS[step]}…
        </span>
      </div>
    </div>
  );
}

/** Closes a popover when the user presses anywhere outside `ref`. */
export function useOutside(ref: RefObject<HTMLElement | null>, open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element;
      // A toggle outside the popover (marked data-keep-open) handles its own clicks.
      if (!ref.current?.contains(t) && !t.closest?.('[data-keep-open]')) close();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [ref, open, close]);
}

export function useMobile() {
  const q = '(max-width: 760px)';
  const [m, setM] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const f = () => setM(mq.matches);
    mq.addEventListener('change', f);
    return () => mq.removeEventListener('change', f);
  }, []);
  return m;
}

// Tiny pub/subs so high-frequency map events don't go through React state of the whole tree.
function bus<T>() {
  const subs = new Set<(v: T) => void>();
  return { emit: (v: T) => subs.forEach((s) => s(v)), on: (s: (v: T) => void) => (subs.add(s), () => void subs.delete(s)) };
}
type HoverInfo = { x: number; y: number; region: number | null; city: number | null; text?: string };
const hoverBus = bus<HoverInfo | null>();
const drawBus = bus<number>();
const brushBus = bus<{ x: number; y: number; r: number; blocked: boolean } | null>();

/** The brush's reach, following the pointer while painting; red when a river or crest stops the stroke. */
function BrushCursor() {
  const [b, setB] = useState<{ x: number; y: number; r: number; blocked: boolean } | null>(null);
  useEffect(() => brushBus.on(setB), []);
  if (!b) return null;
  const r = Math.max(5, b.r);
  return (
    <div
      className={'brush-cursor' + (b.blocked ? ' blocked' : '') + (b.r ? '' : ' point')}
      style={{ width: r * 2, height: r * 2, transform: `translate(${b.x - r}px, ${b.y - r}px)` }}
    />
  );
}

/** Just the map: a discreet way back, and a slow spin of the globe. */
function ZenControls() {
  const [idle, setIdle] = useState(false);
  const [spin, setSpin] = useState(false);
  useEffect(() => {
    let t = setTimeout(() => setIdle(true), 2500);
    const wake = () => {
      setIdle(false);
      clearTimeout(t);
      t = setTimeout(() => setIdle(true), 2500);
    };
    window.addEventListener('pointermove', wake);
    window.addEventListener('pointerdown', wake);
    return () => {
      clearTimeout(t);
      window.removeEventListener('pointermove', wake);
      window.removeEventListener('pointerdown', wake);
    };
  }, []);
  useEffect(() => {
    mapCtl?.spin(spin, () => setSpin(false));
    return () => mapCtl?.spin(false);
  }, [spin]);
  return (
    <div className={'zen-controls glass' + (idle ? ' idle' : '')}>
      <button className={'icon-btn' + (spin ? ' on' : '')} onClick={() => setSpin(!spin)} title="Spin the globe">
        <Icon name="globe" />
      </button>
      <button className="icon-btn" onClick={() => useWorld.setState({ zen: false })} title="Show the tools (H or Esc)">
        <Icon name="eye" />
      </button>
    </div>
  );
}

/** Hides every panel and button (H). */
export function enterZen() {
  setTool('select');
  select({});
  useWorld.setState({ zen: true, detailsOpen: false, layersOpen: false, worldOpen: false, advancedOpen: false, help: false });
  toast('Tools hidden · H or Esc to bring them back');
}

function HoverTip() {
  const [h, setH] = useState<HoverInfo | null>(null);
  const doc = useWorld((s) => s.doc);
  const tool = useWorld((s) => s.tool);
  useEffect(() => hoverBus.on(setH), []);
  if (h?.text && doc && tool === 'select')
    return (
      <div className="hover-tip" style={{ transform: `translate(${h.x + 16}px, ${h.y + 14}px)` }}>
        <strong>{h.text}</strong>
      </div>
    );
  if (!h || !doc || (h.region == null && h.city == null) || tool === 'split' || tool === 'draw' || tool === 'measure') return null;
  const r = h.region != null ? doc.regions[h.region] : null;
  const c = r ? doc.countries[r.cid] : undefined;
  const city = h.city != null ? doc.cities[h.city] : null;
  return (
    <div className="hover-tip" style={{ transform: `translate(${h.x + 16}px, ${h.y + 14}px)` }}>
      {city ? (
        <strong>
          {city.capital && <Icon name="crown" size={12} />} {city.name}
        </strong>
      ) : (
        r && (
          <>
            <Flag country={c} size={13} />
            <span>
              <strong>{c?.name ?? 'Unclaimed'}</strong>
              <small>{r.name}</small>
            </span>
          </>
        )
      )}
    </div>
  );
}

function SplitHint() {
  const tool = useWorld((s) => s.tool);
  const sel = useWorld((s) => s.selection.regions.length);
  const drawKind = useWorld((s) => s.drawKind);
  const splitMode = useWorld((s) => s.splitMode);
  const mobile = useMobile();
  const [n, setN] = useState(0);
  useEffect(() => drawBus.on(setN), []);
  if (tool === 'draw' && drawKind !== 'label' && drawKind !== 'pin' && n > 0) {
    const enough = n >= (drawKind === 'land' ? 3 : 2);
    return (
      <div className="split-hint">
        <Icon name={drawKind === 'land' ? 'island' : 'route'} size={16} />
        <span>{enough ? (mobile ? 'Keep tapping, then Done.' : 'Keep clicking · double-click or Enter to finish · Backspace removes a point · Esc cancels') : 'Add more points…'}</span>
        {enough && (
          <button className="btn primary small" onClick={() => mapCtl?.finishDraw()}>
            Done
          </button>
        )}
        <button className="btn small" onClick={() => mapCtl?.cancelDraw()}>
          Cancel
        </button>
      </div>
    );
  }
  if (tool !== 'split') return null;
  if (splitMode === 'lasso')
    return (
      <div className="split-hint">
        <Icon name="lasso" size={16} />
        <span>{mobile ? 'Draw a loop around the land to separate.' : 'Drag a loop around an island or any piece of land: it becomes its own region.'}</span>
      </div>
    );
  const target = sel ? 'the selected region' + (sel > 1 ? 's' : '') : 'the region(s) to cut';
  return (
    <div className="split-hint">
      <Icon name="knife" size={16} />
      <span>
        {mobile
          ? n === 0
            ? `Tap points across ${target}.`
            : n === 1
              ? 'Tap the next point.'
              : 'Keep tapping, then Cut.'
          : n === 0
            ? `Click to draw a line across ${target}.`
            : 'Keep clicking · double-click or Enter to cut · Backspace removes a point · Esc cancels'}
      </span>
      {n > 1 && (
        <button className="btn primary small" onClick={() => mapCtl?.finishSplit()}>
          Cut
        </button>
      )}
    </div>
  );
}

const fmtKm = (km: number) => (km >= 100 ? Math.round(km).toLocaleString('en') : km.toFixed(1)) + ' km';

/** The Measure tool's readout: the length of the path clicked so far, and the area it encloses. */
function MeasureHint() {
  const tool = useWorld((s) => s.tool);
  const mobile = useMobile();
  const [, setN] = useState(0);
  useEffect(() => drawBus.on(setN), []);
  if (tool !== 'measure') return null;
  const pts = (mapCtl?.drawPoints ?? []) as LngLat[];
  const area = pts.length > 2 ? ringArea(pts) : 0;
  return (
    <div className="split-hint measure-hint">
      <Icon name="ruler" size={16} />
      {pts.length < 2 ? (
        <span>{pts.length ? 'Now the next point.' : mobile ? 'Tap two points or more to measure.' : 'Click two points or more to measure a distance; three or more also give an area.'}</span>
      ) : (
        <span className="measure-out">
          <strong>{fmtKm(pathLength(pts))}</strong>
          {area > 0 && (
            <small>
              encloses {fmtCompact(area)} km²
            </small>
          )}
        </span>
      )}
      {pts.length > 0 && (
        <button className="btn small" onClick={() => mapCtl?.cancelDraw()}>
          Clear
        </button>
      )}
      <button className="btn primary small" onClick={() => setTool('select')}>
        Done
      </button>
    </div>
  );
}

// ── Top bar ──────────────────────────────────────────────────────────────────

function TopBar({ onHome }: { onHome: () => void }) {
  const title = useWorld((s) => s.doc?.meta.title ?? '');
  const canUndo = useWorld((s) => s.past.length > 0);
  const canRedo = useWorld((s) => s.future.length > 0);
  const undoLabel = useWorld((s) => s.past[s.past.length - 1]?.label);
  const redoLabel = useWorld((s) => s.future[s.future.length - 1]?.label);
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useOutside(menuRef, menu, useCallback(() => setMenu(false), []));
  const exportAs = (kind: ExportKind) => {
    setMenu(false);
    exportWorld(kind);
  };
  const [tools, setTools] = useState(false);
  const toolsRef = useRef<HTMLDivElement>(null);
  useOutside(toolsRef, tools, useCallback(() => setTools(false), []));
  const tool = (f: () => void) => () => {
    setTools(false);
    f();
  };

  return (
    <header className="topbar glass">
      <button className="icon-btn" onClick={onHome} title="All worlds">
        <Icon name="home" />
      </button>
      <TextField className="world-title" value={title} onCommit={(t) => t.trim() && setTitle(t.trim())} />
      <SaveBadge />
      <div className="sep" />
      <button className="icon-btn" disabled={!canUndo} onClick={undo} title={undoLabel ? `Undo: ${undoLabel} (Ctrl+Z)` : 'Undo'}>
        <Icon name="undo" />
      </button>
      <button className="icon-btn" disabled={!canRedo} onClick={redo} title={redoLabel ? `Redo: ${redoLabel} (Ctrl+Y)` : 'Redo'}>
        <Icon name="redo" />
      </button>
      <div className="sep" />
      <Search />
      <ChatButton />
      <div className="menu-wrap hide-phone" ref={toolsRef}>
        <button className={'icon-btn' + (tools ? ' on' : '')} onClick={() => setTools(!tools)} title="World: statistics, flags, find & replace, repairs…">
          <Icon name="menu" />
        </button>
        {tools && (
          <div className="menu glass">
            <div className="menu-label">Explore this world</div>
            <button onClick={tool(() => useWorld.setState({ statsOpen: true }))}>
              <Icon name="chart" size={15} /> <span className="grow">Statistics</span>
              <kbd>S</kbd>
            </button>
            <button onClick={tool(() => useWorld.setState({ galleryOpen: true }))}>
              <Icon name="flag" size={15} /> <span className="grow">Flags of the world</span>
              <kbd>F</kbd>
            </button>
            <button onClick={tool(() => useWorld.setState({ encyclopedia: useWorld.getState().selection.cid ?? '' }))}>
              <Icon name="book" size={15} /> <span className="grow">Encyclopedia</span>
              <kbd>E</kbd>
            </button>
            <button onClick={tool(() => openChat(!useChat.getState().open))}>
              <Icon name="sparkle" size={15} /> <span className="grow">Chat with Claude</span>
              <kbd>I</kbd>
            </button>
            <button onClick={tool(() => openClaude(useWorld.getState().selection.cid ?? undefined))}>
              <Icon name="quill" size={15} /> <span className="grow">Write lore in batches</span>
            </button>
            <button onClick={tool(() => (hasKey() ? void fillAllDetails(false) : openAISettings('key')))}>
              <Icon name="list" size={15} /> <span className="grow">Fill every country's details (Claude)</span>
            </button>
            <button onClick={tool(() => (hasKey() ? askInChat('Look at the map (look_at_map, and a few close-ups of the busiest areas) and tell me what reads badly: odd borders, enclaves and exclaves, neighbours with colours too close, crowded or missing labels. Suggest fixes, and make the easy ones (colours) if I agree.') : openAISettings('key')))}>
              <Icon name="eye" size={15} /> <span className="grow">Claude looks at the map</span>
            </button>
            <button onClick={tool(() => openProposals())}>
              <Icon name="list" size={15} /> <span className="grow">Proposals</span>
              <ProposalCount />
            </button>
            <button onClick={tool(() => useWorld.setState({ namesOpen: true }))}>
              <Icon name="quill" size={15} /> <span className="grow">Name generator: names by culture</span>
            </button>
            <button onClick={tool(surprise)}>
              <Icon name="dice" size={15} /> <span className="grow">Visit a random country</span>
              <kbd>R</kbd>
            </button>
            <div className="menu-label">Change everywhere</div>
            <button onClick={tool(() => useWorld.setState({ findOpen: true }))}>
              <Icon name="replace" size={15} /> <span className="grow">Find & replace</span>
              <kbd>Ctrl H</kbd>
            </button>
            <button onClick={tool(() => useWorld.setState({ advancedOpen: true }))}>
              <Icon name="heal" size={15} /> <span className="grow">Repair & automate</span>
              <kbd>A</kbd>
            </button>
            <div className="menu-label">Settings</div>
            <button onClick={tool(() => openAISettings('key'))}>
              <Icon name="tune" size={15} /> <span className="grow">Claude: API key, model, prompt</span>
            </button>
            <div className="menu-label hide-phone">Help</div>
            <button className="hide-phone" onClick={tool(() => useWorld.setState({ help: true }))}>
              <Icon name="keyboard" size={15} /> <span className="grow">Keyboard shortcuts</span>
              <kbd>?</kbd>
            </button>
          </div>
        )}
      </div>
      <div className="menu-wrap hide-phone" ref={menuRef}>
        <button className={'icon-btn' + (menu ? ' on' : '')} onClick={() => setMenu(!menu)} title="Save & share: .map file, picture, poster">
          <Icon name="download" />
        </button>
        {menu && (
          <div className="menu glass">
            <div className="menu-label">Save & share</div>
            <button onClick={() => exportAs('map')}>
              <Icon name="file" size={15} /> <span className="grow">Download the world (.map)</span>
              <kbd>Ctrl E</kbd>
            </button>
            {canShareFiles() && (
              <button onClick={() => exportAs('map-share')}>
                <Icon name="share" size={15} /> <span className="grow">Share the world (.map)…</span>
              </button>
            )}
            <button onClick={() => exportAs('png')}>
              <Icon name="camera" size={15} /> <span className="grow">Picture of this view (.png)</span>
              <kbd>P</kbd>
            </button>
            <button
              onClick={() => {
                setMenu(false);
                useWorld.setState({ posterOpen: true });
              }}
            >
              <Icon name="frame" size={15} /> <span className="grow">Poster: title, legend, compass…</span>
            </button>
            <button onClick={() => exportAs('geojson')}>
              <Icon name="globe" size={15} /> <span className="grow">Regions (.geojson)</span>
            </button>
          </div>
        )}
      </div>
    </header>
  );
}

type ExportKind = 'map' | 'map-share' | 'png' | 'geojson';

async function exportWorld(kind: ExportKind) {
  const b = currentBundle();
  const base = fileBase(b.doc.meta.title);
  try {
    if (kind === 'map' || kind === 'map-share') await downloadMap(b, kind === 'map' ? 'save' : 'share');
    if (kind === 'png') {
      const blob = await mapCtl?.snapshot();
      if (blob) await download(blob, `${base}.png`, 'image/png');
    }
    if (kind === 'geojson') {
      const features = Object.values(b.doc.regions)
        .filter((r) => b.geoms[r.id])
        .map((r) => ({
          type: 'Feature',
          id: r.id,
          geometry: b.geoms[r.id],
          properties: { name: r.name, country: r.cid, country_name: b.doc.countries[r.cid]?.name ?? null, area_km2: Math.round(r.area), ...r.vals },
        }));
      await download(JSON.stringify({ type: 'FeatureCollection', features }), `${base}-regions.geojson`, 'application/geo+json');
    }
    // On Android the file's place is told when it is written; a share needs no word.
    if (!isNative && kind !== 'map-share') toast(kind === 'png' ? 'Snapshot saved' : 'Exported', 'ok');
  } catch (e) {
    console.error(e);
    toast('Export failed: ' + (e as Error).message, 'error');
  }
}

/** The name generator, set on the culture of the place selected (or in view). */
function NamesWindow() {
  const open = useWorld((s) => s.namesOpen);
  if (!open) return null;
  const { doc, selection } = useWorld.getState();
  const c = selection.cid ? doc?.countries[selection.cid] : undefined;
  const cap = c?.capital != null ? doc?.cities[c.capital] : undefined;
  const at = cap ? [cap.lng, cap.lat] : (() => {
    const m = mapCtl?.map.getCenter();
    return m ? [m.lng, m.lat] : [0, 45];
  })();
  return <NameGeneratorWindow open onClose={() => useWorld.setState({ namesOpen: false })} initialCulture={guessCulture(at[0], at[1])} />;
}

/** Flies to a random country and opens its page. */
function surprise() {
  const doc = useWorld.getState().doc;
  if (!doc) return;
  const agg = countryAggregates(doc);
  const owned = Object.values(doc.countries).filter((c) => agg[c.cid]?.regions);
  if (!owned.length) return toast('No country to visit yet — paint one first!');
  const cur = useWorld.getState().selection.cid;
  const pool = owned.length > 1 ? owned.filter((c) => c.cid !== cur) : owned;
  const c = pool[Math.floor(Math.random() * pool.length)];
  select({ cid: c.cid });
  mapCtl?.fitBounds(countryBounds(c.cid));
}

/** "Saving…" / "Saved" next to the title. */
function SaveBadge() {
  const [pending, setPending] = useState(false);
  useEffect(() => onSaveState(setPending), []);
  return (
    <span className={'save-badge' + (pending ? ' pending' : '')} title={pending ? 'Saving…' : 'All changes saved in this browser'}>
      {/* Both states take the same room, so nothing beside the badge moves when it flips. */}
      <span className="save-icon">{pending ? <span className="save-dot" /> : <Icon name="check" size={13} />}</span>
      <span className="save-label hide-phone">
        <span aria-hidden={!pending}>Saving</span>
        <span aria-hidden={pending}>Saved</span>
      </span>
    </span>
  );
}

/** The shortcuts, grouped the way the interface is: tools, the map, the world, then everything else. */
const SHORTCUTS: [string, [string, string][]][] = [
  [
    'Tools',
    [
      ['V', 'Select'],
      ['B', 'Paint regions'],
      ['K', 'Split regions'],
      ['C', 'Cities'],
      ['D', 'Draw: new land, roads, names, pins'],
      ['M', 'Measure distances & areas'],
    ],
  ],
  [
    'Painting & selecting',
    [
      ['[  ]', 'Smaller / bigger brush'],
      ['Alt + click', 'Pick a country'],
      ['Ctrl + click', 'Take a whole country'],
      ['Space', 'Pan while painting'],
      ['N', 'Brush stops at rivers & crests'],
      ['Shift + click', 'Select several regions'],
      ['Drag a name', 'Move a country name (Select)'],
    ],
  ],
  [
    'Map',
    [
      ['L', 'Map panel: look, layers & data'],
      ['O', 'Real-world data (reefs, peaks…)'],
      ['U', 'Colour by alliances'],
      ['G', 'Globe / flat map'],
      ['H', 'Hide the tools (just the map)'],
    ],
  ],
  [
    'World',
    [
      ['S', 'Statistics'],
      ['F', 'Flags of the world'],
      ['E', 'Encyclopedia'],
      ['I', 'Chat with Claude'],
      ['R', 'Visit a random country'],
      ['Ctrl + H', 'Find & replace'],
      ['A', 'Repair & automate'],
    ],
  ],
  [
    'General',
    [
      ['Ctrl + K', 'Search'],
      ['Ctrl + Z / Y', 'Undo / redo'],
      ['Ctrl + S', 'Save now'],
      ['Ctrl + E', 'Save as .map'],
      ['P', 'Save a picture of the view'],
      ['Esc', 'Back / cancel'],
      ['?', 'This help'],
    ],
  ],
];

function ShortcutsHelp() {
  const open = useWorld((s) => s.help);
  if (!open) return null;
  const close = () => useWorld.setState({ help: false });
  return (
    <div className="modal-back" onClick={close}>
      <div className="modal glass" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <Icon name="keyboard" />
          <h2 className="grow">Keyboard shortcuts</h2>
          <button className="icon-btn" onClick={close} title="Close (Esc)">
            <Icon name="x" />
          </button>
        </div>
        {SHORTCUTS.map(([group, keys]) => (
          <section key={group} className="shortcut-group">
            <div className="menu-label">{group}</div>
            <div className="shortcut-grid">
              {keys.map(([k, label]) => (
                <div key={k} className="shortcut">
                  <span>{label}</span>
                  <span className="keys">
                    {k.split(' + ').map((p, i) => (
                      <kbd key={i}>{p}</kbd>
                    ))}
                  </span>
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

function Search() {
  const doc = useWorld((s) => s.doc);
  const mobile = useMobile();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const results = useMemo(() => {
    const ql = q.trim().toLowerCase();
    if (!doc || ql.length < 2) return [];
    const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const qn = norm(ql);
    const out: { kind: 'country' | 'region' | 'city' | 'district' | 'station' | 'line'; id: string | number; name: string; sub: string; city?: number; color?: string }[] = [];
    for (const c of Object.values(doc.countries)) if (norm(c.name).includes(qn) || c.cid.toLowerCase() === ql) out.push({ kind: 'country', id: c.cid, name: c.name, sub: 'Country' });
    for (const c of Object.values(doc.cities)) if (norm(c.name).includes(qn)) out.push({ kind: 'city', id: c.id, name: c.name, sub: c.capital ? 'Capital' : 'City' });
    for (const r of Object.values(doc.regions))
      if (norm(r.name).includes(qn)) out.push({ kind: 'region', id: r.id, name: r.name, sub: doc.countries[r.cid]?.name ?? 'Unclaimed' });
    // The parts of the city plans: quarters, stations and lines.
    for (const [cid, plan] of Object.entries(doc.cityPlans ?? {})) {
      const city = doc.cities[+cid];
      if (!city) continue;
      for (const d of Object.values(plan.districts))
        if (norm(d.name).includes(qn)) out.push({ kind: 'district', id: d.id, city: city.id, name: districtTitle(d), sub: `Quarter · ${city.name}`, color: d.color });
      for (const st of Object.values(plan.stations)) if (norm(st.name).includes(qn)) out.push({ kind: 'station', id: st.id, city: city.id, name: st.name, sub: `Station · ${city.name}` });
      for (const l of Object.values(plan.lines))
        if (norm(l.name).includes(qn)) out.push({ kind: 'line', id: l.id, city: city.id, name: l.name, sub: `${MODES[l.mode].label} · ${city.name}`, color: l.color });
    }
    const starts = (n: string) => (norm(n).startsWith(qn) ? 0 : 1);
    const kindRank = { country: 0, city: 1, region: 2, district: 3, line: 4, station: 5 };
    return out.sort((a, b) => starts(a.name) - starts(b.name) || kindRank[a.kind] - kindRank[b.kind]).slice(0, 12);
  }, [q, doc]);

  const go = (r: (typeof results)[number]) => {
    if (!doc) return;
    if (r.kind === 'country') {
      select({ cid: r.id as string });
      mapCtl?.fitBounds(countryBounds(r.id as string));
    } else if (r.kind === 'city') {
      const c = doc.cities[r.id as number];
      select({ city: c.id });
      mapCtl?.flyTo([c.lng, c.lat], 6.5);
    } else if (r.city != null) {
      // A part of a city plan: shown zoomed in, where the plan is drawn.
      const plan = doc.cityPlans?.[r.city];
      const id = r.id as string;
      let at: LngLat | null = null;
      if (r.kind === 'district' && plan?.districts[id]) {
        const g = plan.districts[id].geom;
        at = labelPoint(g);
        mapCtl?.fitBox(bbox(g), { minZoom: 11, maxZoom: 14 });
      } else if (r.kind === 'station' && plan?.stations[id]) {
        const st = plan.stations[id];
        at = [st.lng, st.lat];
        mapCtl?.flyTo(at, 14);
      } else if (r.kind === 'line' && plan?.lines[id]) {
        const pts = plan.lines[id].stops.map((s) => plan.stations[s]).filter(Boolean);
        if (pts.length) {
          at = [pts[Math.floor(pts.length / 2)].lng, pts[Math.floor(pts.length / 2)].lat];
          mapCtl?.fitBox([Math.min(...pts.map((p) => p.lng)), Math.min(...pts.map((p) => p.lat)), Math.max(...pts.map((p) => p.lng)), Math.max(...pts.map((p) => p.lat))], { minZoom: 10.5, maxZoom: 14 });
        }
      }
      select({});
      useWorld.setState({ planSel: { city: r.city, kind: r.kind as 'district' | 'station' | 'line', id, at: at ?? undefined } });
    } else {
      const reg = doc.regions[r.id as number];
      select({ cid: reg.cid || null, regions: [reg.id] });
      mapCtl?.flyTo([reg.cx, reg.cy], 5.5);
    }
    setQ('');
    setOpen(false);
    inputRef.current?.blur();
  };

  return (
    <div className="search">
      <Icon name="search" size={16} />
      <input
        ref={inputRef}
        placeholder={mobile ? 'Search' : 'Search places, quarters, lines…  (Ctrl+K)'}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter' && results[0]) go(results[0]);
          if (e.key === 'Escape') (e.target as HTMLInputElement).blur();
        }}
      />
      {open && results.length > 0 && (
        <div className="search-results glass">
          {results.map((r) => (
            <button key={`${r.kind}:${r.id}`} onMouseDown={(e) => e.preventDefault()} onClick={() => go(r)}>
              {r.kind === 'country' ? (
                <Flag country={doc!.countries[r.id as string]} size={14} />
              ) : r.color ? (
                <span className={'search-dot' + (r.kind === 'line' ? ' line' : '')} style={{ background: r.color }} />
              ) : (
                <Icon name={r.kind === 'city' ? 'city' : r.kind === 'station' ? 'train' : 'flat'} size={14} />
              )}
              <span className="grow">{r.name}</span>
              <small>{r.sub}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Tools ────────────────────────────────────────────────────────────────────

/** Every way of working on the map, in the tool rail. Measure stays in "More" on phones, where the bar is short. */
const TOOLS: { id: Tool; icon: IconName; label: string; key: string; wide?: boolean }[] = [
  { id: 'select', icon: 'pointer', label: 'Select', key: 'V' },
  { id: 'paint', icon: 'brush', label: 'Paint regions', key: 'B' },
  { id: 'split', icon: 'knife', label: 'Split regions', key: 'K' },
  { id: 'city', icon: 'city', label: 'Cities', key: 'C' },
  { id: 'draw', icon: 'pen', label: 'Draw: land, routes, names, pins', key: 'D' },
  { id: 'measure', icon: 'ruler', label: 'Measure distances & areas', key: 'M', wide: true },
];

function ToolDock() {
  return useMobile() ? <PhoneDock /> : <DesktopToolDock />;
}

/** The tool switcher; `bare` drops its own glass card (inside the phone bar). */
function ToolButtons({ bare }: { bare?: boolean }) {
  const tool = useWorld((s) => s.tool);
  const tools = bare ? TOOLS.filter((t) => !t.wide) : TOOLS;
  return (
    <div className={'tools' + (bare ? '' : ' glass') + (tools.some((t) => t.id === tool) ? '' : ' no-tool')} style={{ '--i': tools.findIndex((t) => t.id === tool) } as CSSProperties}>
      <span className="tool-indicator" aria-hidden />
      {tools.map((t) => (
        <button key={t.id} className={'tool' + (tool === t.id ? ' on' : '')} onClick={() => setTool(t.id)} title={`${t.label} (${t.key})`} aria-label={t.label}>
          <Icon name={t.icon} size={20} />
          <span className="tool-tip">
            {t.label} <kbd>{t.key}</kbd>
          </span>
        </button>
      ))}
    </div>
  );
}

/** The Split tool's two ways: a line across regions, or a loop around what should come off. */
function SplitModes({ compact }: { compact?: boolean }) {
  const mode = useWorld((s) => s.splitMode);
  return (
    <div className="split-modes">
      <div className="segmented">
        <button className={mode === 'line' ? 'on' : ''} onClick={() => useWorld.setState({ splitMode: 'line' })}>
          <Icon name="knife" size={14} /> Line
        </button>
        <button className={mode === 'lasso' ? 'on' : ''} onClick={() => useWorld.setState({ splitMode: 'lasso' })}>
          <Icon name="lasso" size={14} /> Lasso
        </button>
      </div>
      {!compact && (
        <p className="hint">
          {mode === 'line'
            ? 'Draw a line across a region to cut it in two.'
            : 'Circle an island, a peninsula or any piece of land: it becomes a region of its own, selected — ready to become a country.'}
        </p>
      )}
    </div>
  );
}

const BRUSH_MODES = [
  ['paint', 'brush', 'Brush'],
  ['lasso', 'lasso', 'Lasso'],
  ['pick', 'pipette', 'Pick'],
  ['whole', 'flag', 'Country'],
] as const;

/** Tiny pictures of what each way of claiming takes: a grid of regions, and the part that changes hands. */
const CLAIM_ART: Record<'exact' | 'regions' | 'countries', ReactNode> = {
  exact: (
    <>
      <path d="M2 2h40v26H2z M16 2v26 M29 2v26 M2 15h40" className="ca-grid" />
      <path d="M12 9c5-5 14-4 19 0s4 12-2 14-13 2-17-3-4-7 0-11z" className="ca-take" />
    </>
  ),
  regions: (
    <>
      <path d="M16 2h13v13H16z M16 15h13v13H16z" className="ca-take" />
      <path d="M2 2h40v26H2z M16 2v26 M29 2v26 M2 15h40" className="ca-grid" />
      <path d="M12 9c5-5 14-4 19 0s4 12-2 14-13 2-17-3-4-7 0-11z" className="ca-loop" />
    </>
  ),
  countries: (
    <>
      <path d="M2 2h27v26H2z" className="ca-take" />
      <path d="M2 2h40v26H2z M16 2v26 M2 15h27" className="ca-grid" />
      <path d="M29 2v26" className="ca-border" />
      <path d="M12 12c2-3 6-3 8 0s1 6-2 7-6 0-7-3 0-3 1-4z" className="ca-loop" />
    </>
  ),
};

const CLAIMS = [
  ['exact', 'Exact shape', 'Just what you draw. Regions on the edge are cut.'],
  ['regions', 'Regions', 'Every region mostly inside the loop, whole.'],
  ['countries', 'Countries', 'All of each country you circle a part of.'],
] as const;

/** Draw to claim: what the lasso takes, shown as three picture cards. */
function LassoClaim() {
  const claim = useWorld((s) => s.lassoClaim);
  const color = useWorld((s) => s.doc?.countries[s.brushCid]?.color ?? '#9aa4b6');
  const current = CLAIMS.find(([v]) => v === claim)!;
  return (
    <div className="lasso-claim" style={{ '--claim': color } as CSSProperties}>
      <small>Draw to claim</small>
      <div className="claim-cards">
        {CLAIMS.map(([v, label, desc]) => (
          <button key={v} className={'claim-card' + (claim === v ? ' on' : '')} onClick={() => useWorld.setState({ lassoClaim: v })} title={desc}>
            <svg viewBox="0 0 44 30" aria-hidden>
              {CLAIM_ART[v]}
            </svg>
            <span>{label}</span>
          </button>
        ))}
      </div>
      <p className="hint">{current[2]}</p>
    </div>
  );
}

const SMART_OPTS = [
  ['islands', 'island', 'Whole islands', 'An island you circle or tap comes whole, not just the part covered'],
  ['pockets', 'river', 'Whole pockets', 'Land closed off by rivers, crests and coast goes whole when mostly inside the loop, or when tapped'],
  ['follow', 'lasso', 'Cling to rivers', 'A loop drawn near a river or crest follows it exactly'],
] as const;

/** The smart parts of claiming, each ticked on at first. */
function SmartOptions() {
  const smart = useWorld((s) => s.smart);
  const mode = useWorld((s) => s.brushMode);
  const sea = useWorld((s) => s.lassoSea);
  const natural = useWorld((s) => naturalOn(s.natural));
  const lasso = mode === 'lasso';
  return (
    <section className="brush-section">
      <small className="brush-label">Smart capture</small>
      <div className="smart-list">
        {SMART_OPTS.filter(([k]) => lasso || k !== 'follow').map(([k, icon, label, title]) => {
          const needsNature = k !== 'islands' && !natural;
          return (
            <label key={k} className={'smart-row' + (needsNature ? ' idle' : '')} title={title}>
              <input type="checkbox" checked={smart[k]} onChange={(e) => useWorld.setState({ smart: { ...smart, [k]: e.target.checked } })} />
              <span className="tick" />
              <Icon name={icon} size={15} />
              <span className="grow">
                {label}
                <em>{needsNature ? 'with natural borders on' : title}</em>
              </span>
            </label>
          );
        })}
        {lasso && (
          <label className="smart-row" title="The part of the loop over the sea becomes new land of the country">
            <input type="checkbox" checked={sea} onChange={(e) => useWorld.setState({ lassoSea: e.target.checked })} />
            <span className="tick" />
            <Icon name="island" size={15} />
            <span className="grow">
              Sea too
              <em>Raise new land where the loop is over water</em>
            </span>
          </label>
        )}
      </div>
    </section>
  );
}

/** Size, what to take, smart capture and natural borders: one list that scrolls when it outgrows the screen. */
function BrushOptions() {
  const brushMode = useWorld((s) => s.brushMode);
  const brushSize = useWorld((s) => s.brushSize);
  if (brushMode === 'pick') return <NaturalBorders />;
  return (
    <div className="brush-scroll">
      {brushMode === 'paint' && (
        <label className="brush-size">
          <span>Brush</span>
          <input type="range" min={0} max={60} value={brushSize} onChange={(e) => useWorld.setState({ brushSize: +e.target.value })} />
          <small>{brushSize === 0 ? 'One region' : `${brushSize}px`}</small>
        </label>
      )}
      {brushMode === 'lasso' ? <LassoClaim /> : brushMode === 'paint' && <CutToggle />}
      {brushMode !== 'whole' && <SmartOptions />}
      <NaturalBorders />
    </div>
  );
}

/** The brush takes only the land it covers, cutting the regions on its edge. */
function CutToggle() {
  const cut = useWorld((s) => s.brushCut);
  const mode = useWorld((s) => s.brushMode);
  const size = useWorld((s) => s.brushSize);
  return (
    <>
      <label className="toggle" title="Take only the land under the brush or inside the loop: regions on the edge are cut in two">
        <input type="checkbox" checked={cut} onChange={(e) => useWorld.setState({ brushCut: e.target.checked })} />
        <span className="switch" />
        <Icon name="knife" size={15} /> Cut regions (take only what is covered)
      </label>
      {cut && mode === 'paint' && size === 0 && <p className="hint">Give the brush a size: at “One region” it still takes whole regions.</p>}
    </>
  );
}

function DesktopToolDock() {
  const tool = useWorld((s) => s.tool);
  const brushCid = useWorld((s) => s.brushCid);
  const country = useWorld((s) => s.doc?.countries[brushCid]);
  const brushMode = useWorld((s) => s.brushMode);
  const multi = useWorld((s) => s.multiSelect);
  return (
    <div className="tooldock">
      <ToolButtons />
      {tool === 'paint' && (
        <div className="brush glass">
          <div className="brush-row">
            <span className="brush-swatch" style={{ background: country?.color ?? 'transparent' }} />
            <CountryPicker value={brushCid} allowNone noneLabel="Unclaimed (erase)" onChange={(cid) => useWorld.setState({ brushCid: cid })} />
          </div>
          <div className="segmented">
            {BRUSH_MODES.map(([m, icon, label]) => (
              <button key={m} className={brushMode === m ? 'on' : ''} onClick={() => useWorld.setState({ brushMode: m })}>
                <Icon name={icon} size={14} /> {label}
              </button>
            ))}
          </div>
          <BrushOptions />
          <p className="hint">
            {brushMode === 'lasso' ? 'Draw a loop around the land to take' : 'Drag to paint'} · <kbd>Alt</kbd>+click picks a country · <kbd>Ctrl</kbd>+click takes a whole country · hold <kbd>Space</kbd> to pan
          </p>
        </div>
      )}
      {tool === 'select' && (
        <button
          className={'multi-toggle glass' + (multi ? ' on' : '')}
          onClick={() => useWorld.setState({ multiSelect: !multi })}
          title="Tap regions to add them to the selection (same as Shift+click)"
        >
          <Icon name="plus" size={14} /> Multi-select
        </button>
      )}
      {tool === 'split' && (
        <div className="brush glass">
          <SplitModes />
        </div>
      )}
      {tool === 'city' && (
        <div className="brush glass">
          <p className="hint">Click the map to place a city · drag a city to move it · click one to edit it</p>
        </div>
      )}
      {tool === 'draw' && (
        <div className="brush glass">
          <DrawOptions />
        </div>
      )}
    </div>
  );
}

/** A world made from an idea on the home screen: once it is open, the chat starts building it. */
function PendingIdea() {
  const idea = usePendingIdea((s) => s.idea);
  const doc = useWorld((s) => s.doc);
  useEffect(() => {
    if (!idea || !doc) return;
    usePendingIdea.setState({ idea: null });
    if (!hasKey()) {
      openAISettings('key');
      return;
    }
    openChat(true);
    // A world takes many steps: more rounds than an ordinary question.
    setTimeout(() => void sendChat(ideaPrompt(idea), { rounds: 120 }), 600);
  }, [idea, doc]);
  return null;
}

/** Opens the chat with Claude (or asks for a key first). */
function ChatButton() {
  const open = useChat((s) => s.open);
  const busy = useChat((s) => s.busy);
  const ok = useHasKey();
  return (
    <button
      className={'icon-btn ai-btn' + (open ? ' on' : '') + (busy ? ' busy' : '')}
      onClick={() => openChat(!open)}
      title={ok ? 'Chat with Claude: write lore, change the map (I)' : 'Chat with Claude — add your API key first'}
    >
      <Icon name="sparkle" />
    </button>
  );
}

/** How many proposals wait for a decision. */
function ProposalCount() {
  const n = useWorld((s) => s.doc?.proposals?.items.filter((p) => !p.status).length ?? 0);
  return n ? <small className="menu-count">{n}</small> : null;
}

/** Phones: everything not in the bottom bar, in one sheet of big tiles, grouped like the desktop menus. */
const PHONE_MORE: [string, { id: string; label: string; icon: IconName; run: () => void }[]][] = [
  [
    'Explore this world',
    [
      { id: 'stats', label: 'Statistics', icon: 'chart', run: () => useWorld.setState({ statsOpen: true }) },
      { id: 'flags', label: 'Flags', icon: 'flag', run: () => useWorld.setState({ galleryOpen: true }) },
      { id: 'names', label: 'Names', icon: 'quill', run: () => useWorld.setState({ namesOpen: true }) },
      { id: 'encyclopedia', label: 'Encyclopedia', icon: 'book', run: () => useWorld.setState({ encyclopedia: useWorld.getState().selection.cid ?? '' }) },
      { id: 'chat', label: 'Chat with Claude', icon: 'sparkle', run: () => openChat(true) },
      { id: 'claude', label: 'Lore in batches', icon: 'quill', run: () => openClaude(useWorld.getState().selection.cid ?? undefined) },
      { id: 'aisettings', label: 'Claude settings', icon: 'tune', run: () => openAISettings('key') },
      { id: 'aidetails', label: 'Fill details (Claude)', icon: 'list', run: () => (hasKey() ? void fillAllDetails(false) : openAISettings('key')) },
      { id: 'proposals', label: 'Proposals', icon: 'list', run: () => openProposals() },
      { id: 'random', label: 'Random country', icon: 'dice', run: () => surprise() },
    ],
  ],
  [
    'Tools',
    [
      { id: 'measure', label: 'Measure', icon: 'ruler', run: () => setTool('measure') },
      { id: 'find', label: 'Find & replace', icon: 'replace', run: () => useWorld.setState({ findOpen: true }) },
      { id: 'repair', label: 'Repair & automate', icon: 'heal', run: () => useWorld.setState({ advancedOpen: true }) },
    ],
  ],
  [
    'Map',
    [
      { id: 'look', label: 'Look & layers', icon: 'palette', run: () => openMapPanel('style') },
      { id: 'globe', label: 'Globe', icon: 'globe', run: () => useWorld.setState((s) => ({ globe: !s.globe })) },
      { id: 'data', label: 'Real-world data', icon: 'database', run: () => openMapPanel('data') },
      { id: 'zen', label: 'Hide the tools', icon: 'eyeOff', run: enterZen },
    ],
  ],
  [
    'Save & share',
    [
      { id: 'map', label: 'Download .map', icon: 'file', run: () => void exportWorld('map') },
      ...(canShareFiles() ? [{ id: 'share', label: 'Share .map…', icon: 'share' as IconName, run: () => void exportWorld('map-share') }] : []),
      { id: 'png', label: 'Picture', icon: 'camera', run: () => void exportWorld('png') },
      { id: 'poster', label: 'Poster', icon: 'frame', run: () => useWorld.setState({ posterOpen: true }) },
      { id: 'geojson', label: 'Regions (.geojson)', icon: 'globe', run: () => void exportWorld('geojson') },
    ],
  ],
];

/**
 * Phones: one bar along the bottom (tools, world, layers, more) and the active tool's options
 * just above it, folded to a single row so the map keeps the screen.
 */
function PhoneDock() {
  const tool = useWorld((s) => s.tool);
  const multi = useWorld((s) => s.multiSelect);
  const worldOpen = useWorld((s) => s.worldOpen);
  const sheet = useWorld((s) => s.worldOpen || (s.detailsOpen && !!(s.selection.cid || s.selection.regions.length || s.selection.city != null || s.markSel || s.planSel)));
  const snapping = useWorld((s) => !!s.snap);
  // Working on a city plan: its own bar takes the place of the tool options.
  const planning = useWorld((s) => !!s.planEdit);
  const globe = useWorld((s) => s.globe);
  const [more, setMore] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  useOutside(moreRef, more, useCallback(() => setMore(false), []));
  const pick = (f: () => void) => () => {
    setMore(false);
    f();
  };
  return (
    <div className="phone-dock">
      {more && (
        <div className="glass phone-more" role="menu" data-keep-open>
          {PHONE_MORE.map(([group, items]) => (
            <section key={group}>
              <div className="menu-label">{group}</div>
              <div className="more-grid">
                {items.map((it) => {
                  const label = it.id === 'globe' ? (globe ? 'Flat map' : 'Globe') : it.label;
                  const icon = it.id === 'globe' ? (globe ? 'flat' : 'globe') : it.icon;
                  return (
                    <button key={it.id} role="menuitem" className="more-tile" onClick={pick(it.run)}>
                      <Icon name={icon} size={20} />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
      {!more && !sheet && !snapping && !planning && (
        <div className="phone-opts">
          {tool === 'paint' && <PhoneBrush />}
          {tool === 'select' && (
            <button className={'multi-toggle glass' + (multi ? ' on' : '')} onClick={() => useWorld.setState({ multiSelect: !multi })}>
              <Icon name="plus" size={14} /> Multi-select
            </button>
          )}
          {tool === 'split' && (
            <div className="phone-brush glass">
              <SplitModes compact />
            </div>
          )}
          {tool === 'city' && <div className="phone-hint glass">Tap to place a city · drag one to move it</div>}
          {tool === 'draw' && (
            <div className="phone-brush glass">
              <DrawOptions compact />
            </div>
          )}
        </div>
      )}
      <nav className="phonebar glass">
        <ToolButtons bare />
        <span className="phonebar-sep" />
        <button
          className={'icon-btn' + (worldOpen ? ' on' : '')}
          onClick={() => {
            setMore(false);
            useWorld.setState({ worldOpen: !worldOpen, detailsOpen: false, layersOpen: false });
          }}
          title="World overview"
          aria-label="World overview"
        >
          <Icon name="list" />
        </button>
        <div className="menu-wrap" ref={moreRef}>
          <button className={'icon-btn' + (more ? ' on' : '')} onClick={() => setMore(!more)} title="More: statistics, tools, map, save & share" aria-label="More">
            <Icon name="more" />
          </button>
        </div>
      </nav>
    </div>
  );
}

/** The brush on phones: country and mode in one row; size and natural borders folded away. */
function PhoneBrush() {
  const brushCid = useWorld((s) => s.brushCid);
  const brushSize = useWorld((s) => s.brushSize);
  const brushMode = useWorld((s) => s.brushMode);
  const country = useWorld((s) => s.doc?.countries[brushCid]);
  const natural = useWorld((s) => naturalOn(s.natural));
  const [open, setOpenState] = useState(() => {
    try {
      return localStorage.getItem('ev.phoneBrushOpen') === '1';
    } catch {
      return false;
    }
  });
  const setOpen = (v: boolean) => {
    setOpenState(v);
    try {
      localStorage.setItem('ev.phoneBrushOpen', v ? '1' : '0');
    } catch {
      /* ignore */
    }
  };
  return (
    <div className={'phone-brush glass' + (open ? ' open' : '')}>
      <div className="brush-row">
        <span className="brush-swatch" style={{ background: country?.color ?? 'transparent' }} />
        <CountryPicker value={brushCid} allowNone noneLabel="Unclaimed (erase)" onChange={(cid) => useWorld.setState({ brushCid: cid })} />
        <div className="segmented icons">
          {BRUSH_MODES.map(([m, icon, label]) => (
            <button key={m} className={brushMode === m ? 'on' : ''} onClick={() => useWorld.setState({ brushMode: m })} title={label} aria-label={label}>
              <Icon name={icon} size={16} />
            </button>
          ))}
        </div>
        <button className={'icon-btn fold' + (open ? ' on' : '')} onClick={() => setOpen(!open)} title={open ? 'Fewer options' : 'Brush options'} aria-expanded={open}>
          <Icon name="tune" size={18} />
          {!open && (brushSize > 0 || natural) && <span className="fold-dot" />}
        </button>
      </div>
      {open && <BrushOptions />}
    </div>
  );
}

/** Stop the brush at rivers and mountain crests, cutting the regions they cross. */
function NaturalBorders() {
  const natural = useWorld((s) => s.natural);
  const on = naturalOn(natural);
  const setRivers = (rivers: RiverLevel) => useWorld.setState({ natural: { ...natural, rivers } });
  const [open, setOpen] = useState(on);
  const summary = on ? [natural.rivers === 'major' ? 'big rivers' : natural.rivers === 'all' ? 'all rivers' : null, natural.crests ? 'crests' : null].filter(Boolean).join(' + ') : 'off';
  if (!open)
    return (
      <button className={'natural folded' + (on ? ' on' : '')} onClick={() => setOpen(true)} title="Stop the brush at rivers and mountain crests (N)">
        <Icon name="river" size={15} />
        <span className="grow">Natural borders</span>
        <small>{summary}</small>
        <Icon name="chevronDown" size={14} />
      </button>
    );
  return (
    <div className={'natural' + (on ? ' on' : '')}>
      <button className="natural-head" onClick={() => setOpen(false)}>
        <span className="grow">Stop at natural borders</span>
        <kbd>N</kbd>
        <Icon name="chevronDown" size={14} className="chev up" />
      </button>
      <div className="natural-row">
        <Icon name="river" size={15} />
        <span className="grow">Rivers</span>
        <div className="segmented">
          {(
            [
              ['off', 'Off', 'The brush crosses rivers'],
              ['major', 'Big', 'Danube, Rhine, Elbe, Loire, Rhône, Po…'],
              ['all', 'All', 'Every river on the map, down to the Main or the Severn'],
            ] as const
          ).map(([v, label, title]) => (
            <button key={v} className={natural.rivers === v ? 'on' : ''} onClick={() => setRivers(v)} title={title}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <label className="toggle">
        <input type="checkbox" checked={natural.crests} onChange={(e) => useWorld.setState({ natural: { ...natural, crests: e.target.checked } })} />
        <span className="switch" />
        <Icon name="mountain" size={15} /> Mountain crests
      </label>
      {on && <p className="hint">Strokes stop at the dashed lines; regions they cross are cut along them. A lasso drawn along one clings to it. With Whole country, you take it up to them.</p>}
    </div>
  );
}

/** Natural borders on or off (N), remembering which ones. */
let lastNatural: { rivers: RiverLevel; crests: boolean } = { rivers: 'major', crests: true };
function toggleNatural() {
  const n = useWorld.getState().natural;
  if (naturalOn(n)) {
    lastNatural = n;
    useWorld.setState({ natural: { rivers: 'off', crests: false } });
    toast('Natural borders off');
  } else {
    useWorld.setState({ natural: lastNatural });
    toast('Brush stops at rivers & crests');
  }
}

// ── Inspector ────────────────────────────────────────────────────────────────


/** The bar shown while a city plan is worked on right on the map. */
function PlanBar() {
  return <PlanEditBar mobile={useMobile()} />;
}

/** The chip of the city plan in view. */
function PlanFloat() {
  return <PlanChip mobile={useMobile()} />;
}

/** What the selection is, for the bubble and the details window. */
function useSelectionView() {
  const sel = useWorld((s) => s.selection);
  const doc = useWorld((s) => s.doc)!;
  const markSel = useWorld((s) => s.markSel);
  const planSel = useWorld((s) => s.planSel);
  const agg = countryAggregates(doc);
  // A quarter, line or station of a city plan, picked on the map.
  const part = planSel ? planSelView(planSel) : null;
  if (part) return { ...part, flag: undefined, city: undefined as number | undefined };
  const mark = markSel ? doc.marks?.[markSel] : undefined;
  if (mark) {
    const noun = markNoun(mark);
    const title = mark.type === 'label' ? mark.text : mark.name || noun[0].toUpperCase() + noun.slice(1);
    const anchor: LngLat = mark.type === 'line' ? mark.coords[Math.floor(mark.coords.length / 2)] : [mark.lng, mark.lat];
    return { key: `mark:${mark.id}`, kind: noun[0].toUpperCase() + noun.slice(1), title, sub: mark.type === 'line' ? DRAW_KINDS.find((k) => k.id === mark.kind)?.label : 'On the map', anchor, body: <MarkPanel id={mark.id} />, color: undefined as string | undefined };
  }
  if (sel.city != null && doc.cities[sel.city]) {
    const c = doc.cities[sel.city];
    const of = Object.values(doc.countries).find((k) => k.capital === c.id);
    return { key: `city:${c.id}`, kind: 'City', city: c.id, title: c.name, sub: of ? `Capital of ${of.name}` : c.capital ? 'Capital' : 'City', anchor: sel.anchor ?? ([c.lng, c.lat] as LngLat), body: <CityPanel id={c.id} /> };
  }
  if (sel.regions.length > 1) {
    const first = doc.regions[sel.regions[0]];
    return { key: 'multi', kind: 'Selection', title: `${sel.regions.length} regions`, sub: 'Give away, merge or found a country', anchor: sel.anchor ?? ([first?.cx ?? 0, first?.cy ?? 0] as LngLat), body: <MultiRegionPanel ids={sel.regions} /> };
  }
  const region = sel.regions.length === 1 ? doc.regions[sel.regions[0]] : undefined;
  // A region picked on the map is the selection itself; its country is one click (or link) away.
  if (region && doc.countries[region.cid]) {
    const c = doc.countries[region.cid];
    const st = region.state ? c.states?.[region.state]?.name : undefined;
    const occ = region.occ ? doc.countries[region.occ]?.name : undefined;
    return {
      key: `region:${region.id}`,
      kind: 'Region',
      title: region.name,
      flag: c,
      sub: [st, c.name, occ ? `held by ${occ}` : null].filter(Boolean).join(' · '),
      anchor: sel.anchor ?? ([region.cx, region.cy] as LngLat),
      body: (
        <div className="panel-body">
          <button className="part-of" onClick={() => select({ cid: c.cid, anchor: sel.anchor })} title="Open the country">
            <Flag country={c} size={22} />
            <span className="grow">
              <small>Part of</small>
              <strong>{c.name}</strong>
            </span>
            <Icon name="chevron" size={16} />
          </button>
          <RegionCard region={region} />
          <RegionExtras region={region} />
        </div>
      ),
    };
  }
  if (sel.cid && doc.countries[sel.cid]) {
    const c = doc.countries[sel.cid];
    const a = agg[c.cid];
    const popKey = doc.settings.stats.find((s) => s.scale)?.key;
    const facts = [a ? fmtCompact(a.area) + ' km²' : null, popKey && a?.vals[popKey] ? fmtCompact(a.vals[popKey]) + ' people' : null].filter(Boolean).join(' · ');
    return {
      key: `country:${c.cid}`,
      kind: 'Country',
      title: c.name,
      flag: c,
      sub: region ? region.name : facts,
      anchor: sel.anchor ?? (region ? ([region.cx, region.cy] as LngLat) : c.label ?? ([0, 0] as LngLat)),
      body: <CountryPanel cid={c.cid} />,
    };
  }
  if (region)
    return {
      key: `region:${region.id}`,
      kind: 'Region',
      title: region.name,
      sub: 'Unclaimed land',
      anchor: sel.anchor ?? ([region.cx, region.cy] as LngLat),
      body: (
        <div className="panel-body">
          <RegionCard region={region} />
          <RegionExtras region={region} />
        </div>
      ),
    };
  return null;
}

/** True when `p` is on the hidden hemisphere of the globe (more than ~80° of arc from the view centre). */
function farSide(center: { lng: number; lat: number }, p: LngLat, globe: boolean) {
  if (!globe) return false;
  const r = Math.PI / 180;
  const cos = Math.sin(center.lat * r) * Math.sin(p[1] * r) + Math.cos(center.lat * r) * Math.cos(p[1] * r) * Math.cos((p[0] - center.lng) * r);
  return cos < Math.cos(80 * r);
}

/** A small card pointing at the selection on the map; opens the full details. */
function SelectionBubble() {
  const view = useSelectionView();
  const tool = useWorld((s) => s.tool);
  const details = useWorld((s) => s.detailsOpen);
  const ref = useRef<HTMLDivElement>(null);
  const anchor = view?.anchor;
  useEffect(() => {
    const map = mapCtl?.map;
    if (!map || !anchor) return;
    let lastX = NaN;
    let lastY = NaN;
    let lastHidden: boolean | null = null;
    // Placed in the map's own render pass, at sub-pixel precision: the bubble moves in the very
    // frame the map does. (Waiting for the next animation frame, and rounding to whole pixels,
    // is what made it trail and judder.)
    const place = () => {
      const el = ref.current;
      if (!el) return;
      const p = map.project(anchor);
      const c = map.getContainer();
      // Hidden when its spot is off screen or on the far side of the globe.
      const hidden = p.x < 0 || p.y < 0 || p.x > c.clientWidth || p.y > c.clientHeight || farSide(map.getCenter(), anchor, useWorld.getState().globe);
      if (hidden !== lastHidden) {
        el.style.visibility = hidden ? 'hidden' : '';
        lastHidden = hidden;
      }
      if (p.x === lastX && p.y === lastY) return;
      lastX = p.x;
      lastY = p.y;
      el.style.transform = `translate3d(${p.x.toFixed(2)}px, ${p.y.toFixed(2)}px, 0)`;
    };
    place();
    map.on('render', place);
    map.on('resize', place);
    return () => {
      map.off('render', place);
      map.off('resize', place);
    };
  }, [anchor, view?.key]);
  const editing = useWorld((s) => !!s.planEdit);
  const planned = useWorld((s) => view?.city != null && !!s.doc?.cityPlans?.[view.city]);
  if (!view || details || editing || (tool !== 'select' && tool !== 'city' && tool !== 'draw')) return null;
  return (
    <div ref={ref} className="sel-bubble-anchor">
      <div className="sel-bubble glass" key={view.key + (view.sub ?? '')}>
        <button className="sel-bubble-main" onClick={() => useWorld.setState({ detailsOpen: true })} title="Open the details">
          {view.flag ? (
            <Flag country={view.flag} size={26} />
          ) : view.color ? (
            <span className="sel-bubble-icon" style={{ background: view.color }} />
          ) : (
            <span className="sel-bubble-icon">
              <Icon name={view.kind === 'City' ? 'city' : 'flat'} size={16} />
            </span>
          )}
          <span className="grow">
            <strong>{view.title}</strong>
            {view.sub && <small>{view.sub}</small>}
          </span>
          <span className="sel-bubble-go">
            Details <Icon name="chevron" size={14} />
          </span>
        </button>
        {view.city != null && (
          <button
            className="sel-bubble-open"
            onClick={() => (planned ? flyToPlan(view.city!) : void startPlan(view.city!))}
            title={planned ? 'Zoom in on its plan: quarters and transit lines' : 'Make a plan of the city: its quarters and transit, on the map'}
          >
            <Icon name={planned ? 'districts' : 'plus'} size={15} /> Plan
          </button>
        )}
        <button
          className="icon-btn sel-bubble-x"
          onClick={() => {
            select({});
            useWorld.setState({ markSel: null, planSel: null });
          }}
          title="Close (Esc)"
        >
          <Icon name="x" size={14} />
        </button>
      </div>
    </div>
  );
}

/**
 * Reports how much of the screen a docked panel covers, so the map centres and fits things in
 * the part that stays visible (see MapController.updatePadding).
 */
export function useDockInset(id: string, ref: RefObject<HTMLElement | null>, active: boolean, mobile: boolean) {
  useEffect(() => {
    const el = ref.current;
    const put = (v: { right: number; bottom: number } | null) =>
      useWorld.setState((s) => {
        const docks = { ...s.docks };
        if (v) docks[id] = v;
        else delete docks[id];
        return { docks };
      });
    if (!active || !el) {
      put(null);
      return;
    }
    const report = () => {
      const r = el.getBoundingClientRect();
      const v = mobile ? { right: 0, bottom: Math.max(0, window.innerHeight - r.top) } : { right: Math.max(0, window.innerWidth - r.left), bottom: 0 };
      const cur = useWorld.getState().docks[id];
      if (!cur || cur.right !== v.right || cur.bottom !== v.bottom) put(v);
    };
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    window.addEventListener('resize', report);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', report);
      put(null);
    };
  }, [id, ref, active, mobile]);
}

/**
 * Keeps the selection in the visible part of the map when its details open. Picked on the map:
 * the spot stays in view at the same zoom (no zooming out from where you were working).
 * Picked from a list or a search: the country's mainland or the regions are framed.
 */
function focusSelection() {
  const { selection: sel, doc, planSel } = useWorld.getState();
  if (!doc || !mapCtl) return;
  if (planSel?.at) {
    if (!mapCtl.inView([planSel.at])) mapCtl.centerOn(planSel.at);
  } else if (sel.city != null && doc.cities[sel.city]) {
    const c = doc.cities[sel.city];
    if (!mapCtl.inView([[c.lng, c.lat]])) mapCtl.centerOn([c.lng, c.lat]);
  } else if (sel.anchor) {
    if (!mapCtl.inView([sel.anchor])) mapCtl.centerOn(sel.anchor);
  } else if (sel.cid && doc.countries[sel.cid]) mapCtl.fitBounds(countryBounds(sel.cid), 6, { keepDetails: true });
  else if (sel.regions.length) mapCtl.fitBounds(boundsOf(sel.regions), 7, { keepDetails: true });
}

/** The selection's full page, docked beside the map (below it on phones) so the map stays in view. */
function DetailsDock() {
  const open = useWorld((s) => s.detailsOpen);
  const view = useSelectionView();
  const mobile = useMobile();
  const ref = useRef<HTMLElement>(null);
  const shown = open && !!view;
  const { size, head, setSize } = useSheet(shown, mobile);
  const peek = size === 'peek';
  // Desktop: the dock can take the whole screen, to read a long article.
  const [full, setFull] = useState(false);
  const isFull = mobile ? size === 'full' : full;
  useDockInset('details', ref, shown, mobile);
  const key = view?.key;
  useEffect(() => {
    if (!shown) return;
    // After the dock has reported its size, so the fit uses the visible part of the map.
    const id = requestAnimationFrame(() => requestAnimationFrame(focusSelection));
    return () => cancelAnimationFrame(id);
  }, [shown, key]);
  if (!shown || !view) return null;
  return (
    <aside ref={ref} className={'dock details-dock glass' + (mobile ? ' dock-bottom' : '') + (mobile && size !== 'half' ? ' ' + size : '') + (!mobile && full ? ' full' : '')}>
      <div className="dock-head" {...head}>
        {mobile && <span className="sheet-handle" aria-hidden />}
        <span className="details-kind">{mobile && peek ? `${view.kind} · ${view.title}` : view.kind}</span>
        <div className="grow" />
        <button
          className="icon-btn"
          onClick={() => (mobile ? setSize(isFull ? 'half' : 'full') : setFull(!full))}
          title={isFull ? 'Back beside the map' : 'Full screen'}
        >
          <Icon name={isFull ? 'shrink' : 'expand'} />
        </button>
        <button className="icon-btn" onClick={() => useWorld.setState({ detailsOpen: false })} title="Close (Esc)">
          <Icon name="x" />
        </button>
      </div>
      <div className="dock-scroll page" key={view.key}>
        {view.body}
      </div>
    </aside>
  );
}

type SheetSize = 'peek' | 'half' | 'full';
const SHEET_SIZES: SheetSize[] = ['peek', 'half', 'full'];

/**
 * Phones: a sheet's header is its handle. Dragged up the sheet takes most of the screen, dragged
 * down it folds to just that header (the map gets the screen back); a tap folds or unfolds it.
 * The header's own buttons are left alone.
 */
function useSheet(shown: boolean, mobile: boolean): { size: SheetSize; head: HTMLAttributes<HTMLDivElement>; setSize: (s: SheetSize) => void } {
  const [size, setSize] = useState<SheetSize>('half');
  const drag = useRef<{ y: number; dy: number; el: HTMLElement } | null>(null);
  useEffect(() => {
    if (!shown) setSize('half');
  }, [shown]);
  if (!mobile) return { size: 'half', head: {}, setSize };
  const end = () => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    d.el.style.transform = '';
    d.el.style.transition = '';
    const i = SHEET_SIZES.indexOf(size);
    if (Math.abs(d.dy) < 8) setSize(size === 'peek' ? 'half' : 'peek');
    else if (d.dy > 50) setSize(SHEET_SIZES[Math.max(0, i - (d.dy > 240 ? 2 : 1))]);
    else if (d.dy < -36) setSize(SHEET_SIZES[Math.min(2, i + (d.dy < -240 ? 2 : 1))]);
  };
  return {
    size,
    setSize,
    head: {
      onPointerDown: (e) => {
        if ((e.target as Element).closest('button, input, a, textarea, select')) return;
        const el = e.currentTarget.closest<HTMLElement>('.dock-bottom');
        if (!el) return;
        drag.current = { y: e.clientY, dy: 0, el };
        e.currentTarget.setPointerCapture(e.pointerId);
      },
      onPointerMove: (e) => {
        const d = drag.current;
        if (!d) return;
        d.dy = e.clientY - d.y;
        // The sheet follows the finger down, and gives a little when pulled up.
        d.el.style.transition = 'none';
        d.el.style.transform = `translateY(${d.dy > 0 ? d.dy : d.dy / 5}px)`;
      },
      onPointerUp: end,
      onPointerCancel: end,
    },
  };
}

/** The world overview: a side panel on desktop; on phones a panel opened from a button, so the map gets the whole screen. */
function Inspector() {
  const doc = useWorld((s) => s.doc)!;
  const mobile = useMobile();
  const details = useWorld((s) => s.detailsOpen && !!(s.selection.cid || s.selection.regions.length || s.selection.city != null || s.markSel || s.planSel));
  const worldOpen = useWorld((s) => s.worldOpen);
  const [collapsed, setCollapsed] = useState(false);
  const ref = useRef<HTMLElement>(null);
  // The details panel takes the same place.
  const shown = !details && (mobile ? worldOpen : true);
  const { size, head } = useSheet(shown, mobile);
  useDockInset('world', ref, shown && !(collapsed && !mobile), mobile);
  const countries = Object.keys(doc.countries).length;

  // On phones the bottom bar opens it.
  if (!shown) return null;
  return (
    <aside ref={ref} className={'inspector dock glass' + (mobile ? ' dock-bottom' : '') + (collapsed && !mobile ? ' collapsed' : '') + (mobile && size !== 'half' ? ' ' + size : '')}>
      <div className="inspector-head" {...head}>
        {mobile && <span className="sheet-handle" aria-hidden />}
        <span className="head-icon">
          <Icon name="globe" />
        </span>
        <h2 className="grow">
          {doc.meta.title}
          {mobile && <small> · {countries} countries</small>}
        </h2>
        {mobile ? (
          <button className="icon-btn" onClick={() => useWorld.setState({ worldOpen: false })} title="Close">
            <Icon name="x" />
          </button>
        ) : (
          <button className="icon-btn collapse-btn" onClick={() => setCollapsed(!collapsed)} title={collapsed ? 'Expand' : 'Collapse'}>
            <Icon name="chevronDown" className={'chev' + (collapsed ? '' : ' up')} />
          </button>
        )}
      </div>
      <div className="inspector-scroll">
        <div className="page">
          <WorldPanel />
        </div>
      </div>
    </aside>
  );
}

// ── Layers ───────────────────────────────────────────────────────────────────

const STYLES: { id: MapStyleId; label: string; desc: string }[] = [
  { id: 'political', label: 'Political', desc: 'Country colours with relief shading' },
  { id: 'atlas', label: 'Atlas', desc: 'Physical relief with fine borders' },
  { id: 'plain', label: 'Plain', desc: 'Flat colours, like A+ World Map' },
  { id: 'night', label: 'Night', desc: 'Dark, for screenshots' },
  { id: 'antique', label: 'Antique', desc: 'Old engraved map: paper, washed colours, water lines' },
];

type LayerItem = { key: keyof Layers; label: string; icon: IconName; hint: string; needs?: keyof Layers };

/** The map's layers, a page of tiles for each kind of thing on it. */
const LAYER_TABS: { id: MapTab; label: string; icon: IconName; items: LayerItem[] }[] = [
  {
    id: 'names',
    label: 'Names',
    icon: 'text',
    items: [
      { key: 'countryLabels', label: 'Countries', icon: 'text', hint: 'Country names' },
      { key: 'flags', label: 'Flags', icon: 'flag', hint: 'Flags beside country names', needs: 'countryLabels' },
      { key: 'curvedLabels', label: 'Curved', icon: 'route', hint: 'Country names bend along the country', needs: 'countryLabels' },
      { key: 'regionLabels', label: 'Regions', icon: 'districts', hint: 'Region names' },
      { key: 'water', label: 'Seas', icon: 'river', hint: 'Names of seas and lakes' },
    ],
  },
  {
    id: 'borders',
    label: 'Borders',
    icon: 'stripes',
    items: [
      { key: 'regionBorders', label: 'Regions', icon: 'districts', hint: 'Lines between regions' },
      { key: 'stateBorders', label: 'States', icon: 'crownSmall', hint: 'Dashed lines between the states of a country' },
      { key: 'occupation', label: 'Occupied', icon: 'stripes', hint: 'Stripes over occupied land' },
      { key: 'marks', label: 'Drawings', icon: 'pen', hint: 'Roads, routes, names & pins' },
    ],
  },
  {
    id: 'land',
    label: 'Land',
    icon: 'mountain',
    items: [
      { key: 'heightTint', label: 'Heights', icon: 'mountain', hint: 'Height colours, peaks fading to white' },
      { key: 'flagColors', label: 'Flag colours', icon: 'palette', hint: 'Every country takes the colours of its flag' },
      { key: 'shading', label: 'Shading', icon: 'sparkle', hint: 'Light and shadow on the slopes' },
      { key: 'relief', label: 'Relief', icon: 'image', hint: 'Terrain relief picture (Atlas look)' },
      { key: 'terrain', label: '3D', icon: 'island', hint: 'Mountains in 3D (tilt the map)' },
      { key: 'tanaka', label: 'Contours', icon: 'contours', hint: 'Lit contour lines (Tanaka): terraces of light and shadow' },
      { key: 'climate', label: 'Climates', icon: 'sun', hint: 'Climate zones (Köppen): rainforest, desert, steppe, tundra…' },
    ],
  },
  {
    id: 'city',
    label: 'Cities',
    icon: 'city',
    items: [
      { key: 'cities', label: 'Cities', icon: 'city', hint: 'Cities and capitals, with their names' },
      { key: 'urban', label: 'Urban', icon: 'image', hint: 'Built-up areas' },
      { key: 'cityPlans', label: 'City plans', icon: 'districts', hint: 'The plans of cities, drawn when zoomed in on them' },
      { key: 'planQuarters', label: 'Quarters', icon: 'districts', hint: 'The quarters of the city plans', needs: 'cityPlans' },
      { key: 'planTransit', label: 'Transit', icon: 'train', hint: 'Metro, tram, train and bus lines of the city plans', needs: 'cityPlans' },
      { key: 'planStreets', label: 'Streets', icon: 'route', hint: 'Real streets, rails and water inside the city plans, zoomed in close', needs: 'cityPlans' },
      { key: 'planDensity', label: 'Density', icon: 'people', hint: 'Quarters coloured by how many people live there per km²', needs: 'planQuarters' },
    ],
  },
  {
    id: 'sky',
    label: 'Sky & sea',
    icon: 'river',
    items: [
      { key: 'waves', label: 'Waves', icon: 'river', hint: 'Animated water and surf' },
      { key: 'rivers', label: 'Rivers', icon: 'river', hint: 'Rivers, shown over borders too' },
      { key: 'clouds', label: 'Clouds', icon: 'sparkle', hint: 'Soft clouds over the globe, clearing as you zoom in' },
      { key: 'graticule', label: 'Grid', icon: 'globe', hint: 'Lines of latitude and longitude' },
      { key: 'atmosphere', label: 'Halo', icon: 'sparkle', hint: 'A glowing halo of atmosphere around the globe' },
      { key: 'lights', label: 'Night lights', icon: 'moon', hint: 'City lights seen from space (NASA Black Marble)' },
      { key: 'winds', label: 'Winds', icon: 'wind', hint: 'Prevailing surface winds, animated' },
      { key: 'currents', label: 'Currents', icon: 'current', hint: 'The great ocean currents, warm in red and cold in blue, animated' },
    ],
  },
];

/** The Map panel's pages: its look first, then what is drawn on it, then real-world data. */
const MAP_TABS: { id: MapTab; label: string; icon: IconName }[] = [
  { id: 'style', label: 'Look', icon: 'palette' },
  ...LAYER_TABS.map(({ id, label, icon }) => ({ id, label: label === 'Sky & sea' ? 'Sky' : label, icon })),
  { id: 'data', label: 'Data', icon: 'database' },
];

/** Opens the Map panel on one of its pages. */
export function openMapPanel(tab?: MapTab) {
  useWorld.setState((s) => ({ layersOpen: true, mapTab: tab ?? s.mapTab }));
}

/**
 * The map controls (globe, the Map panel, hiding the tools) and the Map panel itself: one place
 * for everything about how the map looks — style, what it is coloured by, the layers drawn on
 * it and real-world data — none of which changes the world.
 */
function LayersPanel() {
  const open = useWorld((s) => s.layersOpen);
  const setOpen = useCallback((v: boolean) => useWorld.setState({ layersOpen: v }), []);
  const ref = useRef<HTMLDivElement>(null);
  useOutside(ref, open, useCallback(() => setOpen(false), [setOpen]));
  const mapStyle = useWorld((s) => s.mapStyle);
  const globe = useWorld((s) => s.globe);
  const layers = useWorld((s) => s.layers);
  const tabId = useWorld((s) => s.mapTab);
  const overlays = useWorld((s) => s.doc?.overlays?.length ?? 0);
  const layerTab = LAYER_TABS.find((t) => t.id === tabId);
  return (
    <div className="layers" ref={ref}>
      <div className="layers-buttons glass">
        <button className={'icon-btn' + (open ? ' on' : '')} onClick={() => setOpen(!open)} title="Map: look, layers & data (L)">
          <Icon name="layers" />
        </button>
        <button className="icon-btn" onClick={() => useWorld.setState({ globe: !globe })} title={globe ? 'Flat map (G)' : 'Globe (G)'}>
          <Icon name={globe ? 'flat' : 'globe'} />
        </button>
        <button className="icon-btn hide-phone" onClick={enterZen} title="Hide the tools, just the map (H)">
          <Icon name="eyeOff" />
        </button>
      </div>
      {open && (
        <div className="layers-pop glass">
          <div className="map-head">
            <Icon name="layers" size={16} />
            <strong className="grow">Map</strong>
            <small>How it looks — never changes your world</small>
          </div>
          <div className="layer-tabs" role="tablist">
            {MAP_TABS.map((t) => {
              const items = LAYER_TABS.find((l) => l.id === t.id)?.items;
              const count = items ? `${items.filter((i) => layers[i.key]).length}/${items.length}` : t.id === 'data' ? (overlays ? `${overlays} on` : 'off') : null;
              return (
                <button
                  key={t.id}
                  role="tab"
                  aria-selected={tabId === t.id}
                  className={'layer-tab' + (tabId === t.id ? ' on' : '')}
                  onClick={() => useWorld.setState({ mapTab: t.id })}
                >
                  <Icon name={t.icon} size={15} />
                  <span>{t.label}</span>
                  <small>{count ?? '\u00a0'}</small>
                </button>
              );
            })}
          </div>
          <div className="map-page" key={tabId}>
            {tabId === 'style' && (
              <>
                <div className="menu-label">Style</div>
                <div className="style-grid">
                  {STYLES.map((s) => (
                    <button key={s.id} className={'style-chip ' + s.id + (mapStyle === s.id ? ' on' : '')} onClick={() => useWorld.setState({ mapStyle: s.id })} title={s.desc}>
                      <span className="style-preview" />
                      {s.label}
                    </button>
                  ))}
                </div>
                <div className="menu-label">Colour the countries by</div>
                <ThematicPicker />
                <div className="menu-label">View</div>
                <div className="segmented">
                  <button className={globe ? 'on' : ''} onClick={() => useWorld.setState({ globe: true })}>
                    <Icon name="globe" size={14} /> Globe
                  </button>
                  <button className={globe ? '' : 'on'} onClick={() => useWorld.setState({ globe: false })}>
                    <Icon name="flat" size={14} /> Flat map
                  </button>
                </div>
              </>
            )}
            {layerTab && (
              <div className="layer-tiles">
                {layerTab.items.map((i) => {
                  const off = !!i.needs && !layers[i.needs];
                  return (
                    <button
                      key={i.key}
                      className={'layer-tile' + (layers[i.key] ? ' on' : '')}
                      disabled={off}
                      aria-pressed={layers[i.key]}
                      title={i.hint}
                      onClick={() => useWorld.setState({ layers: { ...layers, [i.key]: !layers[i.key] } })}
                    >
                      <Icon name={i.icon} size={18} />
                      <span>{i.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
            {tabId === 'sky' && <SeaLevelControl />}
            {tabId === 'land' && layers.climate && <ClimateLegend />}
            {tabId === 'city' && <p className="hint">Plans show when you zoom in on a city that has one. To make one, pick a city and tap Plan.</p>}
            {tabId === 'data' && <DataLayers />}
          </div>
        </div>
      )}
    </div>
  );
}

/** Global keyboard shortcuts for the editor. */
export function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      const k = e.key.toLowerCase();
      // Working on a city plan: Esc puts the work down (Enter and Backspace belong to the drawing).
      if (useWorld.getState().planEdit) {
        if (k === 'escape') planBack();
        if (!(e.ctrlKey || e.metaKey)) return;
      }
      if ((e.ctrlKey || e.metaKey) && k === 's') {
        e.preventDefault();
        if (useWorld.getState().doc) flushAutosave().then(() => toast('Saved', 'ok'));
      } else if ((e.ctrlKey || e.metaKey) && k === 'e') {
        e.preventDefault();
        if (useWorld.getState().doc) exportWorld('map');
      } else if ((e.ctrlKey || e.metaKey) && k === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if ((e.ctrlKey || e.metaKey) && k === 'y') {
        e.preventDefault();
        redo();
      } else if ((e.ctrlKey || e.metaKey) && k === 'h') {
        e.preventDefault();
        if (useWorld.getState().doc) useWorld.setState({ findOpen: true });
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        if (k === 'v') setTool('select');
        else if (k === 'b') setTool('paint');
        else if (k === 'k') setTool('split');
        else if (k === 'c') setTool('city');
        else if (k === 'd') setTool('draw');
        else if (k === 'm' && useWorld.getState().doc) setTool(useWorld.getState().tool === 'measure' ? 'select' : 'measure');
        else if (k === 's' && useWorld.getState().doc) useWorld.setState((s) => ({ statsOpen: !s.statsOpen }));
        else if (k === 'o' && useWorld.getState().doc) (useWorld.getState().layersOpen && useWorld.getState().mapTab === 'data' ? useWorld.setState({ layersOpen: false }) : openMapPanel('data'));
        else if (k === 'g') useWorld.setState((s) => ({ globe: !s.globe }));
        else if (k === 'l') useWorld.setState((s) => ({ layersOpen: !s.layersOpen }));
        else if (k === 'r' && useWorld.getState().doc) surprise();
        else if (k === 'i' && useWorld.getState().doc) openChat(!useChat.getState().open);
        else if (k === 'escape' && useAI.getState().settingsOpen) useAI.setState({ settingsOpen: false });
        else if (k === 'a' && useWorld.getState().doc) useWorld.setState((s) => ({ advancedOpen: !s.advancedOpen }));
        else if (k === 'f' && useWorld.getState().doc) useWorld.setState((s) => ({ galleryOpen: !s.galleryOpen }));
        else if (k === 'e' && useWorld.getState().doc) useWorld.setState((s) => ({ encyclopedia: s.encyclopedia === null ? s.selection.cid ?? '' : null }));
        else if (k === 'p' && useWorld.getState().doc) exportWorld('png');
        else if (k === 'h' && useWorld.getState().doc) (useWorld.getState().zen ? useWorld.setState({ zen: false }) : enterZen());
        else if (k === 'u' && useWorld.getState().doc) (useWorld.getState().allianceView ? useWorld.setState({ allianceView: null }) : viewAlliance('all'));
        else if (k === 'n' && useWorld.getState().doc) toggleNatural();
        else if (k === 'escape' && useWorld.getState().zen) useWorld.setState({ zen: false });
        else if (e.key === '?') useWorld.setState((s) => ({ help: !s.help }));
        else if (k === '[') useWorld.setState((s) => ({ brushSize: Math.max(0, s.brushSize - 5) }));
        else if (k === ']') useWorld.setState((s) => ({ brushSize: Math.min(60, s.brushSize + 5) }));
        else if (k === 'escape' && useWorld.getState().flagMakerFor) useWorld.setState({ flagMakerFor: null });
        else if (k === 'escape' && useWorld.getState().snap) {
          const snap = useWorld.getState().snap!;
          useWorld.setState({ snap: snap.drawing ? { ...snap, drawing: false } : null });
        }
        else if (k === 'escape' && useWorld.getState().statsOpen) useWorld.setState({ statsOpen: false });
        else if (k === 'escape' && useWorld.getState().findOpen) useWorld.setState({ findOpen: false });
        else if (k === 'escape' && useWorld.getState().posterOpen) useWorld.setState({ posterOpen: false });
        else if (k === 'escape' && useWorld.getState().detailsOpen) useWorld.setState({ detailsOpen: false });
        else if (k === 'escape' && useWorld.getState().worldOpen) useWorld.setState({ worldOpen: false });
        else if (k === 'escape' && useWorld.getState().help) useWorld.setState({ help: false });
        else if (k === 'escape' && useWorld.getState().advancedOpen) useWorld.setState({ advancedOpen: false });
        else if (k === 'escape' && useWorld.getState().galleryOpen) useWorld.setState({ galleryOpen: false });
        else if (k === 'escape' && useWorld.getState().encyclopedia !== null) useWorld.setState({ encyclopedia: null });
        else if (k === 'escape' && useWorld.getState().claudeFor) useWorld.setState({ claudeFor: null });
        else if (k === 'escape' && useWorld.getState().proposalsOpen !== null && !useWorld.getState().proposalPreview) useWorld.setState({ proposalsOpen: null });
        else if (k === 'escape' && useWorld.getState().markSel) useWorld.setState({ markSel: null });
        else if (k === 'escape' && useWorld.getState().planSel) useWorld.setState({ planSel: null });
        else if (k === 'escape' && useWorld.getState().tool !== 'split' && useWorld.getState().tool !== 'draw') {
          if (useWorld.getState().tool !== 'select') setTool('select');
          else select({});
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
