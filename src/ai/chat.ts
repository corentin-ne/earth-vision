// The chat with Claude beside the map: the user asks, Claude reads the world with its tools and
// changes it (lore, countries, borders). Each answer's changes are one undo step. The talk is
// kept per world on this device.
import { create } from 'zustand';
import type { Message, Block, ToolUseBlock, TextBlock } from './client';
import { callClaude, AIError } from './client';
import { TOOLS, runTool, worldBrief } from './tools';
import { buildParts } from './prompt';
import { useAI } from './settings';
import { useWorld, inGroup, endGroup, undo, toast } from '../world/store';
import { languageName, sectionNames } from '../world/claudeLore';
import { loreLang } from './lang';
import { mapPicture } from './picture';

export interface ChatItem {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  /** What the answer changed, one line each ("Wrote the lore of France"). */
  did?: { line: string; error?: boolean }[];
  /** The tools it used to read (shown small). */
  read?: string[];
  /** Label of its undo step, when it changed something. */
  undoLabel?: string;
  undone?: boolean;
  error?: string;
  streaming?: boolean;
  /** A picture of the map went with the question. */
  picture?: boolean;
  /** A line between messages ("Now talking to a diplomat of France"), not a message. */
  note?: boolean;
}

/** Who Claude plays in the chat: itself, or someone of a country. */
export interface Persona {
  cid: string;
  role: string;
}

export const ROLES: { id: string; label: string; who: string }[] = [
  { id: 'historian', label: 'Historian', who: 'a renowned historian of the country, proud of it but honest about its dark pages' },
  { id: 'diplomat', label: 'Diplomat', who: 'a seasoned diplomat of the country, courteous, calculating, who knows every treaty and every grudge' },
  { id: 'citizen', label: 'Citizen', who: 'an ordinary citizen of the country, with a job, a family, opinions on the neighbours and the government' },
  { id: 'ruler', label: 'Ruler', who: 'the current ruler of the country (see its Leader detail if there is one), speaking as the head of state' },
  { id: 'rebel', label: 'Rebel', who: 'a rebel or dissident of the country, who tells what the official history hides' },
  { id: 'merchant', label: 'Merchant', who: 'a travelling merchant of the country, who knows its trade routes, ports and prices' },
];

interface ChatState {
  open: boolean;
  worldId: string | null;
  items: ChatItem[];
  api: Message[];
  busy: boolean;
  draft: string;
  persona: Persona | null;
  /** A picture of the map to send with the next question (JPEG, base64). */
  picture: string | null;
}

export const useChat = create<ChatState>(() => ({ open: false, worldId: null, items: [], api: [], busy: false, draft: '', persona: null, picture: null }));

let abort: AbortController | null = null;
const uid = () => Math.random().toString(36).slice(2, 10);
const KEY = (id: string) => `ev-chat:${id}`;
const MAX_ROUNDS = 24;

/** A question of the user (not the answers to tool calls). */
const isQuestion = (m: Message) => m.role === 'user' && (typeof m.content === 'string' || !m.content.some((b) => b.type === 'tool_result'));

/** Pictures are dropped from what is kept on the device (too big): a word stands in. */
function withoutPictures(api: Message[]): Message[] {
  return api.map((m) =>
    typeof m.content === 'string'
      ? m
      : {
          ...m,
          content: m.content.map((b) =>
            b.type === 'image'
              ? { type: 'text' as const, text: '[a picture of the map was shown here]' }
              : b.type === 'tool_result' && Array.isArray(b.content)
                ? { ...b, content: b.content.map((x) => (x.type === 'image' ? { type: 'text' as const, text: '[picture of the map]' } : x)) }
                : b,
          ),
        },
  );
}

function save() {
  const { worldId, items, api } = useChat.getState();
  if (!worldId) return;
  try {
    localStorage.setItem(KEY(worldId), JSON.stringify({ items: items.slice(-80).map((i) => ({ ...i, streaming: false })), api: withoutPictures(trimApi(api)) }));
  } catch {
    /* full or private */
  }
}

