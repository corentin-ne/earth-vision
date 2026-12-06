// Proposals: changes someone (Claude, a friend, you earlier) suggests for the world, each with
// its reasons and what it would do to the map. Read them, preview them on the map, accept,
// refuse or leave them for later; accepted ones can be taken back. Everything is saved with
// the world and goes through undo / redo.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Proposal, ProposalBook, ProposalStatus } from '../types';
import { useWorld, select, toast } from '../world/store';
import { mapCtl } from '../map/controller';
import { previewProposal, keepPreview, dropPreview, acceptProposal, setProposalStatus, takeBack, canTakeBack, describeAction, placesOf, boundsOf, decisionsText, readProposals, lockOf, dependentsOf } from '../world/proposals';
import { copyText } from '../world/lists';
import { Icon } from './icons';
import { Window } from './Windows';
import { Markdown } from './Markdown';

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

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

export function ProposalsWindow() {
  const open = useWorld((s) => s.proposalsOpen);
  const preview = useWorld((s) => s.proposalPreview);
  if (open === null || preview) return null;
  return <Proposals at={open} onClose={() => useWorld.setState({ proposalsOpen: null })} />;
}

function Proposals({ at, onClose }: { at: string; onClose: () => void }) {
  const doc = useWorld((s) => s.doc)!;
  const book = doc.proposals;
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('open');
  const [part, setPart] = useState('');
  const go = (id: string) => useWorld.setState({ proposalsOpen: id });

  const list = useMemo(() => {
    if (!book) return [];
    const words = norm(q).split(/\s+/).filter(Boolean);
    return book.items.filter((p) => {
      if (part && p.id[0] !== part) return false;
      if (!matches(p, filter) && p.id !== at) return false;
      if (!words.length) return true;
      const hay = norm(`${p.id} ${p.title} ${p.group ?? ''} ${p.body}`);
      return words.every((w) => hay.includes(w));
    });
  }, [book, q, filter, part, at]);

  // The item shown stays in sight in the list.
  useEffect(() => {
    document.querySelector('.prop-items button.on')?.scrollIntoView({ block: 'nearest' });
  }, [at]);

  if (!book) return <EmptyBook onClose={onClose} />;
  const count = (f: Filter) => book.items.filter((p) => (!part || p.id[0] === part) && matches(p, f)).length;
  const done = book.items.filter((p) => p.status === 'accepted' || p.status === 'refused').length;
  const item = book.items.find((p) => p.id === at);
  // After a decision, the next one still to review in the list.
  const next = (from: string) => {
    const i = list.findIndex((p) => p.id === from);
    const after = useWorld.getState().doc?.proposals ?? book;
    return [...list.slice(i + 1), ...list.slice(0, Math.max(0, i))].find((p) => !p.status && p.id !== from && !lockOf(after, p))?.id ?? '';
  };
  let lastGroup: string | undefined;
  let lastPart = '';

  return (
    <Window icon="list" title={book.title} onClose={onClose} wide startFull className="encyclopedia proposals">
      <div className={'ency' + (at ? ' has-article' : '')}>
        <nav className="ency-list">
          <div className="prop-progress" title={`${done} of ${book.items.length} decided`}>
            <span style={{ width: `${(100 * done) / Math.max(1, book.items.length)}%` }} />
          </div>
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
              return [
                ...head,
                <button key={p.id} className={(at === p.id ? 'on' : '') + (!p.status && lockOf(book, p) ? ' locked' : '')} onClick={() => go(p.id)}>
                  {!p.status && lockOf(book, p) ? <Icon name="lock" size={11} /> : <span className={`prop-dot ${p.status ?? 'open'}`} />}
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
            <PartPage book={book} letter={at.slice(5)} go={go} />
          ) : item ? (
            <>
              <button className="link ency-back" onClick={() => go('')}>
                <Icon name="arrowLeft" size={14} /> All proposals
              </button>
              <ProposalPage key={item.id} book={book} p={item} onDecided={(id) => go(next(id) || id)} />
            </>
          ) : (
            <div className="ency-welcome">
              <Icon name="list" size={36} />
              <h2>{book.title}</h2>
              <p>
                {book.items.length} proposals · {count('open')} to review · {count('accepted')} accepted · {count('refused')} refused · {count('later')} for later
              </p>
              {book.intro && <Markdown text={book.intro} className="prop-intro" />}
              <p className="hint">
                Nothing changes on the map until you accept. A preview shows a change on the map; accepting keeps it, and every decision can be undone.
              </p>
            </div>
          )}
        </main>
      </div>
    </Window>
  );
}

