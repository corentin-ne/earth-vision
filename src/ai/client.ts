// Talking to the Claude API straight from the app, with the user's own key (Settings → Claude).
// Answers stream in: text shows as it is written, tool calls come back whole.
import { useAI, addUsage } from './settings';

export type TextBlock = { type: 'text'; text: string };
export type ToolUseBlock = { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> };
export type ImageBlock = { type: 'image'; source: { type: 'base64'; media_type: 'image/jpeg' | 'image/png'; data: string } };
export type ToolResultBlock = { type: 'tool_result'; tool_use_id: string; content: string | (TextBlock | ImageBlock)[]; is_error?: boolean };
export type Block = TextBlock | ToolUseBlock | ToolResultBlock | ImageBlock;
export interface Message {
  role: 'user' | 'assistant';
  content: string | Block[];
}

export interface ToolDef {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}

export interface Answer {
  content: (TextBlock | ToolUseBlock)[];
  stop: string | null;
}

export class AIError extends Error {
  constructor(
    message: string,
    public status = 0,
  ) {
    super(message);
  }
}

const URL = 'https://api.anthropic.com/v1/messages';

/** A readable reason for a failed call. */
function explain(status: number, body: string): string {
  let msg = body;
  try {
    msg = JSON.parse(body)?.error?.message ?? body;
  } catch {
    /* not JSON */
  }
  if (status === 401) return 'The API key was refused. Check it in Settings → Claude.';
  if (status === 403) return `This key may not do that: ${msg}`;
  if (status === 429) return 'Too many requests, or the monthly limit of the key is reached. Wait a little and try again.';
  if (status === 529 || status === 503) return 'Claude is overloaded right now. Try again in a moment.';
  if (status === 400 && /credit balance/i.test(msg)) return 'The account of this key has no credit left (console.anthropic.com → Billing).';
  return `Claude answered with an error (${status}): ${msg}`;
}

/**
 * Reads a server-sent event stream into the answer. Exported for tests: `chunks` are the raw
 * pieces as they arrive (an event may be cut anywhere).
 */
export function sseReader(onText?: (delta: string, all: string) => void) {
  const content: (TextBlock | ToolUseBlock)[] = [];
  const json: Record<number, string> = {};
  let stop: string | null = null;
  let buf = '';
  let text = '';
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const event = (data: string) => {
    if (!data || data === '[DONE]') return;
    let e: Record<string, any>;
    try {
      e = JSON.parse(data);
    } catch {
      return;
    }
    switch (e.type) {
      case 'message_start': {
        const u = e.message?.usage ?? {};
        usage.input += u.input_tokens ?? 0;
        usage.cacheRead += u.cache_read_input_tokens ?? 0;
        usage.cacheWrite += u.cache_creation_input_tokens ?? 0;
        usage.output += u.output_tokens ?? 0;
        break;
      }
      case 'content_block_start': {
        const b = e.content_block;
        if (b.type === 'text') content[e.index] = { type: 'text', text: b.text ?? '' };
        else if (b.type === 'tool_use') {
          content[e.index] = { type: 'tool_use', id: b.id, name: b.name, input: {} };
          json[e.index] = '';
        }
        break;
      }
      case 'content_block_delta': {
        const b = content[e.index];
        if (e.delta.type === 'text_delta' && b?.type === 'text') {
          b.text += e.delta.text;
          text += e.delta.text;
          onText?.(e.delta.text, text);
        } else if (e.delta.type === 'input_json_delta') json[e.index] = (json[e.index] ?? '') + e.delta.partial_json;
        break;
      }
      case 'content_block_stop': {
        const b = content[e.index];
        if (b?.type === 'tool_use') {
          try {
            b.input = json[e.index] ? JSON.parse(json[e.index]) : {};
          } catch {
            b.input = { _unreadable: json[e.index] };
          }
        }
        break;
      }
      case 'message_delta':
        stop = e.delta?.stop_reason ?? stop;
        usage.output = e.usage?.output_tokens ?? usage.output;
        break;
      case 'error':
        throw new AIError(e.error?.message ?? 'Stream error', 500);
    }
  };
  return {
    push(chunk: string) {
      buf += chunk;
      let at: number;
      while ((at = buf.search(/\r?\n\r?\n/)) >= 0) {
        const raw = buf.slice(0, at);
        buf = buf.slice(at).replace(/^\r?\n\r?\n/, '');
        const data = raw
          .split(/\r?\n/)
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trimStart())
          .join('\n');
        event(data);
      }
    },
    done(): Answer & { usage: typeof usage } {
      if (buf.trim()) this.push('\n\n');
      return { content: content.filter(Boolean), stop, usage };
    },
  };
}

export interface CallOpts {
  system: string;
  messages: Message[];
  tools?: ToolDef[];
  maxTokens?: number;
  model?: string;
  signal?: AbortSignal;
  onText?: (delta: string, all: string) => void;
}

/** One call to Claude, streamed. */
export async function callClaude(o: CallOpts): Promise<Answer> {
  const { key, model, maxTokens } = useAI.getState();
  if (!key.trim()) throw new AIError('No API key yet: add yours in Settings → Claude.', 401);
  const body: Record<string, unknown> = {
    model: o.model ?? model,
    max_tokens: o.maxTokens ?? maxTokens,
    stream: true,
    // The long, stable part of every request is cached: the next calls read it at a tenth of the price.
    system: [{ type: 'text', text: o.system, cache_control: { type: 'ephemeral' } }],
    messages: o.messages,
  };
  if (o.tools?.length) body.tools = o.tools;
  let res: Response;
  try {
    res = await fetch(URL, {
      method: 'POST',
      signal: o.signal,
      headers: {
        'content-type': 'application/json',
        'x-api-key': key.trim(),
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify(body),
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new AIError('Could not reach Claude: check the internet connection.', 0);
  }
  if (!res.ok || !res.body) throw new AIError(explain(res.status, await res.text().catch(() => '')), res.status);
  const reader = sseReader(o.onText);
  const stream = res.body.getReader();
  const dec = new TextDecoder();
  for (;;) {
    const { value, done } = await stream.read();
    if (done) break;
    reader.push(dec.decode(value, { stream: true }));
  }
  const out = reader.done();
  addUsage({ ...out.usage, calls: 1 });
  return out;
}

/** A plain question, its whole text answer. */
export async function askClaude(system: string, prompt: string, opts: Omit<CallOpts, 'system' | 'messages'> = {}): Promise<string> {
  const a = await callClaude({ ...opts, system, messages: [{ role: 'user', content: prompt }] });
  return a.content
    .filter((b): b is TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('');
}

/** Checks the key with the smallest possible call. */
export async function testKey(): Promise<string> {
  const t = await askClaude('Answer in five words or fewer.', 'Say hello to a map maker.', { maxTokens: 30 });
  return t.trim();
}
