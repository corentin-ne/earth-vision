// Proposals: changes someone (Claude, a friend, you earlier) suggests for the world, each with
// its reasons and what it would do to the map. They are reviewed one card at a time over the
// map: each card shows its change on the map straight away (before / after), and is accepted,
// refused or left for later with a button or a swipe. The list window finds any of them.
// Everything is saved with the world and goes through undo / redo.
import { useEffect, useMemo, useRef, useState, type ReactNode, type PointerEvent as RPointerEvent } from 'react';
import type { Proposal, ProposalBook, ProposalStatus } from '../types';
import { useWorld, toast, undo } from '../world/store';
import { mapCtl } from '../map/controller';
import {
  previewProposal,
  previewBefore,
  keepPreview,
  dropPreview,
  acceptProposal,
  setProposalStatus,
  takeBack,
  canTakeBack,
  describeAction,
  placesOf,
  changeBounds,
  decisionsText,
  readProposals,
  lockOf,
  dependentsOf,
  planFor,
} from '../world/proposals';
import { copyText } from '../world/lists';
import { Icon } from './icons';
import { Window } from './Windows';
import { Markdown } from './Markdown';

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const get = () => useWorld.getState();
const tick = () => new Promise((r) => setTimeout(r, 0));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Filter = 'open' | 'later' | 'accepted' | 'refused' | 'all';
const FILTERS: [Filter, string][] = [
  ['open', 'To review'],
  ['later', 'Later'],
  ['accepted', 'Accepted'],
  ['refused', 'Refused'],
  ['all', 'All'],
];
const matches = (p: Proposal, f: Filter) => (f === 'all' ? true : f === 'open' ? !p.status : p.status === f);
const CONFIDENCE: Record<NonNullable<Proposal['confidence']>, string> = { high: 'Sure', medium: 'Likely', low: 'Unsure' };
const STATUS: Record<ProposalStatus, string> = { accepted: 'Accepted', refused: 'Refused', later: 'Later' };

export function openProposals(id = '') {
  useWorld.setState({ proposalsOpen: id });
}

/** Still to review, and possible: not a variant of one already chosen, not needing only refused items. */
function reviewable(book: ProposalBook, p: Proposal) {
  return !p.status && lockOf(book, p)?.kind !== 'variant' && !planFor(book, p).blocked;
}

/** The next item to review after `from` (book order, going round), or null. */
function nextAfter(book: ProposalBook, from: string): string | null {
  const i = book.items.findIndex((p) => p.id === from);
  const order = [...book.items.slice(i + 1), ...book.items.slice(0, Math.max(0, i))];
  return order.find((p) => p.id !== from && reviewable(book, p))?.id ?? null;
}

/** Map work (previews, decisions) one at a time: a quick tap must not start a preview over another. */
let chain: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.catch(() => undefined);
  return run;
}

export function ProposalsWindow() {
  const open = useWorld((s) => s.proposalsOpen);
  const isItem = useWorld((s) => !!s.proposalsOpen && !!s.doc?.proposals?.items.some((p) => p.id === s.proposalsOpen));
  if (open === null) return null;
  if (isItem) return <ProposalDeck id={open} />;
  return <Proposals at={open} onClose={() => useWorld.setState({ proposalsOpen: null })} />;
}

// ── The list ─────────────────────────────────────────────────────────────────

