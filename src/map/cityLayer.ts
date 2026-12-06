// City plans on the world map: when zoomed in on a city that has a plan, its outline, quarters,
// transit network and (online) its real streets are drawn right there, over the country. Also the
// taps that work on a plan (growing it, drawing a quarter, placing stations), handed over by the
// map controller while a plan is being worked on.
import type { ExpressionSpecification, FilterSpecification, GeoJSONSource, Map as MLMap, MapGeoJSONFeature, MapMouseEvent, PointLike } from 'maplibre-gl';
import type { Feature, FeatureCollection, Geometry, MultiPolygon, Polygon } from 'geojson';
import type { CityPlan, District, LngLat } from '../types';
import { toast, useWorld, type Layers, type PlanSel } from '../world/store';
import { addDistrict, addStop, updateStation, densityColors, districtAt, districtTitle, linesAt, MODES, planOf, planOutline, ringGeom, shortName, transitFeatures } from '../world/city';
import { fmtCompact } from '../util';
import { offeredAreas, tapArea, tapBeyond, usePlanUi } from '../world/planActions';
import { labelPoint, pointInGeom } from '../geo/engine';
import { simplify } from '../io/osm';
import type { Candidate } from '../io/osm';

const fc = (features: Feature[]): FeatureCollection => ({ type: 'FeatureCollection', features });
const EMPTY = fc([]);

/** Zooms where each part of a plan comes in. */
export const Z = { outline: 8.4, quarters: 9.8, quarterNames: 10.2, lines: 9, stations: 10.4, stationNames: 12.1, streets: 11 } as const;

const SOURCES = ['plan-area', 'plan-dist', 'plan-dist-pts', 'plan-cand', 'plan-cand-pts', 'plan-draft', 'plan-net', 'plan-st', 'plan-ends'];
/** Layers drawn with the land (under country borders' selection halo). */
const QUARTER_LAYERS = ['plan-dist-fill', 'plan-dist-line', 'plan-dist-sel', 'plan-dist-label'];
const TRANSIT_LAYERS = ['plan-net-glow', 'plan-net-case', 'plan-net', 'plan-net-bus', 'plan-st-sel', 'plan-st', 'plan-st-label', 'plan-end-label'];
const STREET_LAYERS = ['plan-water', 'plan-street-case', 'plan-street', 'plan-street-minor', 'plan-rail'];
const BASE_LAYERS = ['plan-area-fill', 'plan-area-line'];
const EDIT_LAYERS = ['plan-cand-fill', 'plan-cand-line', 'plan-cand-label', 'plan-draft-fill', 'plan-draft-line', 'plan-draft-pts'];

const byZoom = (z0: number, lo: ExpressionSpecification | number, z1: number, hi: ExpressionSpecification | number): ExpressionSpecification => ['interpolate', ['linear'], ['zoom'], z0, lo, z1, hi];

/** How wide a big street is drawn, by its class (plus `extra` for its casing). */
const streetWidth = (extra = 0): ExpressionSpecification =>
  byZoom(Z.streets, ['+', extra, ['match', ['get', 'class'], ['motorway', 'trunk'], 1.6, 'primary', 1.2, 0.7]], 16, ['+', extra, ['match', ['get', 'class'], ['motorway', 'trunk'], 9, 'primary', 7.5, 5.5]]);

/** What a tap or a hover finds of a plan. */
export interface PlanHit extends PlanSel {
  text: string;
}

export class CityLayer {
  private installed = false;
  private drawn: Record<string, unknown[]> = {};
  private draft: LngLat[] = [];
  private hoverCand: string | null = null;
  private streetsAdded = false;
  private dark = false;
  /** Label anchors cost a search of the shape: kept per shape. */
  private anchors = new WeakMap<object, LngLat | null>();

  constructor(private map: MLMap) {}

