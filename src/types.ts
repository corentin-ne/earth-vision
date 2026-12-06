import type { MultiPolygon, Polygon } from 'geojson';

export type RegionGeom = Polygon | MultiPolygon;
export type LngLat = [number, number];

/** The atomic piece of land. Countries are just the set of regions they own. */
export interface Region {
  id: number;
  name: string;
  /** Owning country id, '' when unclaimed. */
  cid: string;
  /** km² */
  area: number;
  /** Label anchor. */
  cx: number;
  cy: number;
  /** Values of the "scaling" stats (e.g. population) that travel with the region. */
  vals?: Record<string, number>;
  /** Lore; `[[Name]]` links to a country, region or city. */
  notes?: string;
  /** Country occupying the region while `cid` keeps the legal claim (drawn as stripes). */
  occ?: string;
  /** Key into the owner's `states` (a subdivision of the country). */
  state?: string;
  /**
   * The real-world areas it was made from ("Haut-Rhin", "Palatinate (west)"), kept when it is
   * renamed, split or merged; absent means its name. Empty for land raised from the sea.
   */
  real?: string[];
}

/** A first-level subdivision of a country (a state, province, duchy…), grouping regions. */
export interface CountryState {
  name: string;
  color?: string;
}

export interface Country {
  cid: string;
  name: string;
  color: string;
  /** Key into the world's flag images; when absent the bundled ISO flag (if any) is used. */
  flag?: string;
  /** City id of the capital. */
  capital?: number;
  /** Values of the non-scaling stats (e.g. GDP). Scaling stats are summed from regions. */
  stats: Record<string, number>;
  /** Free text fields (leader, language, currency…). */
  fields: Record<string, string>;
  notes?: string;
  /** Label anchor, recomputed whenever the territory changes (unless placed by hand). */
  label?: LngLat;
  /** The label was dragged into place: keep it there when the territory changes. */
  labelFixed?: boolean;
  /**
   * How its land is coloured: 'auto' shades `color` by height (the default), 'gradient' uses
   * `gradient`, 'flag' takes the main colours of its flag.
   */
  colorMode?: 'auto' | 'gradient' | 'flag';
  /** Lowest ground, hills, peaks. */
  gradient?: [string, string, string];
  /** Country this one is a vassal / puppet of. */
  overlord?: string;
  /** Coat of arms (see world/arms.ts). */
  arms?: import('./world/arms').ArmsSpec;
  /** Subdivisions, by key (regions point at them with `state`). */
  states?: Record<string, CountryState>;
}

export interface City {
  id: number;
  name: string;
  lng: number;
  lat: number;
  capital: boolean;
  hidden?: boolean;
  pop?: number;
  notes?: string;
}

/** A part of a city plan: a quarter, an arrondissement, or a whole town taken into the city. */
export interface District {
  id: string;
  name: string;
  /** Its number in the city ("7" for the 7th arrondissement), when it has one. */
  num?: number;
  color: string;
  pop?: number;
  geom: RegionGeom;
  /** km² */
  area: number;
  notes?: string;
  /** The real area it was made from (an OpenStreetMap id, see io/osm). */
  src?: string;
  /** OpenStreetMap admin level of that area: 8 for a town, 9–10 for its parts. */
  level?: number;
  /** The people it brought to the city when it joined it (a town taken in while growing the city): they leave with it. */
  joined?: number;
}

export type TransitMode = 'metro' | 'tram' | 'train' | 'bus';

export interface Station {
  id: string;
  name: string;
  lng: number;
  lat: number;
}

/** A line of the city's network: the stations it calls at, in order. */
export interface TransitLine {
  id: string;
  name: string;
  color: string;
  mode: TransitMode;
  stops: string[];
  /** A circle line: after its last stop it runs on to the first. */
  loop?: boolean;
  /** Kept in the plan but not drawn on the map. */
  hidden?: boolean;
  /** The real line it was brought in from (an OpenStreetMap id). */
  src?: string;
}