function Proposals({ at, onClose }: { at: string; onClose: () => void }) {
  const doc = useWorld((s) => s.doc)!;
  const book = doc.proposals;
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('open');
  const [part, setPart] = useState('');
  const go = (id: string) => useWorld.setState({ proposalsOpen: id });

  // A preview left by the review card goes when the list opens.
  useEffect(() => {
    void serial(dropPreview);
  }, []);

  const list = useMemo(() => {
    if (!book) return [];
    const words = norm(q).split(/\s+/).filter(Boolean);
    return book.items.filter((p) => {
      if (part && p.id[0] !== part) return false;
      if (!matches(p, filter)) return false;
      if (!words.length) return true;
      const hay = norm(`${p.id} ${p.title} ${p.group ?? ''} ${p.body}`);
      return words.every((w) => hay.includes(w));
    });
  }, [book, q, filter, part]);

  if (!book) return <EmptyBook onClose={onClose} />;
  const count = (f: Filter) => book.items.filter((p) => (!part || p.id[0] === part) && matches(p, f)).length;
  const done = book.items.filter((p) => p.status === 'accepted' || p.status === 'refused').length;
  const first = (letter?: string) => book.items.find((p) => (!letter || p.id[0] === letter) && reviewable(book, p))?.id;
  let lastGroup: string | undefined;
  let lastPart = '';

  return (
    <Window icon="list" title={book.title} onClose={onClose} wide startFull className="encyclopedia proposals">
      <div className={'ency' + (at ? ' has-article' : '')}>
        <nav className="ency-list">
          <div className="prop-progress" title={`${done} of ${book.items.length} decided`}>
            <span style={{ width: `${(100 * done) / Math.max(1, book.items.length)}%` }} />
          </div>
          {first() && (
            <button className="btn primary prop-start" onClick={() => go(first()!)}>
              <Icon name="play" size={14} /> Review on the map
            </button>
          )}
          <div className="search-mini">
            <Icon name="search" size={14} />
            <input placeholder="Find a proposal" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.stopPropagation()} />
          </div>
          <div className="ency-filters">
            {FILTERS.map(([f, label]) => (
              <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>
                {label} {count(f)}
              </button>
            ))}
          </div>
          {Object.keys(book.parts).length > 1 && (
            <select className="prop-part" value={part} onChange={(e) => setPart(e.target.value)}>
              <option value="">Every part</option>
              {Object.entries(book.parts).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.title}
                </option>
              ))}
            </select>
          )}
          <div className="ency-items prop-items">
            {list.map((p) => {
              const head: ReactNode[] = [];
              if (p.id[0] !== lastPart) {
                lastPart = p.id[0];
                lastGroup = undefined;
                head.push(
                  <button key={`part-${lastPart}`} className={'prop-part-head' + (at === `part:${lastPart}` ? ' on' : '')} onClick={() => go(`part:${p.id[0]}`)}>
                    {book.parts[lastPart]?.title ?? lastPart}
                  </button>,
                );
              }
              if (p.group && p.group !== lastGroup) {
                lastGroup = p.group;
                head.push(
                  <small key={`g-${p.id}`} className="prop-group">
                    {p.group}
                  </small>,
                );
              }
              const locked = !p.status && lockOf(book, p);
              return [
                ...head,
                <button key={p.id} className={locked ? 'locked' : ''} onClick={() => go(p.id)}>
                  {locked ? <Icon name="lock" size={11} /> : <span className={`prop-dot ${p.status ?? 'open'}`} />}
                  <span className="prop-id">{p.id}</span>
                  <span className="grow">{p.title}</span>
                </button>,
              ];
            })}
            {!list.length && <p className="hint">Nothing here.</p>}
          </div>
          <div className="prop-foot">
            <button
              className="btn ghost"
              onClick={async () => {
                const ok = await copyText(decisionsText(book));
                toast(ok ? 'Decisions copied: paste them to whoever wrote the proposals' : 'Could not copy', ok ? 'ok' : 'error');
              }}
              title="Copy the list of what you accepted, refused and left for later"
            >
              <Icon name="copy" size={14} /> Copy my decisions
            </button>
          </div>
        </nav>
        <main className="ency-article">
          {at.startsWith('part:') ? (
            <PartPage book={book} letter={at.slice(5)} go={go} start={first(at.slice(5))} />
          ) : (
            <div className="ency-welcome">
              <Icon name="list" size={36} />
              <h2>{book.title}</h2>
              <p>
                {book.items.length} proposals · {count('open')} to review · {count('accepted')} accepted · {count('refused')} refused · {count('later')} for later
              </p>
              {first() && (
                <div className="ency-actions">
                  <button className="btn primary" onClick={() => go(first()!)}>
                    <Icon name="play" size={14} /> Review on the map
                  </button>
                </div>
              )}
              {book.intro && <Markdown text={book.intro} className="prop-intro" />}
              <p className="hint">
                Each proposal shows its change on the map as you get to it. Swipe right or tap ✓ to accept, swipe left or tap ✕ to refuse. Every decision can be undone.
              </p>
            </div>
          )}
        </main>
      </div>
    </Window>
  );
}