/** The history sent again with each message: the last ~40 messages, starting on a question. */
function trimApi(api: Message[]): Message[] {
  let out = api.slice(-40);
  while (out.length && !isQuestion(out[0])) out = out.slice(1);
  return out;
}

/** Opens the talk of the world now open (each world keeps its own). */
export function syncChatWorld() {
  const id = useWorld.getState().doc?.meta.id ?? null;
  if (useChat.getState().worldId === id) return;
  let items: ChatItem[] = [];
  let api: Message[] = [];
  if (id)
    try {
      const raw = JSON.parse(localStorage.getItem(KEY(id)) ?? 'null');
      if (raw) {
        items = raw.items ?? [];
        api = raw.api ?? [];
      }
    } catch {
      /* broken: start again */
    }
  abort?.abort();
  useChat.setState({ worldId: id, items, api, busy: false, persona: null, picture: null });
}

export function openChat(open = true) {
  syncChatWorld();
  useChat.setState({ open });
}

export function clearChat() {
  abort?.abort();
  useChat.setState({ items: [], api: [], busy: false });
  save();
}

export function stopChat() {
  abort?.abort();
}

function system(): string {
  const doc = useWorld.getState().doc!;
  const lang = loreLang();
  const { parts } = useAI.getState();
  const secs = sectionNames(lang);
  const persona = useChat.getState().persona;
  const who = persona && doc.countries[persona.cid] ? doc.countries[persona.cid] : null;
  const role = persona ? ROLES.find((r) => r.id === persona.role) : null;
  return [
    ...(who && role
      ? [
          `# Role-play: you are now ${role.who} — of ${who.name} (${who.cid})`,
          `Speak in the first person, in character, with that country's views, memories, pride, prejudices and grudges, as its lore, its details and its neighbours' lore tell them (read them with get_country and lore_mentioning before your first answer). You may invent personal details (your name, your life) as long as they agree with the canon. Do not change the world unless I explicitly ask you to; if I write "(ooc)" or "(hors jeu)", answer as yourself, Claude, out of character. Keep answers lively and fairly short, like a real conversation.`,
        ]
      : []),
    buildParts(parts, 'chat', { world: doc.meta.title, lang: languageName(lang), countries: Object.keys(doc.countries).length, sections: secs.join(', ') }),
    '# The world as it is now',
    worldBrief(doc),
    '# Tools',
    [
      'You can do everything I can do in the app. Read with list_countries, search, get_country, get_regions, get_city, lore_mentioning (and the "list" action of states, occupy, draw, timeline, proposals).',
      'Change: write_lore; edit_country, country_look, set_stats; map_actions (borders, new countries, regions, capitals); states (provinces); occupy; alliance; set_flag (draw an SVG yourself for a real flag) and set_arms; draw (roads, railways, trade routes, sea lanes, fronts, claimed borders, names, pins with stories); city; city_plan (quarters of a city, real towns and quarters from OpenStreetMap to take in, or drawn by hand) and transit (real metro / tram / train / bus lines to bring in, or new lines and stations you invent); timeline (chapters of history); proposals (ideas for me to review).',
      'Use show to point the map at what you talk about, and look_at_map to see how it looks. Region ids come from get_country, get_regions or search: never guess them. Positions are [lng, lat].',
      'To tell a history on the map: make the changes of one period, save it as a timeline chapter, then the next period, and so on.',
    ].join(' '),
  ].join('\n\n');
}

