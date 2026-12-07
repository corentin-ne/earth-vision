// The chat with Claude, docked beside the map: ask for lore, borders, new countries, shared
// histories made to agree… Claude reads and changes the world with its tools.
import { useEffect, useMemo, useRef } from 'react';
import { useChat, sendChat, stopChat, clearChat, retryChat, undoTurn, openChat, syncChatWorld, setPersona, attachMapPicture, ROLES, type ChatItem } from '../ai/chat';
import { useAI, useHasKey, openAISettings, MODELS } from '../ai/settings';
import { useWorld, toast } from '../world/store';
import { copyText } from '../world/lists';
import { Markdown } from './Markdown';
import { Icon } from './icons';

/** Ideas to start from, about what is selected (or the whole world). */
function useSuggestions(): string[] {
  const doc = useWorld((s) => s.doc);
  const sel = useWorld((s) => s.selection);
  const persona = useChat((s) => s.persona);
  return useMemo(() => {
    if (!doc) return [];
    if (persona && doc.countries[persona.cid]) {
      const n = doc.countries[persona.cid].name;
      return [
        'Introduce yourself',
        `What do people in ${n} think of their neighbours?`,
        `What is the greatest wound in the history of ${n}?`,
        'What does your country want, that it cannot say openly?',
        'Tell me a story your grandmother told you',
        'What would make your country go to war?',
      ];
    }
    const c = sel.cid ? doc.countries[sel.cid] : null;
    if (sel.regions.length && !c) {
      const r = doc.regions[sel.regions[0]];
      return [
        `Write the lore of ${r?.name ?? 'this region'} and tell how it came to its country`,
        `Make ${sel.regions.length > 1 ? 'these regions' : r?.name} an independent country, with a name, a capital and a history`,
        `Which neighbour has the best claim on ${r?.name ?? 'this region'}, and why?`,
      ];
    }
    if (c)
      return [
        `${c.notes?.trim() ? 'Enrich' : 'Write'} the history of ${c.name}`,
        `Make the lore of ${c.name}'s neighbours agree with its history`,
        `Give ${c.name} a civil war: split it in two, with the lore of both sides`,
        `Which regions should ${c.name} claim, given its history? Show me`,
        `Invent 5 famous people of ${c.name}`,
        `Make ${c.name}'s borders follow rivers and mountains`,
      ];
    const missing = Object.values(doc.countries).filter((x) => !x.notes?.trim()).length;
    return [
      doc.bible?.trim() ? 'Read the premise and suggest 5 ideas to make this world more alive' : 'Read the map and propose a premise for this world',
      ...(missing ? [`Write the lore of the 5 largest countries without lore (${missing} have none)`] : []),
      'Find contradictions between the lore of neighbouring countries and fix them',
      'Create an alliance that makes sense in this world, with its history',
      'Which border on this map is the least plausible? Fix it and tell its story',
      'Write a timeline of the last 300 years of this world',
    ];
  }, [doc, sel, persona]);
}

export function AIChatPanel() {
  const open = useChat((s) => s.open);
  const worldId = useWorld((s) => s.doc?.meta.id);
  useEffect(() => {
    if (open) syncChatWorld();
  }, [open, worldId]);
  if (!open) return null;
  return <Chat />;
}

