// The world map's camera, for code that must move it without pulling in the map itself (and
// MapLibre with it): the map controller registers itself here.
export interface Camera {
  zoom(): number;
  /** Whether a point is in the part of the map left visible by the panels. */
  inView(p: [number, number]): boolean;
  /** Frames a box [west, south, east, north], zoomed between `minZoom` and `maxZoom`. */
  fitBox(box: [number, number, number, number], opts?: { minZoom?: number; maxZoom?: number; animate?: boolean }): void;
}

let current: Camera | null = null;
export const setCamera = (c: Camera | null) => (current = c);
export const camera = (): Camera | null => current;