/** What is selected on the map, said in a line so Claude knows what "this" is. */
function context(): string {
  const { doc, selection } = useWorld.getState();
  if (!doc) return '';
  const bits: string[] = [];
  if (selection.cid && doc.countries[selection.cid]) bits.push(`country ${doc.countries[selection.cid].name} (${selection.cid})`);
  if (selection.regions.length) bits.push(`regions ${selection.regions.slice(0, 12).map((id) => `#${id} ${doc.regions[id]?.name ?? ''}`).join(', ')}`);
  if (selection.city != null && doc.cities[selection.city]) bits.push(`city ${doc.cities[selection.city].name} (#${selection.city})`);
  return bits.length ? `[Selected on the map: ${bits.join('; ')}]\n` : '';
}

const patchItem = (id: string, change: Partial<ChatItem> | ((i: ChatItem) => Partial<ChatItem>)) =>
  useChat.setState((s) => ({ items: s.items.map((i) => (i.id === id ? { ...i, ...(typeof change === 'function' ? change(i) : change) } : i)) }));

const READ_WORDS: Record<string, string> = {
  list_countries: 'the list of countries',
  search: 'a search',
  get_country: 'a country',
  get_regions: 'regions',
  get_city: 'a city',
  lore_mentioning: 'the lore that mentions',
  show: 'the map',
  look_at_map: 'a picture of the map',
};

/** Sends a message and lets Claude work until it is done (reading, changing, answering). */
export async function sendChat(text: string, opts: { rounds?: number } = {}) {
  const t = text.trim();
  if (!t || useChat.getState().busy || !useWorld.getState().doc) return;
  syncChatWorld();
  const picture = useChat.getState().picture;
  const userItem: ChatItem = { id: uid(), role: 'user', text: t, picture: !!picture || undefined };
  const reply: ChatItem = { id: uid(), role: 'assistant', text: '', streaming: true, did: [], read: [] };
  const question: Message = picture
    ? { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: picture } }, { type: 'text', text: context() + t }] }
    : { role: 'user', content: context() + t };
  const api: Message[] = [...useChat.getState().api, question];
  useChat.setState((s) => ({ items: [...s.items, userItem, reply], api, busy: true, draft: '', picture: null }));
  abort = new AbortController();
  const signal = abort.signal;
  const group = `ai:${reply.id}`;
  const label = `Claude: ${t.length > 40 ? t.slice(0, 40) + '…' : t}`;
  let changed = false;
  let shown = '';
  try {
    for (let round = 0; round < (opts.rounds ?? MAX_ROUNDS); round++) {
      const base = shown;
      const ans = await callClaude({
        system: system(),
        messages: useChat.getState().api,
        tools: TOOLS,
        signal,
        maxTokens: Math.min(useAI.getState().maxTokens, 32000),
        onText: (_d, all) => patchItem(reply.id, { text: base + all }),
      });
      const said = ans.content
        .filter((b): b is TextBlock => b.type === 'text')
        .map((b) => b.text)
        .join('');
      shown = base + said + (said && ans.stop === 'tool_use' ? '\n\n' : '');
      patchItem(reply.id, { text: shown });
      useChat.setState((s) => ({ api: [...s.api, { role: 'assistant', content: ans.content }] }));
      const calls = ans.content.filter((b): b is ToolUseBlock => b.type === 'tool_use');
      if (ans.stop !== 'tool_use' || !calls.length) {
        if (ans.stop === 'max_tokens') patchItem(reply.id, (i) => ({ text: i.text + '\n\n*(The answer was cut: ask me to go on.)*' }));
        break;
      }
      const results: Block[] = [];
      for (const call of calls) {
        if (signal.aborted) break;
        const out = await inGroup(group, label, () => runTool(call.name, call.input as Record<string, unknown>)).catch((e: unknown) => ({
          result: `Failed: ${e instanceof Error ? e.message : String(e)}`,
          error: true,
          done: undefined as string | undefined,
        }));
        if (out.done) {
          changed = true;
          patchItem(reply.id, (i) => ({ did: [...(i.did ?? []), { line: out.done!, error: out.error }], undoLabel: label }));
        } else if (READ_WORDS[call.name]) {
          const what = String((call.input as Record<string, unknown>).code ?? (call.input as Record<string, unknown>).query ?? (call.input as Record<string, unknown>).name ?? '');
          patchItem(reply.id, (i) => ({ read: [...(i.read ?? []), `${READ_WORDS[call.name]}${what ? ` ${what}` : ''}`] }));
        }
        const pic = (out as { image?: string }).image;
        results.push({
          type: 'tool_result',
          tool_use_id: call.id,
          content: pic ? [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: pic } }, { type: 'text', text: out.result }] : out.result,
          is_error: out.error || undefined,
        });
      }
      // Every call gets an answer, even when stopped, so the history stays valid.
      for (const call of calls)
        if (!results.some((r) => r.type === 'tool_result' && r.tool_use_id === call.id)) results.push({ type: 'tool_result', tool_use_id: call.id, content: 'Stopped by the user.', is_error: true });
      useChat.setState((s) => ({ api: [...s.api, { role: 'user', content: results }] }));
      if (signal.aborted) break;
    }
  } catch (e) {
    const aborted = (e as Error).name === 'AbortError';
    if (!aborted) patchItem(reply.id, { error: e instanceof AIError ? e.message : String((e as Error).message ?? e) });
    // Leave the history ending on a question or a tool result, never on a lone tool call.
    useChat.setState((s) => {
      const api = [...s.api];
      const last = api[api.length - 1];
      if (last?.role === 'assistant' && Array.isArray(last.content) && last.content.some((b) => b.type === 'tool_use')) api.pop();
      if (api.length && isQuestion(api[api.length - 1])) api.pop();
      return { api };
    });
  } finally {
    if (changed) endGroup();
    patchItem(reply.id, { streaming: false });
    useChat.setState({ busy: false });
    abort = null;
    save();
  }
}

