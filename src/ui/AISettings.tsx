// Settings → Claude: the API key, the model, the prompt (edited part by part) and what was spent.
import { useMemo, useState } from 'react';
import { Window } from './Windows';
import { Icon } from './icons';
import { useAI, MODELS, costOf, resetUsage, updatePart, resetPart, resetAllParts, movePart, addPart, removePart, useHasKey } from '../ai/settings';
import { DEFAULT_PARTS, buildParts } from '../ai/prompt';
import { testKey, AIError } from '../ai/client';
import { useWorld, toast } from '../world/store';
import { languageName, sectionNames } from '../world/claudeLore';
import { loreLang } from '../ai/lang';
import { copyText } from '../world/lists';
import { fmtInt } from '../util';

export function AISettingsWindow() {
  const open = useAI((s) => s.settingsOpen);
  if (!open) return null;
  return <AISettings />;
}

function AISettings() {
  const tab = useAI((s) => s.settingsTab);
  const close = () => useAI.setState({ settingsOpen: false });
  const tabs: [typeof tab, string][] = [
    ['key', 'Claude & key'],
    ['prompt', 'Prompt'],
    ['usage', 'Usage'],
  ];
  return (
    <Window icon="tune" title="Settings" onClose={close} wide className="ai-settings">
      <div className="ai-tabs" role="tablist">
        {tabs.map(([id, label]) => (
          <button key={id} role="tab" className={tab === id ? 'on' : ''} onClick={() => useAI.setState({ settingsTab: id })}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'key' && <KeyTab />}
      {tab === 'prompt' && <PromptTab />}
      {tab === 'usage' && <UsageTab />}
    </Window>
  );
}

function KeyTab() {
  const key = useAI((s) => s.key);
  const model = useAI((s) => s.model);
  const maxTokens = useAI((s) => s.maxTokens);
  const ok = useHasKey();
  const [show, setShow] = useState(false);
  const [testing, setTesting] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const test = async () => {
    setTesting(true);
    setSaid(null);
    try {
      const t = await testKey();
      setSaid({ ok: true, text: `It works! Claude says: “${t}”` });
    } catch (e) {
      setSaid({ ok: false, text: e instanceof AIError ? e.message : String(e) });
    } finally {
      setTesting(false);
    }
  };
  return (
    <div className="ai-pane">
      <p className="hint">
        With your own key from the Claude Platform, Earth Vision talks to Claude directly: a chat beside the map that can write lore and change the world,
        one-tap lore buttons everywhere, and requests sent for you instead of copied. The key stays on this device only, never in a world file.
      </p>
      <label className="ai-field">
        <span>API key</span>
        <div className="ai-key">
          <input
            type={show ? 'text' : 'password'}
            value={key}
            placeholder="sk-ant-…"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => {
              useAI.setState({ key: e.target.value.trim() });
              setSaid(null);
            }}
            onKeyDown={(e) => e.stopPropagation()}
          />
          <button className="icon-btn" onClick={() => setShow(!show)} title={show ? 'Hide' : 'Show'}>
            <Icon name={show ? 'eyeOff' : 'eye'} size={16} />
          </button>
          {key && (
            <button className="icon-btn" onClick={() => useAI.setState({ key: '' })} title="Forget the key">
              <Icon name="trash" size={16} />
            </button>
          )}
        </div>
      </label>
      <div className="actions">
        <button className="btn primary" disabled={!ok || testing} onClick={test}>
          <Icon name={testing ? 'clock' : 'check'} size={15} /> {testing ? 'Testing…' : 'Test the key'}
        </button>
        <a className="btn ghost" href="https://console.anthropic.com/settings/keys" target="_blank" rel="noreferrer">
          Get a key
        </a>
      </div>
      {said && <p className={said.ok ? 'callout ok' : 'warn'}>{said.text}</p>}

      <h4>Model</h4>
      <div className="ai-models">
        {MODELS.map((m) => (
          <button key={m.id} className={'ai-model' + (model === m.id ? ' on' : '')} onClick={() => useAI.setState({ model: m.id })}>
            <strong>{m.name}</strong>
            <small>{m.sub}</small>
            <small className="price">
              ${m.inPerM} / ${m.outPerM} per million tokens in / out
            </small>
          </button>
        ))}
      </div>
      <label className="ai-field">
        <span>Longest answer</span>
        <select value={maxTokens} onChange={(e) => useAI.setState({ maxTokens: Number(e.target.value) })}>
          <option value={8000}>8,000 tokens (≈ 6 articles)</option>
          <option value={16000}>16,000 tokens (≈ 12 articles)</option>
          <option value={32000}>32,000 tokens (≈ 25 articles)</option>
          <option value={64000}>64,000 tokens (very long batches)</option>
        </select>
      </label>
      {ok && (
        <p className="hint">
          <Icon name="sparkle" size={12} /> Ready. Open the chat with <kbd>I</kbd> or the ✦ button at the top of the map.
        </p>
      )}
    </div>
  );
}

function PromptTab() {
  const parts = useAI((s) => s.parts);
  const doc = useWorld((s) => s.doc);
  const [open, setOpen] = useState<string | null>(null);
  const [preview, setPreview] = useState<'lore' | 'chat' | null>(null);
  const lang = loreLang();
  const vars = useMemo(
    () => ({ world: doc?.meta.title ?? 'My world', lang: languageName(lang), countries: doc ? Object.keys(doc.countries).length : 0, sections: sectionNames(lang).join(', ') }),
    [doc, lang],
  );
  const full = preview ? buildParts(parts, preview, vars) : '';
  return (
    <div className="ai-pane">
      <p className="hint">
        Every request to Claude starts with these parts, in this order. Change the tone, add your own rules (“always give a date”, “no magic”), switch a part off
        for a while. Placeholders: <code>{'{world}'}</code> <code>{'{lang}'}</code> <code>{'{countries}'}</code> <code>{'{sections}'}</code>. The answer format
        and the facts of the map are added by the app.
      </p>
      <div className="ai-parts">
        {parts.map((p, i) => {
          const def = DEFAULT_PARTS.find((d) => d.id === p.id);
          const edited = def && (def.text !== p.text || def.title !== p.title);
          return (
            <div key={p.id} className={'ai-part' + (p.on ? '' : ' off') + (open === p.id ? ' open' : '')}>
              <div className="ai-part-head">
                <label className="toggle" title={p.on ? 'In use' : 'Switched off'}>
                  <input type="checkbox" checked={p.on} onChange={(e) => updatePart(p.id, { on: e.target.checked })} />
                  <span className="switch" />
                </label>
                <button className="ai-part-title grow" onClick={() => setOpen(open === p.id ? null : p.id)}>
                  <strong>{p.title}</strong>
                  <span className="chip">{{ lore: 'lore', chat: 'chat', both: 'lore + chat' }[p.use]}</span>
                  {edited && <span className="chip field">edited</span>}
                  {!def && <span className="chip field">mine</span>}
                  <small>{p.text.replace(/\s+/g, ' ').slice(0, 90)}…</small>
                </button>
                <button className="icon-btn" disabled={i === 0} onClick={() => movePart(p.id, -1)} title="Move up">
                  <Icon name="chevron" size={14} style={{ transform: 'rotate(-90deg)' }} />
                </button>
                <button className="icon-btn" disabled={i === parts.length - 1} onClick={() => movePart(p.id, 1)} title="Move down">
                  <Icon name="chevronDown" size={14} />
                </button>
              </div>
              {open === p.id && (
                <div className="ai-part-body">
                  <div className="ai-part-row">
                    <input value={p.title} onChange={(e) => updatePart(p.id, { title: e.target.value })} onKeyDown={(e) => e.stopPropagation()} />
                    <select value={p.use} onChange={(e) => updatePart(p.id, { use: e.target.value as typeof p.use })}>
                      <option value="both">Lore and chat</option>
                      <option value="lore">Lore requests only</option>
                      <option value="chat">Chat only</option>
                    </select>
                  </div>
                  <textarea value={p.text} rows={Math.min(18, Math.max(5, p.text.split('\n').length + 2))} onChange={(e) => updatePart(p.id, { text: e.target.value })} onKeyDown={(e) => e.stopPropagation()} />
                  <div className="actions">
                    {def ? (
                      <button className="btn ghost" disabled={!edited} onClick={() => resetPart(p.id)}>
                        Back to the original
                      </button>
                    ) : (
                      <button className="btn ghost danger" onClick={() => removePart(p.id)}>
                        <Icon name="trash" size={14} /> Remove
                      </button>
                    )}
                    <small className="hint">{p.text.split(/\s+/).filter(Boolean).length} words</small>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="actions">
        <button className="btn" onClick={() => setOpen(addPart())}>
          <Icon name="plus" size={14} /> Add a part
        </button>
        <button className="btn ghost" onClick={() => setPreview(preview === 'lore' ? null : 'lore')}>
          <Icon name="eye" size={14} /> Lore prompt
        </button>
        <button className="btn ghost" onClick={() => setPreview(preview === 'chat' ? null : 'chat')}>
          <Icon name="eye" size={14} /> Chat prompt
        </button>
        <button
          className="btn ghost"
          onClick={() => {
            if (confirm('Put every part back as it was, and remove the parts you added?')) resetAllParts();
          }}
        >
          Reset all
        </button>
      </div>
      {preview && (
        <div className="ai-preview">
          <div className="actions">
            <strong className="grow">The {preview} prompt, as Claude reads it</strong>
            <button className="btn ghost" onClick={() => copyText(full).then((ok) => ok && toast('Copied', 'ok'))}>
              <Icon name="copy" size={14} /> Copy
            </button>
          </div>
          <pre>{full}</pre>
        </div>
      )}
    </div>
  );
}

function UsageTab() {
  const usage = useAI((s) => s.usage);
  const model = useAI((s) => s.model);
  const cost = costOf(usage, model);
  return (
    <div className="ai-pane">
      <div className="ai-usage">
        <div>
          <strong>{fmtInt(usage.calls)}</strong>
          <small>calls</small>
        </div>
        <div>
          <strong>{fmtInt(usage.input + usage.cacheRead + usage.cacheWrite)}</strong>
          <small>tokens read</small>
        </div>
        <div>
          <strong>{fmtInt(usage.output)}</strong>
          <small>tokens written</small>
        </div>
        <div>
          <strong>${cost.toFixed(2)}</strong>
          <small>about, at today's prices</small>
        </div>
      </div>
      <p className="hint">
        {fmtInt(usage.cacheRead)} tokens were read from the cache, at a tenth of the price: the long start of each request (the prompt and the world) is cached
        for a few minutes between calls. The real bill is on console.anthropic.com.
      </p>
      <div className="actions">
        <button className="btn ghost" onClick={resetUsage}>
          Reset the counter
        </button>
      </div>
    </div>
  );
}
