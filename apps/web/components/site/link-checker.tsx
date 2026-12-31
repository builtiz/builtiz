'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowDown, Check, Copy } from 'lucide-react';
import { RULES } from '@builtiz/connectors/rules';
import { NetworkIcon } from '@/components/network-mark';
import { Button } from '@/components/ui/button';
import { checkerEntryKey } from '@/lib/checker-return';
import { checkLink, checkMessageLinks, compareLinkedPost, MESSAGE_MAX } from '@/lib/link-checker';
import { TextLink } from './text-link';
import styles from './draft-example.module.css';

const field = 'block w-full min-w-0 rounded-xl border border-input-edge/70 bg-card px-4 py-3 text-title leading-7 placeholder:text-muted-foreground';
const number = (n: number) => n.toLocaleString('en-US');

type Draft = { url: string; message: string };
const EMPTY: Draft = { url: '', message: '' };
// Keep a few recent drafts in this tab's memory only, with the browser entry's opaque key.
const drafts = new Map<string, Draft>();

function remember(key: string | null, draft: Draft): void {
  if (!key) return;
  drafts.delete(key);
  if (checkLink(draft.url).kind === 'invalid' || checkMessageLinks(draft.message)) return;
  drafts.set(key, draft);
  if (drafts.size > 4) {
    const oldest = drafts.keys().next();
    if (!oldest.done) drafts.delete(oldest.value);
  }
}