function Chat() {
  const items = useChat((s) => s.items);
  const busy = useChat((s) => s.busy);
  const draft = useChat((s) => s.draft);
  const ok = useHasKey();
  const model = useAI((s) => s.model);
  const sugg = useSuggestions();
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const sel = useWorld((s) => s.selection);
  const doc = useWorld((s) => s.doc);
  const selName = sel.cid && doc?.countries[sel.cid] ? doc.countries[sel.cid].name : sel.regions.length ? `${sel.regions.length} region${sel.regions.length > 1 ? 's' : ''}` : sel.city != null ? doc?.cities[sel.city]?.name : null;

  // Follow the answer as it is written, unless the user scrolled up to read.
  const last = items[items.length - 1];
  useEffect(() => {
    const el = list.current;
    if (!el) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 160) el.scrollTop = el.scrollHeight;
  }, [items.length, last?.text, last?.did?.length]);
  useEffect(() => {
    input.current?.focus();
  }, []);

  const send = (t = draft) => {
    if (!t.trim() || busy) return;
    void sendChat(t);
  };

  return (
    <aside className="ai-chat glass" onKeyDown={(e) => e.stopPropagation()}>
      <div className="ai-chat-head">
        <Icon name="sparkle" size={16} />
        <strong className="grow">Claude</strong>
        <small className="hide-phone">{MODELS.find((m) => m.id === model)?.name.replace('Claude ', '')}</small>
        <button className="icon-btn" onClick={() => openAISettings('prompt')} title="Settings: key, model, prompt">
          <Icon name="tune" size={16} />
        </button>
        {items.length > 0 && (
          <button
            className="icon-btn"
            onClick={() => {
              if (confirm('Clear this conversation? (The changes made stay on the map.)')) clearChat();
            }}
            title="New conversation"
          >
            <Icon name="trash" size={16} />
          </button>
        )}
        <button className="icon-btn" onClick={() => openChat(false)} title="Close (I)">
          <Icon name="x" size={16} />
        </button>
      </div>

      {ok && <PersonaBar />}
      {!ok ? (
        <div className="ai-chat-empty">
          <Icon name="sparkle" size={28} />
          <p>Add your Claude Platform API key to chat with Claude here: it reads your world and can change it — lore, borders, countries, alliances.</p>
          <button className="btn primary" onClick={() => openAISettings('key')}>
            Add my key
          </button>
        </div>
      ) : (
        <>
          <div
            className="ai-chat-list"
            ref={list}
            onClickCapture={(e) => {
              // On a phone the chat covers the map: make way for the place a link goes to.
              if ((e.target as HTMLElement).closest('.lore-link') && window.innerWidth < 760) openChat(false);
            }}
          >
            {!items.length && (
              <div className="ai-chat-empty">
                <p>
                  Hello! I know your world: its map, its countries, its lore. Ask me to write, rewrite, move borders, create countries, make histories agree… Every
                  answer is one undo step.
                </p>
              </div>
            )}
            {items.map((it) => (
              <Bubble key={it.id} item={it} />
            ))}
          </div>
          {!busy && (
            <div className="ai-chips">
              {(items.length ? sugg.slice(0, 3) : sugg).map((s) => (
                <button key={s} onClick={() => send(s)}>
                  {s}
                </button>
              ))}
            </div>
          )}
          <div className="ai-chat-input">
            <PictureChip />
            {selName && <div className="ai-ctx" title="Claude knows what is selected: say “this country”, “here”…">
              <Icon name="target" size={12} /> {selName}
            </div>}
            <textarea
              ref={input}
              rows={2}
              value={draft}
              placeholder={busy ? 'Claude is working…' : 'Ask, or tell Claude what to change…'}
              onChange={(e) => useChat.setState({ draft: e.target.value })}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  send();
                }
                if (e.key === 'Escape') (busy ? stopChat() : openChat(false));
                if (e.key === 'ArrowUp' && !draft) {
                  const lastQ = [...items].reverse().find((i) => i.role === 'user');
                  if (lastQ) {
                    e.preventDefault();
                    useChat.setState({ draft: lastQ.text });
                  }
                }
              }}
            />
            <button className="icon-btn" disabled={busy} onClick={() => void attachMapPicture(!useChat.getState().picture)} title="Show Claude the map as it is on screen">
              <Icon name="camera" size={16} />
            </button>
            {busy ? (
              <button className="btn" onClick={stopChat} title="Stop (Esc)">
                <Icon name="pause" size={15} /> Stop
              </button>
            ) : (
              <button className="btn primary" disabled={!draft.trim()} onClick={() => send()} title="Send (Enter) · new line: Shift+Enter">
                <Icon name="play" size={15} />
              </button>
            )}
          </div>
        </>
      )}
    </aside>
  );
}

