import { importAmap } from './amap';
import { saveBundle, mainWorld } from './db';

/** Which built-in world was already added, so it is added once per build of the app, not at every start. */
const SEEN = 'cmaps:bundled-world';

/** A built-in world is waiting to be added: the app then starts on the home screen, which adds it, not in the last world. */
export function bundledPending(): boolean {
  try {
    return !!__BUNDLED_WORLD__ && localStorage.getItem(SEEN) !== __BUNDLED_WORLD__;
  } catch {
    return false;
  }
}

/**
 * A world built into this copy of the app (`BUNDLE_MAP=path/to/world.map npm run build`): added to the
 * worlds on the first start, as a new world pinned at the top of the home screen. The worlds already
 * there are left untouched. Returns its title when it was just added.
 */
export async function addBundledWorld(): Promise<string | null> {
  if (!__BUNDLED_WORLD__) return null;
  try {
    if (localStorage.getItem(SEEN) === __BUNDLED_WORLD__) return null;
    const res = await fetch('./bundled.map');
    if (!res.ok) return null;
    const b = importAmap(new Uint8Array(await res.arrayBuffer()), __BUNDLED_WORLD__.split(':')[0]);
    await saveBundle(b);
    mainWorld.set(b.doc.meta.id);
    localStorage.setItem(SEEN, __BUNDLED_WORLD__);
    return b.doc.meta.title;
  } catch (e) {
    console.error('The built-in world could not be added', e);
    return null;
  }
}