function PartPage({ book, letter, go, start }: { book: ProposalBook; letter: string; go: (id: string) => void; start?: string }) {
  const part = book.parts[letter];
  const items = book.items.filter((p) => p.id[0] === letter);
  return (
    <article className="ency-page">
      <button className="link ency-back" onClick={() => go('')}>
        <Icon name="arrowLeft" size={14} /> All proposals
      </button>
      <header className="ency-head">
        <div className="grow">
          <h1>{part?.title ?? letter}</h1>
          <p className="ency-facts">
            {items.length} proposals · {items.filter((p) => !p.status).length} to review
          </p>
        </div>
      </header>
      {start && (
        <div className="ency-actions">
          <button className="btn primary" onClick={() => go(start)}>
            <Icon name="play" size={14} /> Review this part on the map
          </button>
        </div>
      )}
      {part?.intro ? <Markdown text={part.intro} /> : <p className="hint">No introduction.</p>}
    </article>
  );
}

// ── The review card, over the map ────────────────────────────────────────────

type Leaving = 'accept' | 'refuse' | 'later' | null;

/** The first paragraph of an item's text, for the card; the rest is behind "More". */
function summaryOf(body: string): { head: string; more: boolean } {
  const blocks = body.trim().split(/\n\s*\n/);
  const head = blocks[0] ?? '';
  return { head, more: blocks.length > 1 || head.length > 320 };
}