  /** Adds the sources and layers: shapes before `beforeShapes`, names before `beforeNames`. */
  install(beforeShapes: string, beforeNames: string) {
    const m = this.map;
    if (this.installed) return;
    this.installed = true;
    for (const id of SOURCES) m.addSource(id, { type: 'geojson', data: EMPTY, tolerance: 0.25 });
    const add = (layer: Parameters<MLMap['addLayer']>[0], names = false) => m.addLayer(layer, m.getLayer(names ? beforeNames : beforeShapes) ? (names ? beforeNames : beforeShapes) : undefined);

    // The city sits on the country like a sheet of paper: it reads as a town plan, whatever the country's colour.
    add({ id: 'plan-area-fill', type: 'fill', source: 'plan-area', minzoom: Z.outline, paint: { 'fill-color': '#f7f3ea', 'fill-opacity': byZoom(Z.outline, 0, 10.2, 0.72) } });
    // Streets and rivers inside the city (filled in once a plan is shown, see syncStreets).
    add({ id: 'plan-area-line', type: 'line', source: 'plan-area', minzoom: Z.outline, layout: { 'line-join': 'round' }, paint: { 'line-color': '#3a3346', 'line-opacity': byZoom(Z.outline, 0, 9.6, 0.75), 'line-width': byZoom(8.4, 1, 13, 2.6) } });

    add({ id: 'plan-dist-fill', type: 'fill', source: 'plan-dist', minzoom: Z.quarters, paint: { 'fill-color': ['get', 'color'], 'fill-opacity': byZoom(Z.quarters, 0, 11, 0.26) } });
    add({
      id: 'plan-dist-line',
      type: 'line',
      source: 'plan-dist',
      minzoom: Z.quarters,
      layout: { 'line-join': 'round' },
      paint: { 'line-color': '#4a4458', 'line-opacity': byZoom(Z.quarters, 0, 11, 0.55), 'line-width': byZoom(Z.quarters, ['case', ['get', 'town'], 0.8, 0.5], 14, ['case', ['get', 'town'], 2.6, 1.6]), 'line-dasharray': [3, 1.5] },
    });
    add({ id: 'plan-dist-sel', type: 'line', source: 'plan-dist', filter: ['==', ['get', 'key'], ''], layout: { 'line-join': 'round' }, paint: { 'line-color': '#ff2d55', 'line-width': 3.2 } });

    // Growing the city: the towns around, dashed, to be tapped in.
    add({ id: 'plan-cand-fill', type: 'fill', source: 'plan-cand', paint: { 'fill-color': '#22a88f', 'fill-opacity': ['case', ['boolean', ['feature-state', 'hover'], false], 0.42, 0.14] } });
    add({ id: 'plan-cand-line', type: 'line', source: 'plan-cand', paint: { 'line-color': '#0f7d69', 'line-width': 1.6, 'line-dasharray': [2.5, 2] } });

    // Zoom may only drive a top-level interpolation: what is added to a width goes inside each stop.
    const lineWidth = (extra = 0) => byZoom(9, ['+', ['*', ['get', 'width'], 0.4], extra], 14, ['+', ['*', ['get', 'width'], 1.1], extra]);
    const width = lineWidth();
    const offset = byZoom(9, ['*', ['get', 'offset'], ['get', 'width'], 0.5], 14, ['*', ['get', 'offset'], ['get', 'width'], 1.25]);
    add({ id: 'plan-net-glow', type: 'line', source: 'plan-net', filter: ['==', ['get', 'line'], ''], minzoom: Z.lines, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ff2d55', 'line-opacity': 0.35, 'line-width': lineWidth(8), 'line-offset': offset } });
    add({
      id: 'plan-net-case',
      type: 'line',
      source: 'plan-net',
      minzoom: Z.lines,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#ffffff', 'line-opacity': byZoom(Z.lines, 0, 9.8, 0.95), 'line-width': lineWidth(2), 'line-offset': offset },
    });
    add({ id: 'plan-net', type: 'line', source: 'plan-net', minzoom: Z.lines, filter: ['!', ['get', 'dashed']], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': width, 'line-offset': offset } });
    add({ id: 'plan-net-bus', type: 'line', source: 'plan-net', minzoom: 10.5, filter: ['get', 'dashed'], paint: { 'line-color': ['get', 'color'], 'line-width': width, 'line-offset': offset, 'line-dasharray': [2, 1.2] } });

    add({ id: 'plan-draft-fill', type: 'fill', source: 'plan-draft', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#22a88f', 'fill-opacity': 0.22 } });
    add({ id: 'plan-draft-line', type: 'line', source: 'plan-draft', filter: ['==', ['geometry-type'], 'LineString'], paint: { 'line-color': '#0f7d69', 'line-width': 2.5 } });
    add({ id: 'plan-draft-pts', type: 'circle', source: 'plan-draft', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': ['case', ['get', 'first'], 8, 5], 'circle-color': '#ffffff', 'circle-stroke-color': '#0f7d69', 'circle-stroke-width': 2.5 } });

    // Names: quarters, then stations, then the names of the lines at their ends (which win the place).
    add(
      {
        id: 'plan-dist-label',
        type: 'symbol',
        source: 'plan-dist-pts',
        minzoom: Z.quarterNames,
        layout: {
          'text-field': ['case', ['==', ['get', 'num'], ''], ['get', 'name'], ['format', ['get', 'num'], { 'font-scale': 1.5 }, '\n', {}, ['get', 'name'], {}]],
          'text-font': ['Open Sans Semibold Italic'],
          'text-size': byZoom(Z.quarterNames, 10, 14, 13.5),
          'text-max-width': 8,
          'text-line-height': 1.1,
          'text-padding': 3,
          'symbol-sort-key': ['-', ['get', 'area']],
        },
        paint: { 'text-color': '#3b3550', 'text-opacity': byZoom(Z.quarterNames, 0, 10.6, 0.9), 'text-halo-color': 'rgba(255,255,255,0.85)', 'text-halo-width': 1.4 },
      },
      true,
    );
    add(
      {
        id: 'plan-cand-label',
        type: 'symbol',
        source: 'plan-cand-pts',
        layout: {
          'text-field': ['format', ['get', 'name'], {}, '\n', {}, ['get', 'pop'], { 'font-scale': 0.85 }],
          'text-font': ['Open Sans Semibold'],
          'text-size': byZoom(9, 10.5, 13, 13),
          'text-max-width': 8,
          'text-line-height': 1.15,
          'text-padding': 2,
          'symbol-sort-key': ['-', ['get', 'area']],
        },
        paint: { 'text-color': '#0b5c4d', 'text-halo-color': 'rgba(255,255,255,0.9)', 'text-halo-width': 1.5 },
      },
      true,
    );
    const hub: ExpressionSpecification = ['get', 'hub'];
    add({ id: 'plan-st-sel', type: 'circle', source: 'plan-st', filter: ['==', ['get', 'key'], ''], paint: { 'circle-radius': byZoom(10, 10, 15, 15), 'circle-color': '#ff2d55', 'circle-opacity': 0.4 } }, true);
    add(
      {
        id: 'plan-st',
        type: 'circle',
        source: 'plan-st',
        minzoom: Z.stations,
        filter: ['any', ['get', 'rail'], ['>=', ['zoom'], 13]],
        paint: {
          'circle-radius': byZoom(Z.stations, ['case', hub, 3.2, 2.2], 15, ['case', hub, 7.5, 5]),
          'circle-color': '#ffffff',
          'circle-stroke-color': ['case', hub, '#161b26', ['get', 'color']],
          'circle-stroke-width': byZoom(Z.stations, 1.2, 15, 2.6),
          'circle-opacity': byZoom(Z.stations, 0, 10.9, 1),
          'circle-stroke-opacity': byZoom(Z.stations, 0, 10.9, 1),
        },
      },
      true,
    );
    add(
      {
        id: 'plan-st-label',
        type: 'symbol',
        source: 'plan-st',
        minzoom: 11.2,
        filter: ['any', ['get', 'rail'], ['>=', ['zoom'], 14]],
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['Open Sans Semibold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 11.2, ['case', ['any', hub, ['get', 'end']], 10, 0], Z.stationNames, ['case', ['any', hub, ['get', 'end']], 11.5, 10], 15, 13],
          'text-variable-anchor': ['left', 'right', 'top', 'bottom'],
          'text-radial-offset': 0.8,
          'text-max-width': 9,
          'text-optional': true,
        },
        paint: { 'text-color': '#1c2333', 'text-halo-color': 'rgba(255,255,255,0.92)', 'text-halo-width': 1.6 },
      },
      true,
    );
    add(
      {
        id: 'plan-end-label',
        type: 'symbol',
        source: 'plan-ends',
        minzoom: 9.8,
        filter: ['any', ['!', ['get', 'bus']], ['>=', ['zoom'], 13]],
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['Open Sans Bold'],
          'text-size': byZoom(9.8, 10, 15, 14),
          'text-variable-anchor': ['bottom', 'top', 'left', 'right'],
          'text-radial-offset': 0.9,
          'text-padding': 1,
        },
        paint: { 'text-color': ['get', 'color'], 'text-halo-color': 'rgba(255,255,255,0.95)', 'text-halo-width': 2.2 },
      },
      true,
    );
  }

  private src(id: string): GeoJSONSource | undefined {
    return this.map.getSource(id) as GeoJSONSource | undefined;
  }

  /** What each source was last drawn from: only what changed is sent to the map again. */
  private changed(key: string, deps: unknown[]): boolean {
    const was = this.drawn[key];
    if (was && was.length === deps.length && was.every((v, i) => v === deps[i])) return false;
    this.drawn[key] = deps;
    return true;
  }

  private anchor(geom: District['geom']): LngLat | null {
    let p = this.anchors.get(geom);
    if (p === undefined) this.anchors.set(geom, (p = labelPoint(geom)));
    return p;
  }

  /** The plans drawn: those of existing cities, not hidden. */
  private shown(): [number, CityPlan][] {
    const doc = useWorld.getState().doc;
    if (!doc) return [];
    const edit = useWorld.getState().planEdit;
    return Object.entries(doc.cityPlans ?? {})
      .filter(([k, p]) => doc.cities[Number(k)] && (!p.hidden || edit?.city === Number(k)))
      .map(([k, p]) => [Number(k), p]);
  }

  /** Redraws what changed in the plans, the selection or the work under way. */
  sync() {
    if (!this.installed) return;
    const s = useWorld.getState();
    const plans = s.doc?.cityPlans;
    const shown = this.shown();
    const density = s.layers.planDensity;

    if (this.changed('dist', [plans, density])) {
      const area: Feature[] = [];
      const dist: Feature[] = [];
      const pts: Feature[] = [];
      for (const [city, plan] of shown) {
        const outline = planOutline(plan);
        if (outline) area.push({ type: 'Feature', geometry: outline, properties: { city } });
        const dens = density ? densityColors(plan) : null;
        for (const d of Object.values(plan.districts)) {
          const key = `${city}:${d.id}`;
          dist.push({ type: 'Feature', geometry: d.geom, properties: { city, id: d.id, key, color: dens ? dens.colors[d.id] ?? '#c9ced8' : d.color, town: (d.level ?? 9) <= 8 } });
          const p = this.anchor(d.geom);
          if (p) pts.push({ type: 'Feature', geometry: { type: 'Point', coordinates: p }, properties: { city, id: d.id, name: d.name, num: d.num != null && !d.name.startsWith(String(d.num)) ? String(d.num) : '', area: d.area } });
        }
      }
      this.src('plan-area')?.setData(fc(area));
      this.src('plan-dist')?.setData(fc(dist));
      this.src('plan-dist-pts')?.setData(fc(pts));
      this.map.setPaintProperty('plan-dist-fill', 'fill-opacity', byZoom(Z.quarters, 0, 11, density ? 0.6 : 0.26));
      this.syncStreets(area);
    }

    if (this.changed('net', [plans])) {
      const lines: Feature[] = [];
      const st: Feature[] = [];
      const ends: Feature[] = [];
      for (const [city, plan] of shown) {
        const net = transitFeatures(plan, city);
        lines.push(...net.lines.features);
        for (const f of net.stations.features) st.push({ ...f, properties: { ...f.properties, key: `${city}:${f.properties!.id}` } });
        ends.push(...net.ends.features);
      }
      this.src('plan-net')?.setData(fc(lines));
      this.src('plan-st')?.setData(fc(st));
      this.src('plan-ends')?.setData(fc(ends));
    }

    const edit = s.planEdit;
    const ui = usePlanUi.getState();
    const grow = edit?.mode === 'grow' ? edit.city : null;
    if (this.changed('cand', [grow, grow != null && ui.areas[grow], ui.level, grow != null && plans?.[grow]?.districts])) {
      const cands = grow != null ? offeredAreas(grow) : [];
      this.hoverCand = null;
      this.src('plan-cand')?.setData(fc(cands.map((a) => ({ type: 'Feature', id: hashId(a.id), geometry: a.geom, properties: { id: a.id, name: a.name, area: a.area } }))));
      // Each town's name and what it would bring, so a tap is an informed one.
      const pts: Feature[] = [];
      for (const a of cands) {
        const at = this.anchor(a.geom);
        if (at) pts.push({ type: 'Feature', geometry: { type: 'Point', coordinates: at }, properties: { name: shortName(a.name), pop: a.pop ? '+' + fmtCompact(a.pop) : '', area: a.area } });
      }
      this.src('plan-cand-pts')?.setData(fc(pts));
    }

    const sel = s.planSel;
    const activeLine = edit?.mode === 'line' ? edit.line : sel?.kind === 'line' ? sel.id : null;
    const lineCity = edit?.mode === 'line' ? edit.city : sel?.city;
    if (this.changed('sel', [sel, activeLine, lineCity, edit?.mode])) {
      const m = this.map;
      m.setFilter('plan-dist-sel', ['==', ['get', 'key'], sel?.kind === 'district' ? `${sel.city}:${sel.id}` : '']);
      m.setFilter('plan-st-sel', ['==', ['get', 'key'], sel?.kind === 'station' ? `${sel.city}:${sel.id}` : '']);
      const on: FilterSpecification = ['all', ['==', ['get', 'line'], activeLine ?? ''], ['==', ['get', 'city'], lineCity ?? -1]];
      m.setFilter('plan-net-glow', on);
      // Working on a line: the others step back. Growing the city or drawing a quarter: all of them
      // do (stations and names too), so the towns and the shape stand out.
      const shapes = edit?.mode === 'grow' || edit?.mode === 'draw';
      const fade: ExpressionSpecification | number = edit?.mode === 'line' ? ['case', on as ExpressionSpecification, 1, 0.3] : shapes ? 0.18 : 1;
      for (const id of ['plan-net', 'plan-net-bus']) m.setPaintProperty(id, 'line-opacity', fade);
      m.setPaintProperty('plan-net-case', 'line-opacity', shapes ? 0.15 : byZoom(Z.lines, 0, 9.8, 0.95));
      const dots = shapes ? 0.15 : byZoom(Z.stations, 0, 10.9, 1);
      m.setPaintProperty('plan-st', 'circle-opacity', dots);
      m.setPaintProperty('plan-st', 'circle-stroke-opacity', dots);
      for (const id of ['plan-st-label', 'plan-end-label']) m.setPaintProperty(id, 'text-opacity', shapes ? 0 : 1);
    }
    if (this.changed('draft', [edit?.mode === 'draw'])) this.setDraft([]);
  }

  /** Shows the parts of the plans the layers ask for. */
  applyLook(layers: Layers, mapStyle: string) {
    if (!this.installed) return;
    const m = this.map;
    const editing = !!useWorld.getState().planEdit;
    const on = layers.cityPlans || editing;
    const vis = (ids: string[], v: boolean) => ids.forEach((id) => m.getLayer(id) && m.setLayoutProperty(id, 'visibility', v ? 'visible' : 'none'));
    vis(BASE_LAYERS, on);
    vis(QUARTER_LAYERS, on && layers.planQuarters);
    vis(TRANSIT_LAYERS, on && layers.planTransit);
    vis(EDIT_LAYERS, editing);
    this.streetsWanted = on && layers.planStreets;
    vis(STREET_LAYERS, this.streetsWanted);
    if (this.streetsWanted && !this.streetsAdded && this.lastArea.length) this.syncStreets(this.lastArea);
    const dark = mapStyle === 'night';
    if (dark !== this.dark) {
      this.dark = dark;
      m.setPaintProperty('plan-area-fill', 'fill-color', dark ? '#1a2131' : mapStyle === 'antique' ? '#f1e4c6' : '#f7f3ea');
      m.setPaintProperty('plan-area-line', 'line-color', dark ? '#c9d3ea' : '#3a3346');
      m.setPaintProperty('plan-dist-line', 'line-color', dark ? '#aeb8d0' : '#4a4458');
      m.setPaintProperty('plan-dist-label', 'text-color', dark ? '#e6ebf7' : '#3b3550');
      m.setPaintProperty('plan-dist-label', 'text-halo-color', dark ? 'rgba(10,14,24,0.85)' : 'rgba(255,255,255,0.85)');
      m.setPaintProperty('plan-st-label', 'text-color', dark ? '#eef2fb' : '#1c2333');
      m.setPaintProperty('plan-st-label', 'text-halo-color', dark ? 'rgba(10,14,24,0.9)' : 'rgba(255,255,255,0.92)');
      m.setPaintProperty('plan-net-case', 'line-color', dark ? '#0b1120' : '#ffffff');
      if (this.streetsAdded) this.styleStreets();
    } else if (this.streetsAdded && mapStyle !== this.streetStyle) this.styleStreets();
    this.streetStyle = mapStyle;
  }

  // ── Streets ────────────────────────────────────────────────────────────────

  private streetsWanted = false;
  private streetStyle = '';
  private lastArea: Feature[] = [];

  /**
   * The real streets, railways and rivers inside the plans, from OpenFreeMap's vector tiles (when
   * online). Only lines can be kept to a shape (`within`), so streets are, and nothing else.
   */
  private syncStreets(area: Feature[]) {
    this.lastArea = area;
    const m = this.map;
    if (!this.streetsWanted) return;
    // Coarser than the quarters: the test runs for every street of every tile.
    const polys: Polygon['coordinates'][] = [];
    for (const f of area) {
      const g = f.geometry as Polygon | MultiPolygon;
      for (const p of g.type === 'Polygon' ? [g.coordinates] : g.coordinates) {
        const outer = simplify(p[0], 0.0006);
        if (outer.length >= 4) polys.push([outer]);
      }
    }
    if (!polys.length) {
      // No city left to show streets in.
      if (this.streetsAdded) for (const id of STREET_LAYERS) if (m.getLayer(id)) m.setFilter(id, ['==', 1, 0]);
      return;
    }
    if (!this.streetsAdded) {
      this.streetsAdded = true;
      m.addSource('plan-streets', { type: 'vector', url: 'https://tiles.openfreemap.org/planet', attribution: 'Streets: <a href="https://openfreemap.org">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/">OpenMapTiles</a> © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' });
      const before = m.getLayer('plan-dist-fill') ? 'plan-dist-fill' : undefined;
      const add = (l: Parameters<MLMap['addLayer']>[0]) => m.addLayer(l, before);
      add({ id: 'plan-water', type: 'line', source: 'plan-streets', 'source-layer': 'waterway', minzoom: Z.streets, filter: ['==', ['get', 'class'], 'river'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#9cc3e4', 'line-width': byZoom(Z.streets, 2, 15, 9) } });
      add({ id: 'plan-street-minor', type: 'line', source: 'plan-streets', 'source-layer': 'transportation', minzoom: 12.5, filter: ['match', ['get', 'class'], ['minor', 'service'], true, false], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': byZoom(12.5, 0.5, 16, 4), 'line-opacity': byZoom(12.5, 0, 13.2, 0.9) } });
      add({ id: 'plan-street-case', type: 'line', source: 'plan-streets', 'source-layer': 'transportation', minzoom: Z.streets, filter: ['match', ['get', 'class'], ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'], true, false], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#cfc6b6', 'line-width': streetWidth(1.4) } });
      add({ id: 'plan-street', type: 'line', source: 'plan-streets', 'source-layer': 'transportation', minzoom: Z.streets, filter: ['match', ['get', 'class'], ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'], true, false], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['match', ['get', 'class'], ['motorway', 'trunk'], '#fde6b0', '#ffffff'], 'line-width': streetWidth() } });
      add({ id: 'plan-rail', type: 'line', source: 'plan-streets', 'source-layer': 'transportation', minzoom: 12, filter: ['==', ['get', 'class'], 'rail'], paint: { 'line-color': '#a8a29a', 'line-width': byZoom(12, 0.6, 16, 1.8), 'line-dasharray': [3, 2] } });
      this.styleStreets();
    }
    const within: ExpressionSpecification = ['within', { type: 'MultiPolygon', coordinates: polys }] as unknown as ExpressionSpecification;
    const base: Record<string, FilterSpecification> = {
      'plan-water': ['==', ['get', 'class'], 'river'],
      'plan-street-minor': ['match', ['get', 'class'], ['minor', 'service'], true, false],
      'plan-street-case': ['match', ['get', 'class'], ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'], true, false],
      'plan-street': ['match', ['get', 'class'], ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'], true, false],
      'plan-rail': ['==', ['get', 'class'], 'rail'],
    };
    for (const [id, f] of Object.entries(base)) if (m.getLayer(id)) m.setFilter(id, ['all', f as ExpressionSpecification, within]);
  }

  private styleStreets() {
    const m = this.map;
    const dark = this.dark;
    const set = (id: string, prop: string, v: unknown) => m.getLayer(id) && m.setPaintProperty(id, prop as never, v as never);
    set('plan-street', 'line-color', dark ? ['match', ['get', 'class'], ['motorway', 'trunk'], '#6b5d3a', '#3a4458'] : ['match', ['get', 'class'], ['motorway', 'trunk'], '#fde6b0', '#ffffff']);
    set('plan-street-minor', 'line-color', dark ? '#2c3446' : '#ffffff');
    set('plan-street-case', 'line-color', dark ? '#0d1220' : '#d3cabb');
    set('plan-water', 'line-color', dark ? '#28466a' : '#9cc3e4');
    set('plan-rail', 'line-color', dark ? '#5a6478' : '#a8a29a');
  }

  // ── Hits ───────────────────────────────────────────────────────────────────

  private hit(p: { x: number; y: number }, layers: string[], reach = 0) {
    const have = layers.filter((l) => this.map.getLayer(l) && this.map.getLayoutProperty(l, 'visibility') !== 'none');
    if (!have.length) return [];
    const box: PointLike | [PointLike, PointLike] = reach ? [[p.x - reach, p.y - reach], [p.x + reach, p.y + reach]] : [p.x, p.y];
    return this.map.queryRenderedFeatures(box, { layers: have });
  }

  /** The feature drawn nearest a point, within `reach` pixels, with how far it is. */
  private nearest(p: { x: number; y: number }, layers: string[], reach: number) {
    let best: { f: MapGeoJSONFeature; d: number } | null = null;
    for (const f of this.hit(p, layers, reach)) {
      const d = this.screenDistance(p, f.geometry);
      // Lines may be drawn shifted beside the others on a shared stretch: what the map found under
      // the point counts, the distance only ranks it.
      if ((d <= reach || f.geometry.type !== 'Point') && (!best || d < best.d)) best = { f, d };
    }
    return best;
  }

  private screenDistance(p: { x: number; y: number }, g: Geometry): number {
    if (g.type === 'Point') {
      const q = this.map.project(g.coordinates as LngLat);
      return Math.hypot(q.x - p.x, q.y - p.y);
    }
    if (g.type !== 'LineString') return 0;
    let best = Infinity;
    const pts = g.coordinates.map((c) => this.map.project(c as LngLat));
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const t = dx || dy ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy))) : 0;
      best = Math.min(best, Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y));
    }
    return best;
  }

  /** How far from a station or a line a tap still takes it: more for fingers, more for stations seen big. */
  private reach(kind: 'station' | 'line'): number {
    const finger = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches ? 6 : 0;
    return finger + (kind === 'line' ? 5 : this.map.getZoom() >= 12.5 ? 9 : 5);
  }

  /** The station under a point (of one city, or any). */
  private stationAt(p: { x: number; y: number }, city?: number) {
    const st = this.nearest(p, ['plan-st'], this.reach('station'));
    return st && (city == null || Number(st.f.properties.city) === city) ? st : null;
  }

  /** The station, line or quarter of a plan under a point (the smaller things first, the nearest of them). */
  pick(p: { x: number; y: number }, at: LngLat): PlanHit | null {
    if (!this.installed) return null;
    const doc = useWorld.getState().doc;
    if (!doc?.cityPlans) return null;
    const zoom = this.map.getZoom();
    const near = zoom >= Z.stations ? this.stationAt(p) : null;
    const line = zoom >= Z.lines ? this.nearest(p, ['plan-net', 'plan-net-bus'], this.reach('line')) : null;
    // A station sits on its lines: it wins when the tap is on it, not merely near it.
    const st = near && (!line || near.d <= Math.max(4, line.d)) ? near.f : undefined;
    if (st) {
      const city = Number(st.properties.city);
      const plan = planOf(city);
      const s = plan.stations[String(st.properties.id)];
      if (s) return { city, kind: 'station', id: s.id, at: [s.lng, s.lat], text: `${s.name} · ${linesAt(plan, s.id).map((l) => l.name).join(', ')}` };
    }
    const ln = line?.f;
    if (ln) {
      const city = Number(ln.properties.city);
      const l = planOf(city).lines[String(ln.properties.line)];
      if (l) return { city, kind: 'line', id: l.id, at, text: `${MODES[l.mode].label} ${l.name}` };
    }
    if (zoom < Z.quarters + 0.3) return null;
    const q = this.hit(p, ['plan-dist-fill'])[0];
    if (q) {
      const city = Number(q.properties.city);
      const d = planOf(city).districts[String(q.properties.id)];
      if (d) return { city, kind: 'district', id: d.id, at, text: districtTitle(d) };
    }
    return null;
  }

  // ── Working on a plan ──────────────────────────────────────────────────────

  get draftPoints(): number {
    return this.draft.length;
  }

  private drawDraft(cursor?: LngLat) {
    const pts = this.draft;
    const features: Feature[] = pts.map((pt, i) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: pt }, properties: { first: i === 0 && pts.length > 2 } }));
    const path = cursor ? [...pts, cursor] : pts;
    if (path.length > 1) features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: path.length > 2 ? [...path, path[0]] : path }, properties: {} });
    if (path.length > 2) features.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [[...path, path[0]]] }, properties: {} });
    this.src('plan-draft')?.setData(fc(features));
  }

  private setDraft(pts: LngLat[]) {
    this.draft = pts;
    if (usePlanUi.getState().draft !== pts.length) usePlanUi.setState({ draft: pts.length });
    this.drawDraft();
  }

  undoDraftPoint() {
    if (this.draft.length) this.setDraft(this.draft.slice(0, -1));
  }

  /** Turns the points drawn into a quarter (cut out of those it covers). */
  finishDraft() {
    const edit = useWorld.getState().planEdit;
    const geom = ringGeom(this.draft);
    if (!edit || !geom) return;
    this.setDraft([]);
    const id = addDistrict(edit.city, geom);
    if (id) toast(`${planOf(edit.city).districts[id]?.name ?? 'Quarter'} drawn`, 'ok');
  }

  /** A tap while a plan is being worked on. */
  click(e: MapMouseEvent) {
    const edit = useWorld.getState().planEdit;
    if (!edit) return;
    const at: LngLat = [+e.lngLat.lng.toFixed(6), +e.lngLat.lat.toFixed(6)];
    if (edit.mode === 'draw') {
      // A tap back on the first point closes the shape.
      if (this.draft.length > 2) {
        const p = this.map.project(this.draft[0]);
        if (Math.hypot(p.x - e.point.x, p.y - e.point.y) < 16) return this.finishDraft();
      }
      return this.setDraft([...this.draft, at]);
    }
    if (edit.mode === 'grow') return this.growClick(edit.city, e, at);
    if (edit.mode === 'line' && edit.line) return this.lineClick(edit.city, edit.line, e, at);
  }

  dblclick(e: MapMouseEvent): boolean {
    const edit = useWorld.getState().planEdit;
    if (edit?.mode !== 'draw') return false;
    e.preventDefault();
    // The double tap's two taps already added the last point twice.
    this.draft = this.draft.slice(0, -1);
    this.finishDraft();
    return true;
  }

  private growClick(city: number, e: MapMouseEvent, at: LngLat) {
    const ui = usePlanUi.getState();
    if (ui.busy[city]) return;
    // Where sizes nest, the smallest area under the tap.
    const f = this.hit(e.point, ['plan-cand-fill']).sort((a, b) => Number(a.properties.area) - Number(b.properties.area))[0];
    const offered = offeredAreas(city);
    const area: Candidate | undefined = f ? offered.find((a) => a.id === f.properties.id) : offered.filter((a) => pointInGeom(at, a.geom)).sort((a, b) => a.area - b.area)[0];
    if (area) return void tapArea(city, area);
    const plan = planOf(city);
    const mine = districtAt(plan, at);
    // A real area tapped again leaves the city (a slip of the finger is one undo away).
    if (mine?.src) return void tapArea(city, { id: mine.src, name: mine.name, level: mine.level ?? 9, geom: mine.geom, area: mine.area });
    // Beyond what is known: the town at that spot joins the city.
    if (!mine) void tapBeyond(city, at);
  }

  private lineClick(city: number, lineId: string, e: MapMouseEvent, at: LngLat) {
    const plan = planOf(city);
    const line = plan.lines[lineId];
    if (!line) return;
    const st = this.stationAt(e.point, city)?.f;
    if (st) {
      const sid = String(st.properties.id);
      // A station of another line joins this one: an interchange.
      if (!line.stops.includes(sid)) addStop(city, lineId, sid);
      return;
    }
    // On the line itself: a stop between two others. Elsewhere: the line grows by one stop at its nearer end.
    const on = this.hit(e.point, ['plan-net', 'plan-net-bus'], this.reach('line')).find((f) => Number(f.properties.city) === city && f.properties.line === lineId);
    addStop(city, lineId, at, { index: on ? Number(on.properties.after) + 1 : undefined, name: this.nameAt(e.point, at, city) });
  }

  /** A name for a station placed here: the nearest street, else the quarter it is in. */
  private nameAt(point: { x: number; y: number }, at: LngLat, city: number): string | undefined {
    const plan = planOf(city);
    const taken = new Set(Object.values(plan.stations).map((s) => s.name));
    if (this.streetsAdded) {
      const near = this.map.queryRenderedFeatures([[point.x - 40, point.y - 40], [point.x + 40, point.y + 40]], { layers: ['plan-street', 'plan-street-minor'].filter((l) => this.map.getLayer(l)) });
      let best: string | undefined;
      let bestD = Infinity;
      for (const f of near) {
        const name = (f.properties?.['name:latin'] ?? f.properties?.name) as string | undefined;
        if (!name || taken.has(name) || f.geometry.type !== 'LineString') continue;
        for (const c of f.geometry.coordinates) {
          const q = this.map.project(c as LngLat);
          const d = Math.hypot(q.x - point.x, q.y - point.y);
          if (d < bestD) [best, bestD] = [name, d];
        }
      }
      if (best) return best;
    }
    const d = districtAt(plan, at);
    return d && !taken.has(d.name) ? d.name : undefined;
  }

  /** Pointer moves while working on a plan: the shape follows, the area under it lights up. Returns the cursor. */
  move(e: MapMouseEvent): string {
    const edit = useWorld.getState().planEdit;
    if (!edit) return '';
    if (edit.mode === 'draw') {
      if (this.draft.length) this.drawDraft([e.lngLat.lng, e.lngLat.lat]);
      return 'crosshair';
    }
    if (edit.mode === 'grow') {
      const f = this.hit(e.point, ['plan-cand-fill']).sort((a, b) => Number(a.properties.area) - Number(b.properties.area))[0];
      const id = f?.id != null ? Number(f.id) : null;
      if (id !== (this.hoverCand == null ? null : Number(this.hoverCand))) {
        if (this.hoverCand != null) this.map.setFeatureState({ source: 'plan-cand', id: Number(this.hoverCand) }, { hover: false });
        if (id != null) this.map.setFeatureState({ source: 'plan-cand', id }, { hover: true });
        this.hoverCand = id == null ? null : String(id);
      }
      return id != null ? 'copy' : this.hit(e.point, ['plan-dist-fill']).length ? 'pointer' : 'cell';
    }
    return this.stationAt(e.point, edit.city) ? 'grab' : 'crosshair';
  }

  /** A station being dragged to a new spot (one undo step however long the drag). */
  private moving: { city: number; sid: string; group: string; moved: boolean } | null = null;

  /** A press while a line is edited: on a station, it is picked up to be moved. True when taken. */
  down(e: MapMouseEvent): boolean {
    const edit = useWorld.getState().planEdit;
    if (edit?.mode !== 'line') return false;
    const st = this.stationAt(e.point, edit.city)?.f;
    if (!st) return false;
    const sid = String(st.properties.id);
    this.moving = { city: edit.city, sid, group: `move:${edit.city}:${sid}:${Date.now()}`, moved: false };
    this.map.dragPan.disable();
    return true;
  }

  /** The station follows the pointer. True while one is moved. */
  drag(e: MapMouseEvent): boolean {
    const m = this.moving;
    if (!m) return false;
    m.moved = true;
    this.map.getCanvas().style.cursor = 'grabbing';
    updateStation(m.city, m.sid, { lng: +e.lngLat.lng.toFixed(6), lat: +e.lngLat.lat.toFixed(6) }, 'Move station', m.group);
    return true;
  }

  /** Lets go of the station. True when one was held (and moved: the tap that follows is not a new stop). */
  up(): boolean {
    const m = this.moving;
    if (!m) return false;
    this.moving = null;
    this.map.dragPan.enable();
    return m.moved;
  }
}

/** A numeric feature id from a string one (feature state wants numbers or numeric strings). */
function hashId(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

