// Worlds saved by older versions, brought up to date when they are opened.
import type { WorldDoc } from '../types';

/**
 * Before 2.33 a city could be opened in a view of its own, with districts and lines kept under
 * `plans`. That view is gone: city plans now live on the world map (`cityPlans`), and the old ones
 * are dropped. Everything else in the world is left exactly as it was.
 */
export function migrateDoc<D extends WorldDoc>(doc: D): D {
  if (!doc || !('plans' in doc)) return doc;
  const { plans: _old, ...rest } = doc as D & { plans?: unknown };
  return rest as D;
}