function ProposalDeck({ id }: { id: string }) {
  const book = useWorld((s) => s.doc?.proposals)!;
  const pv = useWorld((s) => s.proposalPreview);
  const past = useWorld((s) => s.past);
  const p = book.items.find((x) => x.id === id)!;
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState<Leaving>(null);
  const [more, setMore] = useState(false);
  const [dx, setDx] = useState(0);
  const [done, setDone] = useState<{ part: string; next: string | null } | null>(null);
  const deck = useRef<HTMLDivElement>(null);
  // Decisions made on this card, to undo: the item, and how deep the undo stack was before it.
  const history = useRef<{ id: string; depth: number }[]>([]);
  const go = (to: string) => useWorld.setState({ proposalsOpen: to });

  const accepted = p.status === 'accepted';
  const plan = useMemo(() => planFor(book, p), [book, p]);
  const deps = accepted ? dependentsOf(book, p.id) : [];
  const back = canTakeBack(p);
  const showing = pv?.id === id;

  const frame = (x: Proposal) => {
    const b = changeBounds(get().doc!.proposals!, x);
    const h = deck.current?.offsetHeight ?? 0;
    if (b) mapCtl?.fitBounds(b, 7, { keepDetails: true, top: 80, bottom: h + 8 });
  };

  // Each card shows its change on the map as soon as it is there.
  useEffect(() => {
    let alive = true;
    setMore(false);
    setDx(0);
    setLoading(true);
    void serial(async () => {
      if (!alive) return;
      const x = get().doc?.proposals?.items.find((y) => y.id === id);
      if (!x) return;
      if (x.status === 'accepted' || !x.actions.length || planFor(get().doc!.proposals!, x).blocked) await dropPreview();
      else if (get().proposalPreview?.id !== id) await previewProposal(id);
      if (alive) frame(x);
    }).finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, accepted]);

  // An undo from the toolbar during the preview ends it.
  useEffect(() => {
    if (pv?.group && !pv.before && past[past.length - 1]?.group !== pv.group) useWorld.setState({ proposalPreview: null });
  }, [pv, past]);

  const close = (to: string | null) => {
    void serial(dropPreview).then(() => useWorld.setState({ proposalsOpen: to }));
  };

  const advance = (from: string) => {
    const b = get().doc!.proposals!;
    const next = nextAfter(b, from);
    const part = from[0];
    const leftInPart = b.items.some((x) => x.id[0] === part && reviewable(b, x));
    setLeaving(null);
    setBusy(false);
    if (!next || (!leftInPart && next[0] !== part)) {
      void serial(dropPreview);
      setDone({ part, next });
    } else go(next);
  };

  const decide = async (kind: Exclude<Leaving, null>) => {
    if (busy || (kind === 'accept' && plan.blocked)) return;
    setBusy(true);
    setLeaving(kind);
    let depth = 0;
    const work = serial(async () => {
      // A decision can take several undo steps (a swap, what an item needs): all of them go back together.
      const cur = get().proposalPreview;
      const pending = cur?.group && !cur.before && get().past[get().past.length - 1]?.group === cur.group ? 1 : 0;
      depth = get().past.length - pending;
      if (kind === 'accept') {
        const cur = get().proposalPreview;
        let problems: string[];
        if (cur?.id === id && !cur.needs?.length && !cur.swap) {
          problems = cur.problems;
          keepPreview();
          await tick();
        } else problems = await acceptProposal(id);
        if (problems.length) toast(`${problems.length} step${problems.length > 1 ? 's' : ''} could not be done: ${problems[0]}`, 'error');
      } else {
        await dropPreview();
        setProposalStatus(id, kind === 'refuse' ? 'refused' : 'later');
      }
    });
    await Promise.all([work, sleep(260)]);
    history.current.push({ id, depth });
    advance(id);
  };

  // Back one decision: the preview of the card shown goes first, then the decision is undone.
  const undoLast = () => {
    const last = history.current.pop();
    if (!last || busy) return;
    setDone(null);
    void serial(async () => {
      await dropPreview();
      for (let i = 0; i < 20 && get().past.length > last.depth; i++) undo();
    }).then(() => go(last.id));
  };

  const skip = (dir: 1 | -1) => {
    const b = get().doc!.proposals!;
    const items = dir === 1 ? b.items : [...b.items].reverse();
    const i = items.findIndex((x) => x.id === id);
    const order = [...items.slice(i + 1), ...items.slice(0, i)];
    const to = order.find((x) => reviewable(b, x)) ?? order[0];
    if (to) go(to.id);
  };

  // Keys: → accept, ← refuse, ↓ later, space before / after, Esc back to the list.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest?.('input, textarea, select, [contenteditable]')) return;
      const k = e.key;
      const act = () => {
        e.preventDefault();
        e.stopPropagation();
      };
      if (k === 'Escape') {
        act();
        close('');
      } else if (done) return;
      else if (k === 'ArrowRight' && !accepted) (act(), void decide('accept'));
      else if (k === 'ArrowLeft' && !accepted) (act(), void decide('refuse'));
      else if (k === 'ArrowDown' && !accepted) (act(), void decide('later'));
      else if (k === ' ' && showing && pv?.group) (act(), previewBefore(!pv.before));
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  // Swipe the card: right to accept, left to refuse.
  const drag = useRef<{ x: number; y: number; on: boolean } | null>(null);
  const onDown = (e: RPointerEvent) => {
    if (accepted || busy || (e.target as HTMLElement).closest('button, a, summary, input')) return;
    drag.current = { x: e.clientX, y: e.clientY, on: false };
  };
  const onMove = (e: RPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const mx = e.clientX - d.x;
    const my = e.clientY - d.y;
    if (!d.on) {
      if (Math.abs(my) > 12 && Math.abs(my) > Math.abs(mx)) return void (drag.current = null);
      if (Math.abs(mx) < 12) return;
      d.on = true;
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    }
    setDx(mx);
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d?.on) return;
    const w = Math.min(130, (deck.current?.offsetWidth ?? 400) / 3);
    if (dx > w && !plan.blocked) void decide('accept');
    else if (dx < -w) void decide('refuse');
    else setDx(0);
  };

  const inPart = book.items.filter((x) => x.id[0] === id[0]);
  const partDone = inPart.filter((x) => x.status === 'accepted' || x.status === 'refused').length;
  const tally = (s: ProposalStatus) => book.items.filter((x) => x.status === s).length;
  const partTitle = book.parts[id[0]]?.title ?? id[0];
  const { head, more: hasMore } = summaryOf(p.body ?? '');
  return (
    <div className="prop-deck" ref={deck}>
      <div className="deck-top glass">
        <button className="icon-btn" onClick={() => close('')} title="All proposals (Esc)">
          <Icon name="list" size={16} />
        </button>
        <div className="deck-part grow" title={`${partDone} of ${inPart.length} decided in this part`}>
          <small>{partTitle}</small>
          <div className="deck-meter">
            <span style={{ width: `${(100 * partDone) / Math.max(1, inPart.length)}%` }} />
          </div>
        </div>
        <span className="deck-tally" title="Accepted · refused · later, in all">
          <b className="ok">✓{tally('accepted')}</b>
          <b className="no">✕{tally('refused')}</b>
          <b className="later">◷{tally('later')}</b>
        </span>
        {history.current.length > 0 && (
          <button className="icon-btn" onClick={undoLast} title="Undo the last decision">
            <Icon name="undo" size={16} />
          </button>
        )}
        <button className="icon-btn" onClick={() => close(null)} title="Close">
          <Icon name="x" size={16} />
        </button>
      </div>

      {done ? (
        <PartDone book={book} part={done.part} next={done.next} onNext={(n) => (setDone(null), go(n))} onList={() => close('')} />
      ) : (
        <div
          key={id}
          className={'deck-card glass' + (leaving ? ` leaving-${leaving}` : '') + (dx ? ' dragging' : '')}
          style={dx && !leaving ? { transform: `translateX(${dx}px) rotate(${dx / 28}deg)` } : undefined}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
        >
          <span className="deck-stamp ok" aria-hidden style={{ opacity: leaving === 'accept' ? 1 : Math.max(0, dx / 110) }}>
            Accept
          </span>
          <span className="deck-stamp no" aria-hidden style={{ opacity: leaving === 'refuse' ? 1 : Math.max(0, -dx / 110) }}>
            Refuse
          </span>

          <div className="deck-chips">
            <span className="prop-tag">{p.id}</span>
            {p.confidence && <span className={`prop-conf ${p.confidence}`}>{CONFIDENCE[p.confidence]}</span>}
            {p.status && <span className={`prop-status ${p.status}`}>{STATUS[p.status]}</span>}
            {p.group && <span className="prop-crumb">{p.group}</span>}
          </div>
          <h2 className="deck-title">{p.title}</h2>

          <div className={'deck-body' + (more ? ' open' : '')}>
            {!accepted && plan.blocked && (
              <p className="prop-lock">
                <Icon name="lock" size={14} /> Cannot be accepted: {plan.blocked}.
              </p>
            )}
            {!accepted && !plan.blocked && (plan.swap || plan.needs.length > 0) && (
              <p className="prop-lock">
                <Icon name="link" size={14} />
                <span>
                  {plan.swap && (
                    <>
                      Replaces{' '}
                      <button className="link" onClick={() => go(plan.swap!)}>
                        {plan.swap}
                      </button>
                      , accepted now{plan.needs.length ? '. ' : '.'}
                    </>
                  )}
                  {plan.needs.length > 0 && (
                    <>
                      Comes with{' '}
                      {plan.needs.map((n, i) => (
                        <span key={n}>
                          {i > 0 && ', '}
                          <button className="link" onClick={() => go(n)}>
                            {n}
                          </button>
                        </span>
                      ))}
                      , which it needs.
                    </>
                  )}
                </span>
              </p>
            )}
            {deps.length > 0 && (
              <p className="prop-lock">
                <Icon name="link" size={14} /> {deps.join(', ')} need{deps.length > 1 ? '' : 's'} this one.
              </p>
            )}
            {more ? <Markdown text={p.body || ''} links /> : head ? <Markdown text={head} links /> : <p className="hint">No description.</p>}
            {more && p.actions.length > 0 && (
              <details className="prop-actions" open={p.actions.length <= 8}>
                <summary>
                  What it does on the map <small>{p.actions.length} step{p.actions.length > 1 ? 's' : ''}</small>
                </summary>
                <ol>
                  {p.actions.map((a, i) => (
                    <li key={i} title={a}>
                      {describeAction(get().doc!, book, a)}
                    </li>
                  ))}
                </ol>
              </details>
            )}
          </div>
          {(hasMore || p.actions.length > 0) && (
            <button className="link deck-more" onClick={() => setMore(!more)}>
              {more ? 'Less' : 'More'} <Icon name="chevronDown" size={12} />
            </button>
          )}

          <div className="deck-map">
            {loading ? (
              <span className="deck-status">
                <span className="deck-spin" /> Drawing it on the map…
              </span>
            ) : accepted ? (
              <span className="deck-status">On the map since you accepted it.</span>
            ) : showing && pv.group ? (
              <div className="deck-ab" role="group" aria-label="Before or after">
                <button className={pv.before ? 'on' : ''} onClick={() => previewBefore(true)}>
                  Before
                </button>
                <button className={!pv.before ? 'on' : ''} onClick={() => previewBefore(false)}>
                  After
                </button>
              </div>
            ) : showing ? (
              <span className="deck-status">Changes nothing on the map.</span>
            ) : null}
            {showing && pv.problems.length > 0 && !loading && (
              <span className="deck-status warn" title={pv.problems.join('\n')}>
                {pv.problems.length} step{pv.problems.length > 1 ? 's' : ''} could not be done
              </span>
            )}
            <button className="icon-btn" onClick={() => frame(p)} title="Show it on the map">
              <Icon name="target" size={16} />
            </button>
          </div>

          {accepted ? (
            <div className="deck-actions">
              <button className="deck-nav" onClick={() => skip(-1)} title="Previous">
                <Icon name="arrowLeft" size={18} />
              </button>
              <button
                className="btn ghost"
                disabled={back === 'no' || deps.length > 0}
                title={back === 'no' ? 'Accepted when the world was made: nothing to take back' : 'Put the map back as it was before this change'}
                onClick={() => {
                  if (back === 'changed' && !window.confirm('The places this change touched were edited since. Taking it back puts them back as they were before it, losing those edits. Go on?')) return;
                  takeBack(p.id);
                }}
              >
                <Icon name="undo" size={14} /> Take it back
              </button>
              {placesOf(book, p).countries.length > 0 && (
                <button
                  className="btn ghost"
                  onClick={() => useWorld.setState({ claudeFor: { cids: placesOf(book, p).countries, change: `${p.id} — ${p.title}\n\n${p.body}`.slice(0, 6000) } })}
                  title="Ask Claude to rewrite the lore of the countries this change touched"
                >
                  <Icon name="sparkle" size={14} /> Lore
                </button>
              )}
              <button className="deck-nav" onClick={() => skip(1)} title="Next">
                <Icon name="chevron" size={18} />
              </button>
            </div>
          ) : (
            <div className="deck-actions">
              <button className="deck-nav" onClick={() => skip(-1)} title="Previous">
                <Icon name="arrowLeft" size={18} />
              </button>
              <button className="deck-btn no" disabled={busy} onClick={() => decide('refuse')} title="Refuse (←)">
                <Icon name="x" size={24} />
                <small>Refuse</small>
              </button>
              <button className="deck-btn later" disabled={busy} onClick={() => decide('later')} title="Later (↓)">
                <Icon name="clock" size={20} />
                <small>Later</small>
              </button>
              <button className="deck-btn ok" disabled={busy || !!plan.blocked} onClick={() => decide('accept')} title="Accept (→)">
                <Icon name="check" size={28} />
                <small>{plan.swap ? 'Swap' : plan.needs.length ? `Accept +${plan.needs.length}` : 'Accept'}</small>
              </button>
              <button className="deck-nav" onClick={() => skip(1)} title="Skip">
                <Icon name="chevron" size={18} />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Shown when a part has nothing left to review. */
function PartDone({ book, part, next, onNext, onList }: { book: ProposalBook; part: string; next: string | null; onNext: (id: string) => void; onList: () => void }) {
  const all = !next;
  const items = all ? book.items : book.items.filter((x) => x.id[0] === part);
  const n = (s: ProposalStatus) => items.filter((x) => x.status === s).length;
  return (
    <div className="deck-card deck-done glass">
      <div className="deck-burst">
        {Array.from({ length: 14 }, (_, i) => (
          <i key={i} style={{ ['--a' as string]: `${(360 / 14) * i}deg`, ['--d' as string]: `${(i % 4) * 40}ms` }} />
        ))}
        <span className="deck-done-icon">
          <Icon name="check" size={34} />
        </span>
      </div>
      <h2 className="deck-title">{all ? 'Everything is reviewed' : `${book.parts[part]?.title ?? part}: done`}</h2>
      <p className="deck-done-stats">
        <b className="ok">{n('accepted')}</b> accepted · <b className="no">{n('refused')}</b> refused · <b className="later">{n('later')}</b> for later
      </p>
      <div className="deck-done-actions">
        {next && (
          <button className="btn primary" onClick={() => onNext(next)}>
            Next: {book.parts[next[0]]?.title ?? next[0]} <Icon name="chevron" size={14} />
          </button>
        )}
        <button className="btn ghost" onClick={onList}>
          <Icon name="list" size={14} /> All proposals
        </button>
      </div>
    </div>
  );
}

function EmptyBook({ onClose }: { onClose: () => void }) {
  const reports = useRef<HTMLInputElement>(null);
  return (
    <Window icon="list" title="Proposals" onClose={onClose}>
      <p className="hint">
        No proposals in this world. A set of proposals is a report (markdown: one heading per proposal, "### A-1 — Title") and a plan (one action per line, "[A-1]
        MOVE 12,13 -&gt; ABC"). Pick the report files and the plan together.
      </p>
      <input
        ref={reports}
        type="file"
        multiple
        accept=".md,.txt,text/*"
        hidden
        onChange={async (e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          const texts = await Promise.all(files.map(async (f) => ({ name: f.name, text: await f.text() })));
          const plans = texts.filter((t) => /^\s*\[[A-Z]-\d+[a-z]?\]\s/m.test(t.text) && !/^#{2,4}\s+[A-Z]-\d+/m.test(t.text));
          const mds = texts.filter((t) => !plans.includes(t));
          const book = readProposals('Proposals', mds.map((t) => t.text), plans.map((t) => t.text).join('\n'));
          if (!book.items.length) return toast('No proposals found in those files', 'error');
          const { commit } = await import('../world/store');
          commit('Add proposals', { proposals: book });
          toast(`${book.items.length} proposals added`, 'ok');
        }}
      />
      <div className="ency-actions">
        <button className="btn primary" onClick={() => reports.current?.click()}>
          <Icon name="upload" size={14} /> Add proposals…
        </button>
      </div>
    </Window>
  );
}