function PartPage({ book, letter, go }: { book: ProposalBook; letter: string; go: (id: string) => void }) {
  const part = book.parts[letter];
  const items = book.items.filter((p) => p.id[0] === letter);
  return (
    <article className="ency-page">
      <header className="ency-head">
        <div className="grow">
          <h1>{part?.title ?? letter}</h1>
          <p className="ency-facts">
            {items.length} proposals · {items.filter((p) => !p.status).length} to review
          </p>
        </div>
      </header>
      {part?.intro ? <Markdown text={part.intro} /> : <p className="hint">No introduction.</p>}
      <div className="ency-actions">
        {items[0] && (
          <button className="btn" onClick={() => go(items.find((p) => !p.status)?.id ?? items[0].id)}>
            Start reviewing <Icon name="chevron" size={14} />
          </button>
        )}
      </div>
    </article>
  );
}

function ProposalPage({ book, p, onDecided }: { book: ProposalBook; p: Proposal; onDecided: (id: string) => void }) {
  const doc = useWorld((s) => s.doc)!;
  const [busy, setBusy] = useState(false);
  const places = useMemo(() => placesOf(book, p), [book, p]);
  const back = canTakeBack(p);
  const lock = lockOf(book, p);
  const deps = p.status === 'accepted' ? dependentsOf(book, p.id) : [];
  const goTo = (id: string) => useWorld.setState({ proposalsOpen: id });

  const show = () => {
    const b = boundsOf(book, p);
    if (b) mapCtl?.fitBounds(b, 5.5, { keepDetails: true });
    if (places.regions.length) select({ regions: places.regions, cid: places.countries[0] ?? null });
  };
  const run = async (what: () => Promise<string[]>, after?: () => void) => {
    setBusy(true);
    try {
      const problems = await what();
      if (problems.length) toast(`${problems.length} step${problems.length > 1 ? 's' : ''} could not be done: ${problems[0]}`, 'error');
      after?.();
    } finally {
      setBusy(false);
    }
  };
  const preview = () =>
    run(
      () => previewProposal(p.id),
      () => {
        const b = boundsOf(book, p);
        if (b) mapCtl?.fitBounds(b, 5.5, { keepDetails: true });
      },
    );
  const decide = (s: ProposalStatus | undefined) => {
    setProposalStatus(p.id, s);
    if (s) onDecided(p.id);
  };

  return (
    <article className="ency-page prop-page">
      <header className="prop-head">
        <div className="prop-badges">
          <span className="prop-tag">{p.id}</span>
          {p.group && <span className="prop-crumb">{p.group}</span>}
          {p.confidence && <span className={`prop-conf ${p.confidence}`}>{CONFIDENCE[p.confidence]}</span>}
          {p.status && <span className={`prop-status ${p.status}`}>{STATUS[p.status]}</span>}
        </div>
        <h1>{p.title}</h1>
      </header>

      {lock && (
        <p className="prop-lock">
          <Icon name="lock" size={14} />{' '}
          {lock.kind === 'needs' ? (
            <span>
              Unlocks when{' '}
              {lock.missing.map((n, i) => (
                <span key={n}>
                  {i > 0 && (i === lock.missing.length - 1 ? ' and ' : ', ')}
                  {n.split('|').map((x, j) => (
                    <span key={x}>
                      {j > 0 && ' or '}
                      <button className="link" onClick={() => goTo(x)}>
                        {x}
                      </button>
                    </span>
                  ))}
                </span>
              ))}{' '}
              {lock.missing.length > 1 || lock.missing[0].includes('|') ? 'are' : 'is'} accepted.
            </span>
          ) : (
            <span>
              <button className="link" onClick={() => goTo(lock.taken)}>
                {lock.taken}
              </button>{' '}
              is accepted instead: take it back to choose this one.
            </span>
          )}
        </p>
      )}
      {deps.length > 0 && (
        <p className="prop-lock">
          <Icon name="link" size={14} /> {deps.join(', ')} need{deps.length > 1 ? '' : 's'} this one: take {deps.length > 1 ? 'them' : 'it'} back before this one.
        </p>
      )}
      <div className="prop-buttons">
        {p.status === 'accepted' ? (
          <>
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
            {places.countries.length > 0 && (
              <button
                className="btn ghost"
                onClick={() =>
                  useWorld.setState({
                    claudeFor: { cids: places.countries, change: `${p.id} — ${p.title}\n\n${p.body}`.slice(0, 6000) },
                  })
                }
                title="Ask Claude to rewrite the lore of the countries this change touched"
              >
                <Icon name="sparkle" size={14} /> Update their lore
              </button>
            )}
          </>
        ) : (
          <>
            {p.actions.length > 0 && (
              <button className="btn ghost" disabled={busy || !!lock} onClick={preview} title="Show the change on the map, to keep it or go back">
                <Icon name="eye" size={14} /> Preview on the map
              </button>
            )}
            <button className="btn primary" disabled={busy || !!lock} onClick={() => run(() => acceptProposal(p.id), () => onDecided(p.id))}>
              <Icon name="check" size={14} /> Accept
            </button>
            {p.status !== 'later' && (
              <button className="btn ghost" disabled={busy} onClick={() => decide('later')}>
                <Icon name="clock" size={14} /> Later
              </button>
            )}
            {p.status !== 'refused' && (
              <button className="btn ghost" disabled={busy} onClick={() => decide('refused')}>
                <Icon name="x" size={14} /> Refuse
              </button>
            )}
            {p.status && (
              <button className="btn ghost" disabled={busy} onClick={() => decide(undefined)}>
                Review again
              </button>
            )}
          </>
        )}
        {(places.regions.length > 0 || places.countries.length > 0) && (
          <button className="btn ghost" onClick={show} title="Show the places on the map">
            <Icon name="target" size={14} /> Where
          </button>
        )}
      </div>

      {p.body ? <Markdown text={p.body} /> : <p className="hint">No description.</p>}

      {p.actions.length > 0 && (
        <details className="prop-actions" open={p.actions.length <= 8}>
          <summary>
            What it does on the map <small>{p.actions.length} step{p.actions.length > 1 ? 's' : ''}</small>
          </summary>
          <ol>
            {p.actions.map((a, i) => (
              <li key={i} title={a}>
                {describeAction(doc, book, a)}
              </li>
            ))}
          </ol>
        </details>
      )}
      {p.built && <p className="hint">Applied when the world was made.</p>}
    </article>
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

/** On the map while a proposal is previewed: keep it or go back. */
export function ProposalPreviewBar() {
  const pv = useWorld((s) => s.proposalPreview);
  const book = useWorld((s) => s.doc?.proposals);
  const past = useWorld((s) => s.past);
  const p = pv && book?.items.find((x) => x.id === pv.id);
  // An undo during the preview ends it.
  useEffect(() => {
    if (pv?.group && past[past.length - 1]?.group !== pv.group) useWorld.setState({ proposalPreview: null, proposalsOpen: pv.id });
  }, [pv, past]);
  if (!pv || !p) return null;
  return (
    <div className="prop-bar glass">
      <div className="grow">
        <small>Preview · {p.id}</small>
        <strong>{p.title}</strong>
        {pv.problems.length > 0 && (
          <small className="prop-bar-warn" title={pv.problems.join('\n')}>
            {pv.problems.length} step{pv.problems.length > 1 ? 's' : ''} could not be done
          </small>
        )}
        {!pv.group && <small className="prop-bar-warn">This changes nothing on the map</small>}
      </div>
      <button
        className="btn primary"
        onClick={() => {
          keepPreview();
          useWorld.setState({ proposalsOpen: p.id });
        }}
      >
        <Icon name="check" size={14} /> Accept
      </button>
      <button
        className="btn ghost"
        onClick={async () => {
          await dropPreview();
          useWorld.setState({ proposalsOpen: p.id });
        }}
      >
        <Icon name="undo" size={14} /> Go back
      </button>
    </div>
  );
}
