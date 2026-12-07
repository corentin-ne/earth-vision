// Lore helpers that know the real Earth and talk to Claude: what the map knows about a country,
// where a region lies in the real world, the world's premise, and the round trip with Claude —
// the app writes a request with everything the map knows, Claude answers in blocks, the answer
// is pasted back and becomes lore and details in one undo step.
import { useEffect, useMemo, useState } from 'react';
import type { Region } from '../types';
import { useWorld, engine, commit, toast } from '../world/store';
import { loadEarthIndex, overRealEarth, realCountryName, realSharesOf, type EarthIndex } from '../world/origins';
import { cityOwnersOf, countryFacts, listNames, regionLabel, type Ctx } from '../world/dossier';
import {
  batchTargets,
  languageName,
  lorePrompt,
  missingTargets,
  neighbourOrder,
  parseLoreAnswer,
  planLore,
  targetKey,
  targetName,
  type LoreTarget,
  type MergeMode,
} from '../world/claudeLore';
import { iso2, loadIso2 } from '../world/flags';
import { copyText } from '../world/lists';
import { Section } from './common';
import { Icon } from './icons';
import { Window } from './Windows';
import { useHasKey, openAISettings, useAI } from '../ai/settings';
import { sendLoreRequest } from '../ai/lore';
import { askInChat } from '../ai/chat';
import { AIError } from '../ai/client';
import { useRef } from 'react';
import { LoreField } from './Lore';
import { fmtArea, fmtCompact, fmtInt } from '../util';

// ── The real Earth ───────────────────────────────────────────────────────────

let earthIx: EarthIndex | null = null;

