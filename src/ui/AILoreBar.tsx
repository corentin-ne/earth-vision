// One-tap lore with Claude, under any lore field: write, expand, rewrite, shorten, make darker,
// add a legend, make the neighbours agree, or ask anything about it in the chat.
import { useState } from 'react';
import { useHasKey, openAISettings } from '../ai/settings';
import { aiLore, harmonise, HOWS, useLoreJobs } from '../ai/lore';
import { askInChat } from '../ai/chat';
import { targetName, type LoreTarget } from '../world/claudeLore';
import { useWorld } from '../world/store';
import { Icon } from './icons';

export function AILoreBar({ target, empty }: { target: LoreTarget; empty: boolean }) {
  const ok = useHasKey();
  const key = target.kind === 'country' ? `country:${target.cid}` : `${target.kind}:${target.id}`;
  const job = useLoreJobs((s) => s.jobs[key]);
  const [open, setOpen] = useState(false);
  const [wish, setWish] = useState('');
  const doc = useWorld((s) => s.doc);
  if (!doc) return null;
  if (!ok)
    return (
      <button className="link ai-lore-cta" onClick={() => openAISettings('key')} title="Add a Claude API key to write lore in one tap">
        <Icon name="sparkle" size={12} /> Write with Claude…
      </button>
    );
  if (job)
    return (
      <div className="ai-lore-bar busy">
        <span className="ai-dots">
          <i />
          <i />
          <i />
        </span>{' '}
        Claude: {job.toLowerCase()}…
      </div>
    );
  const hows = empty ? HOWS.filter((h) => h.id === 'write') : HOWS.filter((h) => h.id !== 'write');
  return (
    <div className={'ai-lore-bar' + (open ? ' open' : '')}>
      {empty ? (
        <button className="chip-btn primary" onClick={() => aiLore(target, 'write', wish)} title={HOWS[0].title}>
          <Icon name="sparkle" size={12} /> Write with Claude
        </button>
      ) : (
        <button className="chip-btn" onClick={() => setOpen(!open)} title="Claude: expand, rewrite, shorten…">
          <Icon name="sparkle" size={12} /> Claude
        </button>
      )}
      {(open || empty) && (
        <>
          {!empty &&
            hows.map((h) => (
              <button key={h.id} className="chip-btn" title={h.title} onClick={() => aiLore(target, h.id, wish)}>
                {h.label}
              </button>
            ))}
          {!empty && (
            <button className="chip-btn" title="Make every lore that shares history with this one agree with it" onClick={() => harmonise(target)}>
              <Icon name="link" size={12} /> Harmonise
            </button>
          )}
          <input
            className="ai-wish"
            value={wish}
            placeholder="Wish (optional): more about the navy…"
            onChange={(e) => setWish(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter' && wish.trim()) {
                askInChat(`About ${targetName(doc, target)} (${target.kind === 'country' ? target.cid : `${target.kind} #${target.id}`}): ${wish.trim()}`);
                setWish('');
              }
            }}
            title="Added to the request. Enter sends it to the chat instead."
          />
        </>
      )}
    </div>
  );
}
