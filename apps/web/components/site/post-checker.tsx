'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, RotateCcw } from 'lucide-react';
import { RULES } from '@builtiz/connectors/rules';
import { NetworkIcon } from '@/components/network-mark';
import { Button } from '@/components/ui/button';
import { CHECK_NETWORKS, EMPTY_CHECK, checkText, editVersion, exampleCheck, hasCheckWork, isCheckNetwork, restoreVersion, selectNetwork, undoRestore, versionText, type CheckState } from '@/lib/post-checker';
import { checkerEntryKey, readCheck, rememberCheck } from '@/lib/checker-return';
import { scenarios } from '@/lib/publishing-scenarios';
import { countToolUse } from '@/lib/site-analytics';
import { POST_CHECK_MAX } from '@/lib/site-tools';
import { TextLink } from './text-link';

const sourceClass = 'block w-full min-w-0 resize-y rounded-xl border border-input-edge/70 bg-card px-4 py-3 text-title leading-7 placeholder:text-muted-foreground';
const quiet = 'min-h-11 border-input-edge/60 text-lead font-semibold';
const number = (n: number) => n.toLocaleString('en-US');

function VersionPanel({ slot, state, ready, paidAvailable, onChange }: { slot: 0 | 1; paidAvailable: boolean; state: CheckState; ready: boolean; onChange: (change: (previous: CheckState) => CheckState) => void }) {
  const network = state.selected[slot];
  const name = RULES[network].name;
  const text = versionText(state, network);
  const result = checkText(network, text);
  const copyStatus = useRef({ attempts: 0, timer: null as ReturnType<typeof setTimeout> | null });
  const textarea = useRef<HTMLTextAreaElement>(null);
  const [feedback, setFeedback] = useState('');
  const id = `post-check-version-${slot + 1}`;
  const own = state.edits[network] !== undefined;
  const restored = state.restored[network] !== undefined;

  useEffect(() => {
    setFeedback('');
    const status = copyStatus.current;
    return () => {
      status.attempts++;
      if (status.timer) clearTimeout(status.timer);
    };
  }, [network, text]);

  async function copy() {
    const status = copyStatus.current;
    const attempt = ++status.attempts;
    try {
      await navigator.clipboard.writeText(text);
      if (attempt !== status.attempts) return;
      setFeedback('Copied');
    } catch {
      if (attempt !== status.attempts) return;
      textarea.current?.focus();
      textarea.current?.select();
      setFeedback('Copy the selected text.');
    }
    if (status.timer) clearTimeout(status.timer);
    status.timer = setTimeout(() => setFeedback(''), 4000);
  }

  const remaining = Math.abs(result.difference);
  const countLabel = `${number(remaining)} ${remaining === 1 ? 'character' : 'characters'} ${result.difference < 0 ? 'over' : 'left'}`;

  return (
    <section aria-label={`Check for ${name}`} className="min-w-0 rounded-panel bg-card p-5 shadow-card sm:p-6">
      <label htmlFor={`${id}-network`} className="text-body font-semibold text-ink-secondary">Network {slot + 1}</label>
      <div className="mt-2 flex items-center gap-3">
        <NetworkIcon network={network} className="size-6 shrink-0" />
        <select
          id={`${id}-network`}
          className="min-h-11 min-w-0 flex-1 rounded-xl border border-input-edge/70 bg-card px-3 text-title font-semibold"
          value={network}
          disabled={!ready}
          onChange={(event) => {
            const next = event.currentTarget.value;
            if (isCheckNetwork(next)) onChange((current) => selectNetwork(current, slot, next));
          }}
        >
          {CHECK_NETWORKS.map((choice) => <option key={choice} value={choice} disabled={state.selected[slot === 0 ? 1 : 0] === choice}>{RULES[choice].name}</option>)}
        </select>
      </div>
      <div className="mt-5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <label htmlFor={id} className="text-lead font-semibold">{name} version</label>
        <span className="text-body text-muted-foreground">{own ? 'Edited version' : 'Uses original'}</span>
      </div>
      <textarea
        ref={textarea}
        id={id}
        className={`mt-2 min-h-44 max-h-96 ${sourceClass}`}
        style={result.over ? { borderColor: 'var(--not-posted-foreground)' } : undefined}
        value={text}
        dir="auto"
        translate="no"
        disabled={!ready}
        maxLength={POST_CHECK_MAX}
        placeholder="Your post appears here."
        aria-describedby={`${id}-count`}
        onChange={(event) => {
          const updated = event.currentTarget.value;
          onChange((current) => editVersion(current, network, updated));
        }}
      />
      <div id={`${id}-count`} role="status" aria-atomic="true" className="mt-3 text-body">
        <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
          <span className="text-title font-semibold">{number(result.used)} of {number(result.limit)}</span>
          <span className={`font-semibold ${result.over ? 'text-not-posted-foreground' : 'text-ink-secondary'}`}>{countLabel}</span>
        </div>
        {result.byteOver ? <p className="mt-1 font-medium text-not-posted-foreground">Bluesky also limits bytes. Try removing some emoji or shortening your post.</p> : null}
        {result.note ? <p className="mt-1 text-muted-foreground">{result.note}</p> : null}
        {result.folded ? <p className="mt-1 text-muted-foreground">LinkedIn may fold longer posts behind “see more”.</p> : null}
      </div>
      <div className="text-body">
        {network === 'mastodon' ? <p className="mt-1 text-muted-foreground">Mastodon limits can differ by address. <TextLink href="/tools/mastodon-character-limit">Look up your limit.</TextLink></p> : null}
        {network === 'x' ? <p className="mt-1 text-muted-foreground">Some X accounts allow longer posts. Checking is free. Posting to X with Builtiz requires a <TextLink href="/pricing">paid plan</TextLink>.{paidAvailable ? null : " Paid plans aren’t available yet."}</p> : null}
        {network === 'telegram' ? <p className="mt-1 text-muted-foreground">Telegram image captions have a shorter limit of {number(RULES.telegram.images?.textMaxWithImages ?? 1024)} characters.</p> : null}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" className={quiet} disabled={!ready || !text.trim()} onClick={copy} aria-label={`Copy post for ${name}`}>
          {feedback === 'Copied' ? <Check aria-hidden /> : <Copy aria-hidden />} Copy post
        </Button>
        {own || restored ? (
          <Button
            type="button"
            variant="ghost"
            className="min-h-11 text-lead"
            aria-label={own ? `Restore original for ${name}` : `Undo restore for ${name}`}
            onClick={() => onChange((current) => own ? restoreVersion(current, network) : undoRestore(current, network))}
          >
            <RotateCcw aria-hidden /> {own ? 'Restore original' : 'Undo restore'}
          </Button>
        ) : null}
        {feedback ? <span role="status" className="text-body">{feedback}</span> : null}
      </div>
      <p className="mt-4 border-t border-input-edge/30 pt-3 text-body"><TextLink href={`/networks/${network}`}>{name} posting guide</TextLink></p>
    </section>
  );
}

