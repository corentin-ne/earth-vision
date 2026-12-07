// What the user set for Claude: their API key, the model, and the parts of the prompt every
// request is built from. Kept on this device only (localStorage), never inside a world file.
import { create } from 'zustand';
import { DEFAULT_PARTS, type PromptPart } from './prompt';

export const MODELS = [
  { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', sub: 'The best writer, slower and dearer', inPerM: 5, outPerM: 25 },
  { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', sub: 'Fast and very good: the everyday choice', inPerM: 3, outPerM: 15 },
  { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', sub: 'Quickest and cheapest, for small jobs', inPerM: 1, outPerM: 5 },
] as const;

export interface Usage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  calls: number;
}

export interface AISettings {
  key: string;
  model: string;
  /** The parts of the prompt, in order (the user may edit, reorder, switch off or add some). */
  parts: PromptPart[];
  /** Tokens spent since the counter was reset, to keep an eye on the bill. */
  usage: Usage;
  /** Longest answer, in tokens. */
  maxTokens: number;
  settingsOpen: boolean;
  /** Which page of the settings window is shown. */
  settingsTab: 'key' | 'prompt' | 'usage';
}

const STORE = 'ev-ai';
const EMPTY_USAGE: Usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, calls: 0 };

function load(): Partial<AISettings> {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE) ?? '{}');
    return {
      key: typeof raw.key === 'string' ? raw.key : '',
      model: MODELS.some((m) => m.id === raw.model) ? raw.model : undefined,
      parts: Array.isArray(raw.parts) ? mergeDefaults(raw.parts) : undefined,
      usage: raw.usage ? { ...EMPTY_USAGE, ...raw.usage } : undefined,
      maxTokens: Number(raw.maxTokens) || undefined,
    };
  } catch {
    return {};
  }
}

/** Saved parts, plus the default parts added since they were saved (new versions of the app). */
function mergeDefaults(saved: PromptPart[]): PromptPart[] {
  const have = new Set(saved.map((p) => p.id));
  const out = saved.filter((p) => p && typeof p.text === 'string');
  for (const d of DEFAULT_PARTS) if (!have.has(d.id)) out.push({ ...d });
  return out;
}

const saved = typeof localStorage !== 'undefined' ? load() : {};

export const useAI = create<AISettings>(() => ({
  key: saved.key ?? '',
  model: saved.model ?? 'claude-sonnet-5-5',
  parts: saved.parts ?? DEFAULT_PARTS.map((p) => ({ ...p })),
  usage: saved.usage ?? { ...EMPTY_USAGE },
  maxTokens: saved.maxTokens ?? 16000,
  settingsOpen: false,
  settingsTab: 'key',
}));

useAI.subscribe((s) => {
  try {
    localStorage.setItem(STORE, JSON.stringify({ key: s.key, model: s.model, parts: s.parts, usage: s.usage, maxTokens: s.maxTokens }));
  } catch {
    /* private mode */
  }
});

export const hasKey = () => useAI.getState().key.trim().length > 10;
export const useHasKey = () => useAI((s) => s.key.trim().length > 10);

export function openAISettings(tab: AISettings['settingsTab'] = 'key') {
  useAI.setState({ settingsOpen: true, settingsTab: tab });
}

export function addUsage(u: Partial<Usage>) {
  useAI.setState((s) => ({
    usage: {
      input: s.usage.input + (u.input ?? 0),
      output: s.usage.output + (u.output ?? 0),
      cacheRead: s.usage.cacheRead + (u.cacheRead ?? 0),
      cacheWrite: s.usage.cacheWrite + (u.cacheWrite ?? 0),
      calls: s.usage.calls + (u.calls ?? 0),
    },
  }));
}

export function resetUsage() {
  useAI.setState({ usage: { ...EMPTY_USAGE } });
}

/** What the tokens spent cost, in dollars, at the chosen model's prices. */
export function costOf(u: Usage, model: string): number {
  const m = MODELS.find((x) => x.id === model) ?? MODELS[1];
  return (u.input * m.inPerM + u.cacheWrite * m.inPerM * 1.25 + u.cacheRead * m.inPerM * 0.1 + u.output * m.outPerM) / 1e6;
}

export function updatePart(id: string, changes: Partial<PromptPart>) {
  useAI.setState((s) => ({ parts: s.parts.map((p) => (p.id === id ? { ...p, ...changes } : p)) }));
}

export function resetPart(id: string) {
  const d = DEFAULT_PARTS.find((p) => p.id === id);
  if (d) updatePart(id, { title: d.title, text: d.text, on: true });
}

export function resetAllParts() {
  useAI.setState({ parts: DEFAULT_PARTS.map((p) => ({ ...p })) });
}

export function movePart(id: string, by: -1 | 1) {
  useAI.setState((s) => {
    const i = s.parts.findIndex((p) => p.id === id);
    const j = i + by;
    if (i < 0 || j < 0 || j >= s.parts.length) return {};
    const parts = [...s.parts];
    [parts[i], parts[j]] = [parts[j], parts[i]];
    return { parts };
  });
}

export function addPart(): string {
  const id = `custom-${Date.now().toString(36)}`;
  useAI.setState((s) => ({ parts: [...s.parts, { id, title: 'My rule', text: '', on: true, use: 'both' }] }));
  return id;
}

export function removePart(id: string) {
  useAI.setState((s) => ({ parts: s.parts.filter((p) => p.id !== id) }));
}