/**
 * A city drawn up close, right on the world map when zoomed in: the towns and quarters it is made
 * of, and its transit network. Only the cities given a plan have one.
 */
export interface CityPlan {
  districts: Record<string, District>;
  stations: Record<string, Station>;
  lines: Record<string, TransitLine>;
  /** What its quarters are called: "Arrondissement", "Quartier", "Borough"… */
  unit?: string;
  /** Kept, but not drawn on the map. */
  hidden?: boolean;
}

export interface WaterLabel {
  id: number;
  name: string;
  lng: number;
  lat: number;
}

export interface Alliance {
  id: string;
  name: string;
  color: string;
  members: string[];
}

export type LineKind = 'road' | 'rail' | 'route' | 'sea' | 'front' | 'border';
export type LabelKind = 'sea' | 'land' | 'mountains' | 'note';

/** Something drawn on the map by hand: a line (road, railway, trade route…), a name, or a pin. */
export type Mark =
  | { id: string; type: 'line'; kind: LineKind; name: string; color: string; coords: LngLat[] }
  | { id: string; type: 'label'; kind: LabelKind; text: string; lng: number; lat: number; size: number; angle: number; color?: string }
  | { id: string; type: 'pin'; name: string; icon: string; lng: number; lat: number; notes?: string; color?: string };

/** What a chapter of the timeline remembers of a country: who it was, not its figures. */
export type EraCountry = Pick<Country, 'cid' | 'name' | 'color' | 'flag' | 'capital' | 'label' | 'labelFixed' | 'colorMode' | 'gradient' | 'overlord'>;

/** A chapter of the world's history: who owned what at one moment. */
export interface Era {
  id: string;
  name: string;
  /** Free text: "1815", "Third Age, year 12"… */
  date: string;
  notes?: string;
  /** Chapters are shown by rising `order`. */
  order: number;
  /** Country id → the regions it owned (unclaimed land is left out). */
  own: Record<string, number[]>;
  /** Region id → the country occupying it. */
  occ?: Record<number, string>;
  countries: Record<string, EraCountry>;
}

export interface StatDef {
  key: string;
  /** Scaling stats live on regions and follow them when they change hands. */
  scale: boolean;
}

export interface WorldSettings {
  stats: StatDef[];
  fields: string[];
  palette: string[];
}

export interface WorldMeta {
  id: string;
  title: string;
  created: number;
  modified: number;
  source: 'amap' | 'earth' | 'blank' | 'cmaps';
  countries?: number;
  regions?: number;
}

export interface ViewState {
  center: LngLat;
  zoom: number;
  bearing?: number;
  pitch?: number;
}

/** Everything about a world except geometry and flag images (stored separately). */
export interface WorldDoc {
  meta: WorldMeta;
  settings: WorldSettings;
  countries: Record<string, Country>;
  regions: Record<number, Region>;
  cities: Record<number, City>;
  water: WaterLabel[];
  alliances: Alliance[];
  /** Hand-drawn lines, names and pins. */
  marks?: Record<string, Mark>;
  /** Ids of the extra data layers (reefs, volcanoes…) shown on this world. */
  overlays?: string[];
  /** Chapters of the world's history, to look back at, replay or return to. */
  timeline?: Era[];
  /** City id → its plan (quarters and transit), for the cities given one. */
  cityPlans?: Record<number, CityPlan>;
  view?: ViewState;
}

export interface WorldBundle {
  doc: WorldDoc;
  geoms: Record<number, RegionGeom>;
  flags: Record<string, Blob>;
  /** Untouched files from an imported A+ .map, written back on export. */
  passthrough?: Record<string, Uint8Array>;
}

/** A set of changes; `null` deletes the entry. */
export interface Patch {
  regions?: Record<number, Region | null>;
  countries?: Record<string, Country | null>;
  cities?: Record<number, City | null>;
  geoms?: Record<number, RegionGeom | null>;
  alliances?: Record<string, Alliance | null>;
  marks?: Record<string, Mark | null>;
  timeline?: Record<string, Era | null>;
  cityPlans?: Record<number, CityPlan | null>;
}