export function PostChecker({ paidAvailable }: { paidAvailable: boolean }) {
  const [state, setState] = useState(EMPTY_CHECK);
  const [ready, setReady] = useState(false);
  const source = useRef<HTMLTextAreaElement>(null);
  const touched = useRef(false);
  const current = useRef(EMPTY_CHECK);
  const entry = useRef<string | null>(null);

  const change = useCallback((apply: (previous: CheckState) => CheckState) => {
    // The ref also guards shared example links that arrive before a queued React render.
    const updated = apply(current.current);
    current.current = updated;
    rememberCheck(entry.current, updated);
    setState(updated);
  }, []);

  const loadExample = useCallback((id: string, explicit = false) => {
    const example = scenarios.find((item) => item.id === id);
    if (!example || !source.current || source.current.value !== '' || (touched.current && !explicit)) return;
    const next = exampleCheck(current.current, example);
    if (next === current.current) return;
    source.current.value = next.source;
    change(() => next);
    if (explicit) source.current.focus();
  }, [change]);

  useEffect(() => {
    entry.current = checkerEntryKey();
    const saved = readCheck(entry.current);
    const original = source.current?.value ?? '';
    if (saved && source.current && !touched.current && (!original || original === saved.source)) {
      touched.current = true;
      source.current.value = saved.source;
      change(() => saved);
    } else if (original || touched.current) {
      touched.current = true;
      change((previous) => ({ ...previous, source: original }));
    }
    const fromHash = () => loadExample(window.location.hash.slice(1));
    fromHash();
    window.addEventListener('hashchange', fromHash);
    setReady(true);
    return () => window.removeEventListener('hashchange', fromHash);
    // On opening, only fill a still-empty field. The field can be typed before hydration.
  }, [change, loadExample]);

  const hasWork = hasCheckWork(state);
  return (
    <div className="ph-no-capture mt-8 sm:mt-10" onInput={countToolUse}>
      {scenarios.map((example) => (
        <div key={example.id} id={example.id} className="hidden scroll-mt-24 pb-4 target:block">
          <p className="text-lead font-semibold">{example.title}</p>
          <noscript>
            <p className="mt-2 text-body text-ink-secondary">
              Enable JavaScript to edit this example. You can also read both versions here.
            </p>
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              {[example.first, example.second].map((post) => (
                <p key={post.network}><strong>{RULES[post.network].name}</strong>{' '}{post.text}</p>
              ))}
            </div>
          </noscript>
        </div>
      ))}
      <section aria-labelledby="post-check-source-heading" className="rounded-panel bg-card p-5 shadow-card sm:p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="post-check-source-heading" className="text-display">Write or paste once</h2>
          {!hasWork ? (
            <Button type="button" data-main="" size="hero" disabled={!ready} onClick={() => { countToolUse(); loadExample('launch', true); }}>Try an example</Button>
          ) : null}
        </div>
        <label htmlFor="post-check-source" className="mt-5 block text-lead font-semibold">Original post</label>
        <textarea
          ref={source}
          id="post-check-source"
          defaultValue=""
          dir="auto"
          translate="no"
          rows={4}
          className={`mt-2 min-h-28 max-h-80 ${sourceClass}`}
          maxLength={POST_CHECK_MAX}
          placeholder="Paste the post you want to share…"
          aria-describedby="post-check-source-hint"
          onInput={(event) => {
            const value = event.currentTarget.value;
            touched.current = true;
            change((previous) => ({ ...previous, source: value }));
          }}
        />
        <p id="post-check-source-hint" className="mt-2 text-body text-muted-foreground">Each version follows your original until you edit it. Your text stays in this tab.</p>
        <noscript><p className="mt-3 text-body text-ink-secondary">Enable JavaScript to compare and edit versions below.</p></noscript>
      </section>
      <div className="mt-5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
        <h2 className="text-display">Compare two versions</h2>
        <p className="text-body text-ink-secondary">Change networks and your edits stay here.</p>
      </div>
      <div className="mt-3 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-6">
        <VersionPanel paidAvailable={paidAvailable} slot={0} state={state} ready={ready} onChange={change} />
        <VersionPanel paidAvailable={paidAvailable} slot={1} state={state} ready={ready} onChange={change} />
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-lead">
        <span className="text-ink-secondary">Need an idea for your post?</span>
        <TextLink href="/use-cases">See examples for your audience</TextLink>
      </div>
    </div>
  );
}
