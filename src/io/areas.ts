// The real areas around a city with a plan (its quarters and the towns right next to it), collected
// from OpenStreetMap when the plan is made or grown, and kept for the session only: a plan holds
// the shapes it uses, nothing else is stored on the device.
import type { City } from '../types';
import { fetchNeighbours, fetchTown, fetchTownAt, type Candidate } from './osm';

const memory = new Map<string, Candidate[]>();
const pending = new Map<string, Promise<Candidate[]>>();

/** Cities a few hundred metres apart share what was collected. */
const keyOf = (c: Pick<City, 'lng' | 'lat'>) => `${c.lng.toFixed(2)},${c.lat.toFixed(2)}`;

/** What is already known around a city, without asking anything. */
export const knownAround = (c: Pick<City, 'lng' | 'lat'>): Candidate[] | null => memory.get(keyOf(c)) ?? null;

/** The areas around a city: from memory, else from OpenStreetMap. */
export function areasAround(c: Pick<City, 'lng' | 'lat'>): Promise<Candidate[]> {
  const key = keyOf(c);
  const known = memory.get(key);
  if (known) return Promise.resolve(known);
  let p = pending.get(key);
  if (!p) {
    p = fetchTown([c.lng, c.lat])
      .then((areas) => {
        // An empty answer is not kept: the servers may know the place better in a minute.
        if (areas.length) memory.set(key, areas);
        return areas;
      })
      .finally(() => pending.delete(key));
    pending.set(key, p);
  }
  return p;
}

/** Adds newly found areas to what is known around the city. */
function merge(c: Pick<City, 'lng' | 'lat'>, more: Candidate[]): Candidate[] {
  const key = keyOf(c);
  const known = memory.get(key) ?? [];
  const have = new Set(known.map((a) => a.id));
  const fresh = more.filter((a) => !have.has(a.id));
  if (!fresh.length) return known;
  const all = [...known, ...fresh];
  memory.set(key, all);
  return all;
}

/** Areas whose neighbours were already asked for. */
const grown = new Set<string>();

/**
 * A town taken into the city brings the towns that touch it within reach: the city grows ring
 * after ring. Null when there is nothing new to ask (a quarter, or a town already grown from).
 */
export async function growFrom(c: Pick<City, 'lng' | 'lat'>, area: Pick<Candidate, 'id' | 'level'>): Promise<Candidate[] | null> {
  const tag = `${keyOf(c)}:${area.id}`;
  if (area.level > 8 || grown.has(tag)) return null;
  grown.add(tag);
  try {
    return merge(c, await fetchNeighbours(area));
  } catch (err) {
    grown.delete(tag);
    throw err;
  }
}

/** The town at a spot nothing is known about yet, with its neighbours. */
export async function growAt(c: Pick<City, 'lng' | 'lat'>, at: [number, number]): Promise<{ town: Candidate | null; areas: Candidate[] }> {
  const found = await fetchTownAt(at);
  const areas = merge(c, found.areas);
  if (found.town) grown.add(`${keyOf(c)}:${found.town}`);
  return { town: areas.find((a) => a.id === found.town) ?? null, areas };
}