/** The index of the real Earth's divisions, once loaded (it ships with the app, ~2 MB). */
export function useEarthIndex(): EarthIndex | null {
  const [ix, setIx] = useState(earthIx);
  useEffect(() => {
    if (earthIx) return;
    let live = true;
    Promise.all([loadEarthIndex(), loadIso2()]).then(
      ([e]) => {
        earthIx = e;
        if (live) setIx(e);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);
  return ix;
}

const overMemo = new WeakMap<object, boolean>();

/** The index, when this world is drawn over the real Earth (null for invented worlds). */
export function useRealEarth(): EarthIndex | null {
  const ix = useEarthIndex();
  const doc = useWorld((s) => s.doc);
  if (!ix || !doc) return null;
  let over = overMemo.get(doc.regions);
  if (over === undefined) overMemo.set(doc.regions, (over = overRealEarth(ix, doc)));
  return over ? ix : null;
}

// ── Language of the lore ─────────────────────────────────────────────────────

export { LORE_LANGS, loreLang } from '../ai/lang';
import { LORE_LANGS, loreLang, setLoreLang } from '../ai/lang';

/** Everything the facts need, from the world as it is now. */
export function makeCtx(earth: EarthIndex | null, lang: string): Ctx {
  const { doc, geoms } = useWorld.getState();
  return { doc: doc!, geoms, engine, earth, lang, iso2, owners: cityOwnersOf(doc!, geoms) };
}

export function openClaude(cid?: string) {
  useWorld.setState({ claudeFor: cid ? { cid } : {} });
}

// ── What the map knows ───────────────────────────────────────────────────────

/** A country's facts as the map has them: real-world origin, land held by others, borders. */
export function CountryFactsCard({ cid }: { cid: string }) {
  const doc = useWorld((s) => s.doc)!;
  const earth = useRealEarth();
  const [open, setOpen] = useState(false);
  const lang = loreLang();
  const f = useMemo(() => (open ? countryFacts(makeCtx(earth, lang), cid) : null), [open, doc, cid, earth, lang]);
  const ctx = useMemo(() => (f ? makeCtx(earth, lang) : null), [f, earth, lang]);
  return (
    <details className="facts-card" open={open} onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary>
        <Icon name="globe" size={14} /> What the map knows
        <small>real places, borders, what changed hands</small>
      </summary>
      {f && ctx && (
        <div className="facts-body">
          <p className="facts-line">
            {[f.capital ? `Capital ${f.capital.name}` : 'No capital', fmtArea(f.area), f.pop != null ? `${fmtCompact(f.pop)} people` : null, `${f.regions.length} regions`, f.coastKm > 1 ? `${fmtInt(f.coastKm)} km of coast or shore` : null]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {f.real.length > 0 && (
            <>
              <h5>In the real world</h5>
              <ul>
                {f.real.map((s) => (
                  <li key={s.code || 'sea'}>
                    <strong>{s.code ? s.country : 'Raised from the sea'}</strong> <span className="pct">{s.share >= 0.01 ? `${Math.round(s.share * 100)}%` : '<1%'}</span>
                    <span className="names">{listNames(s.regions.map((r) => regionLabel(ctx, r)), 10)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {f.counterpart && f.lost.length > 0 && (
            <>
              <h5>The real {f.counterpart.name}, held by others here</h5>
              <ul>
                {f.lost.map((l) => (
                  <li key={l.cid || 'none'}>
                    <strong>{l.cid ? l.name : 'Unclaimed'}</strong>
                    <span className="names">{listNames(l.regions.map((r) => regionLabel(ctx, r)), 10)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {f.neighbours.length > 0 && (
            <>
              <h5>Borders</h5>
              <ul>
                {f.neighbours.map((n) => (
                  <li key={n.cid || 'none'}>
                    <strong>{n.cid ? n.name : 'Unclaimed land'}</strong> <span className="pct">{fmtInt(n.km)} km</span>
                    <span className="names">
                      {listNames(n.ours.map((r) => regionLabel(ctx, r)), 6)} | {listNames(n.theirs.map((r) => regionLabel(ctx, r)), 6)}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
          {!earth && <p className="hint">This world is not drawn over the real Earth, so the map knows nothing of real places.</p>}
        </div>
      )}
    </details>
  );
}

/** "Real world: Rheinland-Pfalz (Germany) + Saarland (Germany)" under a region. */
export function RegionOrigin({ region }: { region: Region }) {
  const earth = useRealEarth();
  const geoms = useWorld((s) => s.geoms);
  if (!earth) return null;
  const shares = realSharesOf(earth, region, geoms[region.id]).filter((s, i) => i === 0 || s.share >= 0.15);
  const lang = loreLang();
  const text = shares.length
    ? shares.map((s) => `${s.name} (${realCountryName(earth, s.country, lang, iso2)}${shares.length > 1 ? ` ${Math.round(s.share * 100)}%` : ''})`).join(' + ')
    : 'land raised from the sea';
  return (
    <div className="hint" title="The real-world divisions this region lies over">
      <Icon name="globe" size={12} /> Real world: {text}
    </div>
  );
}

/** The world's premise: what every piece of lore (and Claude) must agree with. */
export function PremiseSection() {
  const bible = useWorld((s) => s.doc?.bible ?? '');
  return (
    <Section
      title="Premise of the world"
      right={
        <span className="row-gap">
          <PremiseAsk />
          <button className="link" onClick={() => openClaude()} title="Write lore with Claude">
            <Icon name="sparkle" size={13} /> Claude
          </button>
        </span>
      }
    >
      <LoreField
        value={bible}
        placeholder="What changed in history, and the rules this world follows (borders on rivers and crests, one people one state…). Claude follows it."
        onCommit={(v) => commit('Edit premise', { bible: v.trim() })}
      />
    </Section>
  );
}

function PremiseAsk() {
  const ok = useHasKey();
  const has = useWorld((s) => !!s.doc?.bible?.trim());
  if (!ok) return null;
  return (
    <button
      className="link"
      title="Let Claude write or improve the premise from the map"
      onClick={() =>
        askInChat(
          has
            ? 'Read the premise and the map, then improve the premise: keep its ideas, make it richer and more precise (point of divergence, key dates, the rules of this world, what is still open). Write it with write_lore (kind world, replace) and tell me what you changed.'
            : 'Read the map (list_countries, and get_country for the largest few), then write a premise for this world with write_lore (kind world): the point of divergence from our history, the key dates since, and the rules this world follows. Tell me the idea in a few lines.',
        )
      }
    >
      <Icon name="quill" size={13} /> {has ? 'Improve' : 'Write it'}
    </button>
  );
}

// ── Claude ───────────────────────────────────────────────────────────────────

type Scope = 'one' | 'neighbours' | 'regions' | 'cities' | 'missing' | 'all' | 'changed';

export function ClaudeWindow() {
  const open = useWorld((s) => s.claudeFor);
  if (!open) return null;
  return <ClaudeDialog start={open.cid} touched={open.cids} change={open.change} onClose={() => useWorld.setState({ claudeFor: null })} />;
}

function targetsFor(scope: Scope, start: string | undefined, earth: EarthIndex | null, lang: string, changed: string[] = []): LoreTarget[] {
  const ctx = makeCtx(earth, lang);
  const { doc } = ctx;
  const country = (cid: string): LoreTarget => ({ kind: 'country', cid });
  if (scope === 'changed') return changed.filter((cid) => doc.countries[cid]).map(country);
  if (start && doc.countries[start]) {
    if (scope === 'one') return [country(start)];
    if (scope === 'neighbours') {
      const f = countryFacts(ctx, start);
      return [start, ...(f?.neighbours.filter((n) => n.cid).map((n) => n.cid) ?? [])].map(country);
    }
    if (scope === 'regions')
      return Object.values(doc.regions)
        .filter((r) => r.cid === start)
        .sort((a, b) => b.area - a.area)
        .map((r) => ({ kind: 'region', id: r.id }));
    if (scope === 'cities') return (countryFacts(ctx, start)?.cities ?? []).map((c) => ({ kind: 'city', id: c.id }));
  }
  const cids = Object.values(doc.countries)
    .filter((c) => scope === 'all' || !c.notes?.trim())
    .map((c) => c.cid);
  return neighbourOrder(ctx, cids).map(country);
}

function ClaudeDialog({ start, touched, change, onClose }: { start?: string; touched?: string[]; change?: string; onClose: () => void }) {
  const doc = useWorld((s) => s.doc)!;
  const earth = useRealEarth();
  const startName = start ? doc.countries[start]?.name : undefined;
  const [lang, setLang] = useState(loreLang);
  const [scope, setScope] = useState<Scope>(touched?.length ? 'changed' : startName ? 'one' : 'missing');
  // After a change to the map, the articles are rewritten to agree with it.
  const [mode, setMode] = useState<MergeMode>(touched?.length ? 'replace' : 'keep');
  const [answer, setAnswer] = useState('');
  const [step, setStep] = useState(0);
  const [copied, setCopied] = useState(false);
  const [shown, setShown] = useState<string | null>(null);
  // Re-asks for what an answer left out, slotted in after the current request.
  const [extra, setExtra] = useState<{ at: number; batch: LoreTarget[] }[]>([]);

  // The order of the requests is fixed when the scope is chosen; each request is written when copied.
  const base = useMemo(() => batchTargets(targetsFor(scope, start, earth, lang, touched)), [scope, start, earth, touched]);
  const batches = useMemo(() => {
    const out = [...base];
    for (const e of [...extra].sort((a, b) => b.at - a.at)) out.splice(e.at, 0, e.batch);
    return out;
  }, [base, extra]);
  const batch = batches[step];
  const reset = () => {
    setStep(0);
    setExtra([]);
    setAnswer('');
    setCopied(false);
    setShown(null);
  };

  const plan = useMemo(() => {
    if (!answer.trim()) return null;
    const { blocks, ended } = parseLoreAnswer(answer, doc.settings.fields);
    const p = planLore(doc, blocks, mode);
    return { ...p, ended, blocks: blocks.length, missing: batch ? missingTargets(doc, batch, p) : [] };
  }, [answer, mode, doc, batch]);

  const copy = async () => {
    if (!batch) return;
    const text = requestFor(batch);
    const ok = await copyText(text);
    setCopied(ok);
    setShown(ok ? null : text);
    if (ok) toast('Request copied: paste it into Claude', 'ok');
  };

  const ok = useHasKey();
  const [sending, setSending] = useState<'one' | 'all' | null>(null);
  const [auto, setAuto] = useState<{ done: number; written: number } | null>(null);
  const stopRef = useRef<AbortController | null>(null);
  const requestFor = (b: LoreTarget[]) => lorePrompt(makeCtx(earth, lang), b, { lang, change: scope === 'changed' ? change : undefined, parts: useAI.getState().parts });
  const send = async () => {
    if (!batch) return;
    setSending('one');
    stopRef.current = new AbortController();
    try {
      const a = await sendLoreRequest(requestFor(batch), (all) => setAnswer(all), stopRef.current.signal);
      setAnswer(a);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') toast(e instanceof AIError ? e.message : String(e), 'error');
    } finally {
      setSending(null);
    }
  };
  /** Every request in turn, each answer written as it comes: walk away and come back to a written world. */
  const runAll = async () => {
    setSending('all');
    stopRef.current = new AbortController();
    const queue = batches.slice(step);
    let done = 0;
    let written = 0;
    setAuto({ done, written });
    try {
      while (queue.length) {
        const b = queue.shift()!;
        const a = await sendLoreRequest(requestFor(b), (all) => setAnswer(all), stopRef.current.signal);
        const now = useWorld.getState().doc!;
        const { blocks } = parseLoreAnswer(a, now.settings.fields);
        const p = planLore(now, blocks, mode);
        const n = p.changes.filter((c) => c.status !== 'unchanged').length;
        if (n) commit(`Lore from Claude (${n})`, p.patch);
        written += n;
        done++;
        // What the answer left out is asked again once.
        const miss = missingTargets(now, b, p);
        if (miss.length && miss.length < b.length) queue.unshift(miss);
        setAuto({ done, written });
        setStep((x) => x + 1);
        setAnswer('');
      }
      toast(`${written} articles written by Claude`, 'ok');
    } catch (e) {
      if ((e as Error).name !== 'AbortError') toast(e instanceof AIError ? e.message : String(e), 'error');
    } finally {
      setSending(null);
    }
  };

  const apply = () => {
    if (!plan) return;
    const n = plan.changes.filter((c) => c.status !== 'unchanged').length;
    if (n) commit(`Lore from Claude (${n})`, plan.patch);
    toast(n ? `${n} written` : 'Nothing new in that answer', n ? 'ok' : undefined);
    if (plan.missing.length) setExtra((x) => [...x, { at: step + 1, batch: plan.missing }]);
    setStep(step + 1);
    setAnswer('');
    setCopied(false);
    setShown(null);
  };

  const scopes: [Scope, string][] = [
    ...(touched?.length ? ([['changed', `The countries the change touched (${touched.length})`]] as [Scope, string][]) : []),
    ...(startName
      ? ([
          ['one', startName],
          ['neighbours', `${startName} and its neighbours`],
          ['regions', `The regions of ${startName}`],
          ['cities', `The cities of ${startName}`],
        ] as [Scope, string][])
      : []),
    ['missing', `Every country without lore (${Object.values(doc.countries).filter((c) => !c.notes?.trim()).length})`],
    ['all', `Every country (${Object.keys(doc.countries).length})`],
  ];
  const changed = plan?.changes.filter((c) => c.status !== 'unchanged') ?? [];

  return (
    <Window icon="sparkle" title="Write lore with Claude" onClose={onClose} wide className="claude-window">
      <p className="hint">
        Earth Vision writes a request with all the map knows — the real places under each country, its borders and what lies on each side, the land that
        changed hands, the premise of the world. Paste it into Claude, then paste Claude's answer back here.
      </p>
      <div className="claude-opts">
        <label>
          <span>Write about</span>
          <select
            value={scope}
            onChange={(e) => {
              setScope(e.target.value as Scope);
              reset();
            }}
          >
            {scopes.map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>In</span>
          <select
            value={lang}
            onChange={(e) => {
              setLang(e.target.value);
              setLoreLang(e.target.value);
            }}
          >
            {LORE_LANGS.map((l) => (
              <option key={l} value={l}>
                {languageName(l)}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Lore already written</span>
          <select value={mode} onChange={(e) => setMode(e.target.value as MergeMode)}>
            <option value="keep">Keep it, add what is missing</option>
            <option value="replace">Replace it</option>
          </select>
        </label>
      </div>
      {!doc.bible?.trim() && (
        <p className="callout">
          <Icon name="info" size={14} /> No premise yet: Claude will propose one in its first answer. You can change it in the World panel.
        </p>
      )}

      {!batch ? (
        <div className="claude-done">
          <Icon name="check" size={18} /> {batches.length ? 'All done.' : 'Nothing to write for that choice.'}
          {batches.length > 0 && (
            <button className="btn" onClick={reset}>
              Start again
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="claude-step">
            <div className="claude-step-head">
              <span className="num">1</span>
              <strong className="grow">
                Request {step + 1} of {batches.length}
              </strong>
              <small>{listNames(batch.map((t) => targetName(doc, t)), 8)}</small>
            </div>
            <div className="actions">
              <button className="btn primary" onClick={copy}>
                <Icon name={copied ? 'check' : 'copy'} size={15} /> {copied ? 'Copied' : 'Copy the request'}
              </button>
              <a className="btn ghost" href="https://claude.ai/new" target="_blank" rel="noreferrer">
                Open Claude
              </a>
              {ok ? (
                sending ? (
                  <button className="btn" onClick={() => stopRef.current?.abort()}>
                    <Icon name="pause" size={15} /> Stop
                  </button>
                ) : (
                  <>
                    <button className="btn primary" onClick={send} title="Send this request to Claude with your API key: the answer fills in below">
                      <Icon name="sparkle" size={15} /> Send to Claude
                    </button>
                    {batches.length - step > 1 && (
                      <button className="btn" onClick={runAll} title="Send every request in turn and write each answer as it comes">
                        <Icon name="play" size={15} /> Write all {batches.length - step}
                      </button>
                    )}
                  </>
                )
              ) : (
                <button className="btn ghost" onClick={() => openAISettings('key')} title="With your own API key, requests are sent for you">
                  <Icon name="sparkle" size={15} /> Use my API key
                </button>
              )}
              {step + 1 < batches.length && (
                <button className="btn ghost" onClick={() => setStep(step + 1)} title="Leave this one for later">
                  Skip
                </button>
              )}
            </div>
            {auto && sending === 'all' && (
              <p className="callout ok">
                <Icon name="clock" size={14} /> Writing request {step + 1} of {batches.length}… {auto.written} articles written so far.
              </p>
            )}
            {shown && <textarea className="claude-shown" readOnly value={shown} rows={6} onFocus={(e) => e.target.select()} />}
          </div>

          <div className="claude-step">
            <div className="claude-step-head">
              <span className="num">2</span>
              <strong className="grow">Claude's answer</strong>
            </div>
            <textarea
              className="claude-answer"
              rows={6}
              placeholder="Paste Claude's whole answer here (the code block with === COUNTRY … === END)"
              value={answer}
              onChange={(e) => setAnswer(e.target.value)}
              onKeyDown={(e) => e.stopPropagation()}
            />
            {plan && (
              <div className="claude-preview">
                {plan.changes.map((c) => (
                  <div key={c.target.kind === 'world' ? 'world' : targetKey(c.target)} className={'claude-change ' + c.status}>
                    <strong>{c.name}</strong>
                    <span className="chip">{{ new: 'new', added: 'added to', replaced: 'replaced', unchanged: 'unchanged' }[c.status]}</span>
                    {c.fields.map((x) => (
                      <span key={x.key} className="chip field">
                        {x.key}: {x.after}
                      </span>
                    ))}
                    <small>{c.after.replace(/^#+\s*/gm, '').replace(/\s+/g, ' ').slice(0, 160)}…</small>
                  </div>
                ))}
                {!plan.blocks && <p className="hint">No blocks found yet: paste the whole answer, from "=== " to "=== END".</p>}
                {plan.cut && <p className="warn">The answer stops in the middle of {plan.cut}: that part is left out and will be asked again.</p>}
                {plan.unknown.length > 0 && <p className="warn">Not in this world, left out: {plan.unknown.join(', ')}</p>}
                {plan.missing.length > 0 && <p className="hint">Not answered, asked again in the next request: {listNames(plan.missing.map((t) => targetName(doc, t)), 8)}</p>}
              </div>
            )}
            <div className="actions">
              <button className="btn primary" disabled={!plan || !plan.changes.length} onClick={apply}>
                <Icon name="check" size={15} /> {changed.length ? `Write ${changed.length}` : 'Write'}
                {step + 1 < batches.length || plan?.missing.length ? ' and go on' : ''}
              </button>
              <small className="hint">One undo puts it all back.</small>
            </div>
          </div>
        </>
      )}
    </Window>
  );
}
