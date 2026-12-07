// Lore written by Claude in one tap, straight into the world: write what is missing, expand,
// rewrite, shorten, or make the neighbours' lore agree. Uses the same request and answer format
// as the copy-and-paste window, so both stay in step.
import { useWorld, commit, toast, undo } from '../world/store';
import { lorePrompt, parseLoreAnswer, planLore, targetName, type LoreTarget, type MergeMode } from '../world/claudeLore';
import { cityOwnersOf, type Ctx } from '../world/dossier';
import { engine } from '../world/store';
import { loadEarthIndex, overRealEarth } from '../world/origins';
import { iso2, loadIso2 } from '../world/flags';
import { callClaude, AIError, type TextBlock } from './client';
import { useAI } from './settings';
import { loreLang } from './lang';
import { askInChat } from './chat';
import { create } from 'zustand';

export type LoreHow = 'write' | 'expand' | 'rewrite' | 'shorten' | 'darker' | 'legend';

export const HOWS: { id: LoreHow; label: string; title: string; wish?: string; mode: MergeMode }[] = [
  { id: 'write', label: 'Write', title: 'Write what is missing, keep every word already there', mode: 'keep' },
  { id: 'expand', label: 'Expand', title: 'Keep everything, add depth: more events, names, everyday life', mode: 'replace', wish: 'Keep every fact and most of the wording of the existing lore, but make it about twice as rich: more events with dates, rulers, places, everyday life, and one or two open threads.' },
  { id: 'rewrite', label: 'Rewrite', title: 'A fresh, better written version that keeps the facts', mode: 'replace', wish: 'Rewrite the existing lore from scratch in a better, more vivid style. Keep all its facts, names and dates; fix anything that contradicts the map.' },
  { id: 'shorten', label: 'Shorten', title: 'Half as long, only the essential', mode: 'replace', wish: 'Shorten the existing lore to about half its length: keep the essential facts, the sections and the links.' },
  { id: 'darker', label: 'Darker', title: 'Same facts, more conflict and intrigue', mode: 'replace', wish: 'Keep the facts, but bring out the darker side: wars, intrigue, rebellions, injustice, rivalries, what the official history hides.' },
  { id: 'legend', label: '+ Legend', title: 'Add a legend, a saying or a famous story', mode: 'keep', wish: 'Add one new section with a local legend, folk tale or famous anecdote that fits this place and its history. Keep the rest as it is.' },
];

/** What is being written right now, by target key, so the buttons can show it. */
export const useLoreJobs = create<{ jobs: Record<string, string> }>(() => ({ jobs: {} }));

async function ctxNow(lang: string): Promise<Ctx> {
  const { doc, geoms } = useWorld.getState();
  let earth = null;
  try {
    const [ix] = await Promise.all([loadEarthIndex(), loadIso2()]);
    earth = overRealEarth(ix, doc!) ? ix : null;
  } catch {
    /* no real Earth */
  }
  return { doc: doc!, geoms, engine, earth, lang, iso2, owners: cityOwnersOf(doc!, geoms) };
}

const keyOf = (t: LoreTarget) => (t.kind === 'country' ? `country:${t.cid}` : `${t.kind}:${t.id}`);

/** Claude's answer to a lore request, text only. */
export async function sendLoreRequest(prompt: string, onText?: (all: string) => void, signal?: AbortSignal): Promise<string> {
  const a = await callClaude({
    system: 'You write lore for the world-building app Earth Vision. Follow the answer format of the request exactly: the app reads it automatically.',
    messages: [{ role: 'user', content: prompt }],
    maxTokens: useAI.getState().maxTokens,
    signal,
    onText: (_d, all) => onText?.(all),
  });
  return a.content
    .filter((b): b is TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('');
}

/** Writes the lore of one country, region or city with Claude, as one undo step. */
export async function aiLore(target: LoreTarget, how: LoreHow, extraWish?: string): Promise<boolean> {
  const doc = useWorld.getState().doc;
  if (!doc) return false;
  const h = HOWS.find((x) => x.id === how)!;
  const k = keyOf(target);
  if (useLoreJobs.getState().jobs[k]) return false;
  const name = targetName(doc, target);
  useLoreJobs.setState((s) => ({ jobs: { ...s.jobs, [k]: h.label } }));
  try {
    const lang = loreLang();
    const ctx = await ctxNow(lang);
    const wish = [h.wish, extraWish].filter(Boolean).join('\n');
    const prompt = lorePrompt(ctx, [target], { lang, parts: useAI.getState().parts, wish });
    const answer = await sendLoreRequest(prompt);
    const now = useWorld.getState().doc!;
    const { blocks } = parseLoreAnswer(answer, now.settings.fields);
    const plan = planLore(now, blocks, h.mode);
    const n = plan.changes.filter((c) => c.status !== 'unchanged').length;
    if (!n) {
      toast(`Claude wrote nothing new for ${name}`, 'error');
      return false;
    }
    commit(`${h.label} the lore of ${name} (Claude)`, plan.patch);
    toast(`Lore of ${name}: ${h.label.toLowerCase()} done`, 'ok', { label: 'Undo', run: undo });
    return true;
  } catch (e) {
    toast(e instanceof AIError ? e.message : `Claude: ${(e as Error).message}`, 'error');
    return false;
  } finally {
    useLoreJobs.setState((s) => {
      const jobs = { ...s.jobs };
      delete jobs[k];
      return { jobs };
    });
  }
}

/**
 * Makes every piece of lore that shares history with this one agree with it: the chat reads what
 * mentions it and its neighbours, and rewrites what clashes.
 */
export function harmonise(target: LoreTarget) {
  const doc = useWorld.getState().doc;
  if (!doc) return;
  const name = targetName(doc, target);
  const id = target.kind === 'country' ? `country ${target.cid}` : `${target.kind} #${target.id}`;
  askInChat(
    `The lore of ${name} (${id}) is now the reference. Read it, then find with lore_mentioning and get_country every other piece of lore that shares its history — its neighbours, the countries and places it names, those that name it. Rewrite only what contradicts it or misses the shared events (same dates, same names, each side telling it its own way), with write_lore in replace mode, keeping each article's voice and everything else. Then tell me in a short list what you changed and why.`,
  );
}