export function LinkChecker() {
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [ready, setReady] = useState(false);
  const [feedback, setFeedback] = useState('');
  const urlField = useRef<HTMLInputElement>(null);
  const messageField = useRef<HTMLTextAreaElement>(null);
  const output = useRef<HTMLTextAreaElement>(null);
  const entry = useRef<string | null>(null);
  const copyAttempt = useRef(0);

  useEffect(() => {
    entry.current = checkerEntryKey();
    const saved = entry.current ? drafts.get(entry.current) : undefined;
    if (!urlField.current || !messageField.current) return;
    // Preserve words typed before the component loaded.
    const initial = {
      url: urlField.current.value || saved?.url || '',
      message: messageField.current.value || saved?.message || '',
    };
    urlField.current.value = initial.url;
    messageField.current.value = initial.message;
    setDraft(initial);
    setReady(true);
  }, []);

  function readFields() {
    if (!urlField.current || !messageField.current) return;
    const next = { url: urlField.current.value, message: messageField.current.value };
    remember(entry.current, next);
    setDraft(next);
    copyAttempt.current++;
    setFeedback('');
  }

  const checked = checkLink(draft.url);
  const messageIssue = checkMessageLinks(draft.message);
  const comparison = checked.kind === 'valid' && !messageIssue ? compareLinkedPost(draft.message, checked.text) : null;

  async function copy() {
    if (!comparison) return;
    const attempt = ++copyAttempt.current;
    try {
      await navigator.clipboard.writeText(comparison.post);
      if (attempt === copyAttempt.current) setFeedback('Copied');
    } catch {
      if (attempt !== copyAttempt.current) return;
      output.current?.focus();
      output.current?.select();
      setFeedback('Copy the selected text.');
    }
  }

  const over = comparison?.results.filter((row) => row.over) ?? [];

  return (
    <div className="ph-no-capture mt-5 min-w-0 sm:mt-8">
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-6">
        <section aria-labelledby="link-check-write" className="min-w-0 rounded-panel bg-card p-5 shadow-card sm:p-6">
          <h2 id="link-check-write" className="text-display">Write your post</h2>
          <label htmlFor="link-check-url" className="mt-5 block text-lead font-semibold">Link to share</label>
          <input
            ref={urlField}
            id="link-check-url"
            type="text"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            dir="ltr"
            defaultValue=""
            placeholder="https://example.com/news"
            className={`mt-2 min-h-12 ${field}`}
            aria-invalid={checked.kind === 'invalid'}
            aria-describedby="link-check-help"
            onInput={readFields}
          />
          <div id="link-check-help" className="mt-2 text-body" aria-live="polite" aria-atomic="true">
            {checked.kind === 'invalid' ? (
              <p className="font-medium text-not-posted-foreground">{checked.message}</p>
            ) : checked.kind === 'valid' ? (
              <p className="break-all text-ink-secondary">Destination <bdi className="font-semibold">{checked.host}</bdi></p>
            ) : (
              <p className="text-muted-foreground">Use a public link that you want other people to open.</p>
            )}
          </div>
          <label htmlFor="link-check-message" className="mt-5 block text-lead font-semibold">Message <span className="font-normal text-muted-foreground">(optional)</span></label>
          <textarea
            ref={messageField}
            id="link-check-message"
            defaultValue=""
            rows={4}
            dir="auto"
            translate="no"
            maxLength={MESSAGE_MAX}
            aria-invalid={!!messageIssue}
            aria-describedby="link-check-message-help"
            placeholder="Tell people why this link is worth opening…"
            className={`mt-2 min-h-28 max-h-96 resize-y ${field}`}
            onInput={readFields}
          />
          <p id="link-check-message-help" className="mt-3 text-body text-muted-foreground" aria-live="polite">
            {messageIssue ? <span className="font-medium text-not-posted-foreground">{messageIssue}</span> : <>Up to {number(MESSAGE_MAX)} characters. Your text stays in this tab.</>}
          </p>
          {comparison ? (
            <button type="button" className="mt-3 flex min-h-11 w-full items-center justify-between gap-2 rounded-lg border border-input-edge/35 bg-background px-3 text-left text-body font-semibold hover:bg-accent lg:hidden" onClick={() => {
              const results = document.getElementById('link-check-results');
              results?.focus({ preventScroll: true });
              results?.scrollIntoView({ block: 'start', behavior: 'instant' });
            }}>
              <span>{over.length ? `${over.length} of 4 versions need edits` : 'All 4 versions fit the length checks'}</span><ArrowDown aria-hidden="true" className="size-4 shrink-0" />
            </button>
          ) : null}
          <noscript><p className="mt-3 text-body text-ink-secondary">Enable JavaScript to check and copy your post in this tab.</p></noscript>
        </section>
        <section aria-labelledby="link-check-results" className={`min-w-0 rounded-panel p-3 sm:p-5 ${styles.paper}`}>
          <h2 id="link-check-results" tabIndex={-1} className="scroll-mt-3 text-display">Compare networks</h2>
          <p className="mt-2 text-body text-ink-secondary">{comparison ? 'The total includes your message and link.' : 'Enter a link to see how many characters you have left.'}</p>
          {comparison ? (
            <>
              <ul className="mt-4 divide-y divide-input-edge/20 rounded-xl bg-card px-3 shadow-card sm:px-4" aria-label="Character counts by network">
                {comparison.results.map((row) => (
                  <li key={row.network} aria-label={RULES[row.network].name} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 py-3">
                    <div className="flex min-w-0 items-center gap-2">
                      <NetworkIcon network={row.network} className="size-5 shrink-0" />
                      <span className="text-lead font-semibold">{RULES[row.network].name}</span>
                    </div>
                    <div className="text-right">
                      <p className="text-body text-muted-foreground">{number(row.linkCharacters)} for link</p>
                      <p className={`text-lead font-semibold ${row.over ? 'text-not-posted-foreground' : 'text-posted-foreground'}`}>{row.difference < 0 ? `${number(-row.difference)} over` : row.byteOver ? 'Byte limit exceeded' : `${number(row.difference)} left`}</p>
                    </div>
                    <div className="col-span-2 flex items-center gap-3">
                      <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-accent" aria-hidden="true">
                        <div className={`h-full rounded-full ${row.over ? 'bg-not-posted-foreground' : 'bg-ink-secondary'}`} style={{ width: `${Math.min(100, row.used / row.limit * 100)}%` }} />
                      </div>
                      <span className="text-body tabular-nums text-muted-foreground">{number(row.used)} of {number(row.limit)}</span>
                    </div>
                    {row.byteOver ? <p className="col-span-2 text-body text-not-posted-foreground">Bluesky also limits bytes. Try shortening the post.</p> : null}
                  </li>
                ))}
              </ul>
              <p role="status" className="mt-3 text-body font-medium text-ink-secondary">{over.length ? `${over.map((row) => RULES[row.network].name).join(', ')} ${over.length === 1 ? 'needs' : 'need'} a shorter post.` : 'Your post fits all four standard limits.'}</p>
            </>
          ) : (
            <ul className="mt-4 grid grid-cols-1 divide-y divide-input-edge/20 rounded-xl bg-card px-3 shadow-card sm:px-4" aria-label="Standard post limits">
              {(['x', 'mastodon', 'bluesky', 'linkedin'] as const).map((network) => (
                <li key={network} className="flex items-center gap-2 py-4">
                  <NetworkIcon network={network} className="size-5 shrink-0" />
                  <span className="flex-1 text-lead font-semibold">{RULES[network].name}</span>
                  <span className="text-body text-muted-foreground">{number(RULES[network].text.max)} characters</span>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-4 text-body text-ink-secondary [&_a]:text-foreground [&_a:hover]:decoration-2">Some X accounts accept longer posts. Limits can vary by Mastodon address. <TextLink href="/tools/mastodon-character-limit">Look up your Mastodon limit</TextLink>.</p>
        </section>
      </div>
      {comparison ? (
        <section aria-labelledby="link-check-finished" className="mt-4 rounded-panel bg-card p-5 shadow-card sm:p-6">
          <h2 id="link-check-finished" className="text-display">Your post with the link</h2>
          <label htmlFor="link-check-copy" className="sr-only">Post ready to copy</label>
          <textarea
            ref={output}
            id="link-check-copy"
            readOnly
            value={comparison.post}
            rows={4}
            dir="auto"
            translate="no"
            className={`mt-3 min-h-24 max-h-96 resize-y ${field}`}
          />
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button type="button" size="hero" data-main="" disabled={!ready} onClick={() => void copy()}>
              {feedback === 'Copied' ? <Check aria-hidden /> : <Copy aria-hidden />} Copy post
            </Button>
            {feedback ? <span role="status" className="text-body">{feedback}</span> : null}
          </div>
        </section>
      ) : null}
      <p className="mt-4 max-w-prose text-body text-ink-secondary">The character check uses the same standard counts as the Builtiz editor. It cannot check whether the destination is reachable or what a network will show in its link preview. <TextLink href="/tools/social-post-checker">Compare separate versions of your post</TextLink>.</p>
    </div>
  );
}
