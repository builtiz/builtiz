'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { MASTODON_LOOKUP_MAX, mastodonHost, type ListedMastodonServer, type MastodonLimit } from '@builtiz/contracts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { countToolUse } from '@/lib/site-analytics';
import { blueskyComparisonCount, mastodonComparisonCount } from '@/lib/mastodon-comparison';
import {
  mastodonToolEntryKey,
  mastodonToolEntryUrl,
  mastodonToolFromEntry,
  mastodonToolOpening,
  rememberMastodonTool,
  type MastodonShown,
  type MastodonToolHistory,
} from '@/lib/mastodon-tool-history';
import { TextLink } from './text-link';
import { dayWords, hashOf, lookUpMastodon, lookupLine, MASTODON_TOOL_WORDS as WORDS, POST_CHECK_MAX, serverInHash, type LookupState } from '@/lib/site-tools';

const FIELD_ID = 'mastodon-server';
const BLUESKY_PANEL_ID = 'bluesky-comparison';
const POST_BOX = 'mt-3 block max-h-72 min-h-28 w-full resize-y rounded-xl border bg-card px-4 py-2 text-title leading-7 [field-sizing:content] placeholder:text-muted-foreground';

/**
 * "Mastodon character limit by server": one field, one button, and the result as one large number. It opens filled
 * in with a listed server (`example`, drawn by the server, so it shows before any code loads), and with a shared
 * lookup when the address ends with `#server=` (lib/site-tools.ts). Its button is the page's main orange button
 * (`data-main`), so the bar's turns quiet while it is in view. Until its code loads the button cannot be
 * pressed, so the field is never sent anywhere but the API; without JavaScript a line says so.
 */