function Bubble({ item }: { item: ChatItem }) {
  const isLast = useChat((s) => s.items[s.items.length - 1]?.id === item.id);
  const busy = useChat((s) => s.busy);
  if (item.note) return <div className="ai-note">{item.text}</div>;
  if (item.role === 'user')
    return (
      <div className="ai-msg user">
        {item.picture && (
          <div className="ai-pic-tag">
            <Icon name="camera" size={11} /> with a picture of the map
          </div>
        )}
        {item.text}
      </div>
    );
  return (
    <div className={'ai-msg assistant' + (item.streaming ? ' streaming' : '')}>
      {item.read && item.read.length > 0 && (
        <div className="ai-read">
          <Icon name="eye" size={11} /> Read {[...new Set(item.read)].slice(0, 6).join(', ')}
          {item.read.length > 6 ? '…' : ''}
        </div>
      )}
      {item.text ? <Markdown text={item.text} links /> : item.streaming ? <div className="ai-dots"><i /><i /><i /></div> : null}
      {item.did && item.did.length > 0 && (
        <ul className={'ai-did' + (item.undone ? ' undone' : '')}>
          {item.did.map((d, i) => (
            <li key={i} className={d.error ? 'err' : ''}>
              <Icon name={d.error ? 'info' : 'check'} size={12} /> {d.line}
            </li>
          ))}
        </ul>
      )}
      {item.error && (
        <p className="warn">
          {item.error}{' '}
          {/key|credit/i.test(item.error) && (
            <button className="link" onClick={() => openAISettings('key')}>
              Settings
            </button>
          )}
        </p>
      )}
      {!item.streaming && (
        <div className="ai-msg-tools">
          {item.text && (
            <button className="link" onClick={() => copyText(item.text).then((ok) => ok && toast('Copied', 'ok'))} title="Copy the answer">
              <Icon name="copy" size={12} />
            </button>
          )}
          {item.undoLabel && !item.undone && (
            <button className="link" onClick={() => undoTurn(item)} title="Take back what this answer changed">
              <Icon name="undo" size={12} /> Undo these changes
            </button>
          )}
          {item.undone && <small>Changes taken back</small>}
          {isLast && !busy && (
            <button className="link" onClick={retryChat} title="Ask again">
              <Icon name="redo" size={12} /> Retry
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** Who Claude plays: itself, or someone of a country (historian, diplomat, citizen…). */
function PersonaBar() {
  const persona = useChat((s) => s.persona);
  const doc = useWorld((s) => s.doc);
  const sel = useWorld((s) => s.selection.cid);
  if (!doc) return null;
  const cid = persona?.cid ?? (sel && doc.countries[sel] ? sel : '');
  const countries = Object.values(doc.countries).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div className={'ai-persona' + (persona ? ' on' : '')}>
      <span className="ai-persona-label">Talk to</span>
      <select
        value={persona ? persona.role : ''}
        onChange={(e) => {
          const role = e.target.value;
          if (!role) return setPersona(null);
          const c = cid || countries[0]?.cid;
          if (c) setPersona({ cid: c, role });
        }}
        title="Claude, or someone of a country, who answers with its views and its grudges"
      >
        <option value="">Claude</option>
        {ROLES.map((r) => (
          <option key={r.id} value={r.id}>
            a {r.label.toLowerCase()}
          </option>
        ))}
      </select>
      {persona && (
        <>
          <span className="ai-persona-label">of</span>
          <select value={persona.cid} onChange={(e) => setPersona({ ...persona, cid: e.target.value })}>
            {countries.map((c) => (
              <option key={c.cid} value={c.cid}>
                {c.name}
              </option>
            ))}
          </select>
        </>
      )}
    </div>
  );
}

function PictureChip() {
  const pic = useChat((s) => s.picture);
  if (!pic) return null;
  return (
    <div className="ai-ctx ai-pic">
      <img src={`data:image/jpeg;base64,${pic}`} alt="" />
      The map goes with your message
      <button className="link" onClick={() => void attachMapPicture(false)}>
        remove
      </button>
    </div>
  );
}