/** Takes back what one answer changed, if nothing was changed since. */
export function undoTurn(item: ChatItem) {
  const past = useWorld.getState().past;
  if (past[past.length - 1]?.label !== item.undoLabel) {
    toast('Other changes were made since: use Undo in the top bar (each step is listed there)', 'error');
    return;
  }
  undo();
  patchItem(item.id, { undone: true });
  save();
}

/** Sends again the last question (after an error, or for another answer). */
export function retryChat() {
  const { items, busy } = useChat.getState();
  if (busy) return;
  const lastUser = [...items].reverse().find((i) => i.role === 'user');
  if (!lastUser) return;
  // Forget the last exchange in the history sent to Claude.
  useChat.setState((s) => {
    const api = [...s.api];
    for (let i = api.length - 1; i >= 0; i--)
      if (isQuestion(api[i])) {
        api.length = i;
        break;
      }
    const at = s.items.lastIndexOf(lastUser);
    return { api, items: s.items.slice(0, at) };
  });
  void sendChat(lastUser.text);
}

/** Opens the chat and sends a message. */
export function askInChat(text: string) {
  openChat(true);
  void sendChat(text);
}

/** Talks to someone of a country (or to Claude again with null). */
export function setPersona(p: Persona | null) {
  syncChatWorld();
  const doc = useWorld.getState().doc;
  const cur = useChat.getState().persona;
  if ((cur?.cid ?? null) === (p?.cid ?? null) && (cur?.role ?? null) === (p?.role ?? null)) return;
  const role = p ? ROLES.find((r) => r.id === p.role) : null;
  const text = p && doc?.countries[p.cid] && role ? `Now talking to a ${role.label.toLowerCase()} of ${doc.countries[p.cid].name}` : 'Back to Claude';
  useChat.setState((s) => ({ persona: p, items: [...s.items, { id: uid(), role: 'assistant', text, note: true }] }));
  save();
}

/** Opens the chat on someone of a country. */
export function talkTo(cid: string, role = 'historian') {
  openChat(true);
  setPersona({ cid, role });
}

/** Puts a picture of the map with the next question (or takes it off). */
export async function attachMapPicture(on = true) {
  if (!on) return useChat.setState({ picture: null });
  const pic = await mapPicture();
  if (!pic) return toast('Could not take a picture of the map', 'error');
  useChat.setState({ picture: pic });
}