export function MastodonLookup({ example, listed }: { example: ListedMastodonServer | null; listed: boolean }) {
  const [ready, setReady] = useState(false);
  const [historyReady, setHistoryReady] = useState(false);
  const [state, setState] = useState<LookupState>({ kind: 'ready' });
  const [interrupted, setInterrupted] = useState(false);
  const [shown, setShown] = useState<MastodonShown | null>(
    example ? { limit: { server: example.server, maxCharacters: example.maxCharacters, stated: true }, readOn: dayWords(example.readAt), own: false } : null,
  );
  // The server being looked up while no number shows: named in the answer's place.
  const initialShown = useRef(shown);
  const [waitingFor, setWaitingFor] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  // "Check a post": a plain box, drawn by the server and never filled from code, so words typed before the code loads stay.
  const postBox = useRef<HTMLTextAreaElement>(null);
  const [post, setPost] = useState('');
  const [blueskyPost, setBlueskyPost] = useState<string | null>(null);
  const [comparing, setComparing] = useState(false);
  const blueskyBox = useRef<HTMLTextAreaElement>(null);
  const [lastRead, setLastRead] = useState<MastodonLimit | null>(null);
  const restoredFromHistory = useRef(false);
  const historyValue = useRef<MastodonToolHistory | null>(null);
  const entryKey = useRef<string | null>(null);
  // One lookup at a time, even for two presses in the same moment. A shared lookup (a `#server=` link opened on the
  // page) takes over from one that runs, so the field and the answer never name two servers.
  const busy = useRef(false);
  // Which lookup is the latest: an answer counts only while its lookup is, and while the page is open.
  const run = useRef(0);

  const resolveEntryKey = useCallback(() => {
    const navigationKey = (window as Window & { navigation?: { currentEntry?: { key?: unknown } } }).navigation?.currentEntry?.key;
    const key = mastodonToolEntryKey({
      state: window.history.state,
      navigationKey,
      currentKey: entryKey.current,
      url: window.location.href,
      createKey: () => {
        // getRandomValues also works on origins where randomUUID is unavailable.
        try {
          return Array.from(window.crypto.getRandomValues(new Uint32Array(4)), word =>
            word.toString(16).padStart(8, '0')).join('');
        } catch {
          // An opaque entry identifier does not grant access or carry any visitor text.
          return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
        }
      },
      replaceState: state => window.history.replaceState(state, ''),
    });
    entryKey.current = key;
    return key;
  }, []);

  useLayoutEffect(() => {
    const key = resolveEntryKey();
    const restored = mastodonToolFromEntry(key);
    const live = {
      server: field.current?.value ?? '',
      post: postBox.current?.value ?? '',
    };
    const opening = restored && field.current && postBox.current
      ? mastodonToolOpening(restored, live, { server: field.current.defaultValue, post: postBox.current.defaultValue })
      : null;
    const initial: MastodonToolHistory = opening?.value ?? {
      ...live,
      blueskyPost: null,
      comparing: false,
      shown: initialShown.current,
      lastRead: null,
    };
    historyValue.current = initial;
    if (restored) {
      restoredFromHistory.current = true;
      if (field.current && opening?.restoreServer) field.current.value = restored.server;
      if (postBox.current && opening?.restorePost) postBox.current.value = restored.post;
      setBlueskyPost(restored.blueskyPost);
      setComparing(restored.comparing);
      setShown(restored.shown);
      setLastRead(restored.lastRead);
      if (restored.lookup?.kind === 'pending') {
        setState({ kind: 'failed' });
        setInterrupted(true);
      } else if (restored.lookup) setState(restored.lookup);
    }
    setPost(initial.post);
    rememberMastodonTool(key, initial);
    setHistoryReady(true);
  }, [resolveEntryKey]);

  const saveHistory = useCallback((
    overrides: Partial<MastodonToolHistory> = {},
    address?: string,
  ) => {
    const current = historyValue.current;
    if (!current) return;
    const key = resolveEntryKey();
    const value: MastodonToolHistory = {
      ...current,
      server: field.current?.value ?? current.server,
      post: postBox.current?.value ?? current.post,
      ...overrides,
    };
    historyValue.current = value;
    rememberMastodonTool(key, value);
    if (address !== undefined) {
      const nextUrl = new URL(address, window.location.href).href;
      try {
        window.history.replaceState(window.history.state, '', address);
        mastodonToolEntryUrl(key, nextUrl);
      } catch {
        // The result and editor remain usable when an embedded client denies address updates.
      }
    }
  }, [resolveEntryKey]);

  const lookUp = useCallback(async (typed: string, shared = false) => {
    if (busy.current && !shared) return;
    const mine = ++run.current;
    busy.current = true;
    setState({ kind: 'looking' });
    setInterrupted(false);
    // Another server's number never stays beside this lookup: it gives way to "Looking up {server}…".
    const asked = mastodonHost(typed) ?? null;
    const currentShown = historyValue.current?.shown ?? null;
    const nextShown = currentShown && currentShown.limit.server === asked ? currentShown : null;
    setShown(nextShown);
    saveHistory({ server: typed, shown: nextShown, lookup: { kind: 'pending', sharedServer: shared ? asked : null } });
    setWaitingFor(asked);
    const found = await lookUpMastodon(typed);
    if (mine !== run.current) return;
    busy.current = false;
    setWaitingFor(null);
    setState(found);
    if (found.kind === 'found') {
      const nextShown: MastodonShown = { limit: found.limit, own: true };
      setShown(nextShown);
      setLastRead(found.limit);
      // The address now names the server, after the `#`: shared, it opens on the same lookup.
      saveHistory({ shown: nextShown, lastRead: found.limit, lookup: undefined }, hashOf(found.limit.server));
    } else {
      setShown(null);
      // The address no longer names a lookup the page shows, so a shared link never opens on an older one.
      const address = window.location.hash ? window.location.pathname + window.location.search : undefined;
      // Refusal copy can be returned by the server. Keep a bounded message in memory without
      // sacrificing the previous count or preventing a later state from being saved.
      const lookup = found.kind === 'refused' ? { kind: 'refused' as const, sentence: found.sentence.slice(0, 2000) } :
        found.kind === 'empty' ? { kind: 'empty' as const } : { kind: 'failed' as const };
      saveHistory({ shown: null, lookup }, address);
      if (field.current?.value === typed) field.current.focus();
    }
  }, [saveHistory]);

  useEffect(() => {
    setReady(true);
    // A shared lookup: when the page opens, and when a link to another one is opened on this page (only the `#`
    // changes, so the page does not load again). The page's own `replaceState` never fires `hashchange`.
    const openShared = (opening: boolean) => {
      const shared = serverInHash(window.location.hash);
      const box = field.current;
      if (!shared || !box) return;
      // When the page opens, words typed before its code loaded stay: a shared lookup fills only an untouched field,
      // or one that names the same server (a browser can put back what was typed before a reload).
      const same = mastodonHost(box.value) === shared;
      if (opening && box.value !== box.defaultValue && !same) return;
      if (!same) box.value = shared;
      void lookUp(box.value, true);
    };
    const onHashChange = () => openShared(false);
    const restoredLookup = historyValue.current?.lookup;
    const interruptedShared = restoredLookup?.kind === 'pending' && restoredLookup.sharedServer !== null &&
      restoredLookup.sharedServer === serverInHash(window.location.hash) &&
      restoredLookup.sharedServer === mastodonHost(field.current?.value ?? '');
    // A shared link contains a public server and can resume its interrupted lookup. A typed
    // address stays private to the entry and is never sent again without an explicit click.
    if (!restoredFromHistory.current || interruptedShared) openShared(true);
    window.addEventListener('hashchange', onHashChange);
    return () => {
      window.removeEventListener('hashchange', onHashChange);
      // An answer that arrives after the page is left writes nothing: not the address, not the screen.
      run.current += 1;
      busy.current = false;
    };
    // Once, when the page opens.
  }, [lookUp]);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    countToolUse();
    void lookUp(field.current?.value ?? '');
  };

  const line = interrupted
    ? { words: 'The lookup stopped when you left. Look up the server again.', problem: true }
    : lookupLine(state);
  const looking = state.kind === 'looking';
  const { check: checked, previous } = mastodonComparisonCount(post, shown?.own ? shown.limit : null, lastRead, state.kind);
  const blueskyChecked = comparing && blueskyPost !== null ? blueskyComparisonCount(blueskyPost) : null;

  useEffect(() => {
    if (comparing) blueskyBox.current?.focus();
  }, [comparing]);

  const toggleCompare = () => {
    const current = historyValue.current;
    const nextComparing = !(current?.comparing ?? comparing);
    const currentDraft = current?.blueskyPost ?? blueskyPost;
    const nextDraft = nextComparing ? currentDraft ?? (postBox.current?.value ?? post) : currentDraft;
    if (nextComparing) setBlueskyPost(nextDraft);
    setComparing(nextComparing);
    saveHistory({ blueskyPost: nextDraft, comparing: nextComparing });
  };

  return (
    <div className="self-start rounded-panel bg-card p-5 shadow-card sm:p-6" onInput={countToolUse}>
      <form noValidate onSubmit={submit} aria-label={WORDS.title}>
        <label htmlFor={FIELD_ID} className="text-lead font-semibold">
          {WORDS.label}
        </label>
        <div className="mt-2 flex flex-col gap-3 sm:flex-row">
          <Input
            ref={field}
            id={FIELD_ID}
            type="text"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={MASTODON_LOOKUP_MAX}
            defaultValue={example?.server ?? ''}
            placeholder={WORDS.placeholder}
            aria-invalid={state.kind === 'empty' || state.kind === 'refused' ? true : undefined}
            aria-describedby={line ? 'mastodon-lookup-line' : undefined}
            onFocus={(event) => event.currentTarget.select()}
            onInput={(event) => saveHistory({ server: event.currentTarget.value })}
            className="h-12 rounded-xl px-4 text-title md:text-title"
          />
          <Button type="submit" size="hero" data-main="" disabled={!ready || !historyReady} aria-disabled={looking ? true : undefined} className="shadow-main transition-colors sm:w-auto sm:min-w-36">
            {looking ? WORDS.looking : WORDS.button}
          </Button>
        </div>
        <noscript>
          <p className="mt-3 text-body text-ink-secondary">{listed ? `${WORDS.noScript} ${WORDS.noScriptList}` : WORDS.noScript}</p>
        </noscript>
      </form>

      {/* The answer's place: the limit, or why there is none. A fixed least height (taller on a phone, where the words
          wrap), so the page below does not move. While a lookup runs, the same server's limit dims, and another
          server's gives way to the name of the one looked up. Read whole, so a new server with the same limit is heard. */}
      <div className={shown || line || looking ? 'mt-6 min-h-40 border-t border-input-edge/30 pt-5 sm:min-h-28' : 'mt-4'}>
        <div role="alert">
          {line ? (
            <p id="mastodon-lookup-line" className="text-lead font-medium text-not-posted-foreground">
              {line.words}
            </p>
          ) : null}
        </div>
        <div aria-live="polite" aria-atomic="true" className={`transition-opacity duration-150 motion-reduce:transition-none ${looking ? 'opacity-50' : ''}`}>
          {/* A typed server name can be 253 characters with no space: it breaks inside the card, never past it. */}
          {looking && !shown && waitingFor ? <p className="text-lead text-ink-secondary [overflow-wrap:anywhere]">{WORDS.lookingFor(waitingFor)}</p> : null}
          {shown ? (
            <>
              <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="text-hero-phone font-extrabold sm:text-hero">{shown.limit.maxCharacters.toLocaleString('en-US')}</span>{' '}
                <span className="min-w-0 text-title text-ink-secondary [overflow-wrap:anywhere]">{WORDS.counts(shown.limit.server)}</span>
              </p>
              <p className="mt-2 text-body text-muted-foreground">{!shown.limit.stated ? WORDS.notStated : shown.readOn ? WORDS.readOn(shown.readOn) : WORDS.readNow}</p>
            </>
          ) : null}
        </div>
      </div>

      <div className="mt-2 text-body">
        <TextLink href="/#write-mastodon">Preview a post for Mastodon</TextLink>
      </div>

      {/* Does a post fit? Counted against the limit shown, the way Mastodon counts. Kept when a lookup fails. */}
      <div className="mt-6 border-t border-input-edge/30 pt-5">
        <label htmlFor="mastodon-post" className="text-lead font-semibold">
          {WORDS.checkLabel}
        </label>
        <p id="mastodon-post-hint" className="mt-1 text-body text-muted-foreground">
          {WORDS.checkHint}
        </p>
        <textarea
          ref={postBox}
          id="mastodon-post"
          dir="auto"
          rows={4}
          autoComplete="off"
          maxLength={POST_CHECK_MAX}
          placeholder={WORDS.checkPlaceholder}
          aria-describedby="mastodon-post-hint mastodon-post-count"
          onInput={(event) => {
            setPost(event.currentTarget.value);
            saveHistory({ post: event.currentTarget.value });
          }}
          className={`${POST_BOX} ${checked?.over ? 'border-not-posted-foreground' : 'border-input-edge'}`}
        />
        <p id="mastodon-post-count" aria-live="polite" className={`[overflow-wrap:anywhere] text-body font-medium ${checked ? 'mt-2' : ''} ${checked?.over ? 'text-not-posted-foreground' : 'text-ink-secondary'}`}>
          {checked?.words}
          {checked && previous ? ` ${previous.stated === false ? `${WORDS.notStated} ` : ''}This uses the last result Builtiz showed for Mastodon.` : null}
        </p>
        {(post.trim() !== '' || blueskyPost !== null) && (
          <Button
            type="button"
            variant="outline"
            size="hero"
            className="mt-4"
            aria-expanded={comparing}
            aria-controls={BLUESKY_PANEL_ID}
            onClick={toggleCompare}
          >
            {comparing ? 'Hide Bluesky version' : 'Compare with Bluesky'}
          </Button>
        )}
        <div id={BLUESKY_PANEL_ID} hidden={!comparing} className="mt-5 border-t border-input-edge/30 pt-5">
          <label htmlFor="bluesky-post" className="text-lead font-semibold">Bluesky version</label>
          <p id="bluesky-post-hint" className="mt-1 text-body text-muted-foreground">Edit this version on its own.</p>
          <textarea
            ref={blueskyBox}
            id="bluesky-post"
            dir="auto"
            rows={4}
            autoComplete="off"
            maxLength={POST_CHECK_MAX}
            value={blueskyPost ?? ''}
            aria-describedby="bluesky-post-hint bluesky-post-count"
            onChange={(event) => {
              setBlueskyPost(event.currentTarget.value);
              saveHistory({ blueskyPost: event.currentTarget.value });
            }}
            className={`${POST_BOX} ${blueskyChecked?.over ? 'border-not-posted-foreground' : 'border-input-edge'}`}
          />
          <p id="bluesky-post-count" aria-live="polite" className={`mt-2 text-body font-medium ${blueskyChecked?.over ? 'text-not-posted-foreground' : 'text-ink-secondary'}`}>
            {blueskyChecked?.words}
          </p>
        </div>
      </div>
    </div>
  );
}
