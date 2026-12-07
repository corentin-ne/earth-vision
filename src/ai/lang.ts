// The language lore is written in: the last one picked, else the device's.
export const LORE_LANGS = ['fr', 'en', 'es', 'de', 'it', 'pt'];
const LANG_KEY = 'ev-lore-lang';

export function loreLang(): string {
  const saved = typeof localStorage !== 'undefined' ? localStorage.getItem(LANG_KEY) : null;
  if (saved && LORE_LANGS.includes(saved)) return saved;
  const dev = (typeof navigator !== 'undefined' ? navigator.language : 'en').slice(0, 2).toLowerCase();
  return LORE_LANGS.includes(dev) ? dev : 'en';
}

export function setLoreLang(l: string) {
  try {
    localStorage.setItem(LANG_KEY, l);
  } catch {
    /* private mode */
  }
}
