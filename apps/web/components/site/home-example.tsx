'use client';
import Link from 'next/link';
import type { Network } from '@builtiz/connectors/rules';
import { demoChannel } from '@/lib/demo-identity';
import { Showcase, type DemoStart } from './showcase';

import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ArrowRight, ArrowLeft, PenLine, MessageCircle, ChevronDown } from 'lucide-react';
import { CopyText } from './copy-text';
import { hasPreviewWork, readPreview } from '@/lib/site-preview';
import { assistantOrder } from '@/lib/assistant-search';
import { AssistantLogo } from '@/components/assistant-logo';
import { NetworkIcon } from './network-icon';
import { GuidePickerList, GuidePickerMarks } from './guide-picker';
import { TEXT_LINK } from './text-link';
import css from './home-example.module.css';
import { DemoHeader, DemoDestinations } from './demo-destinations';
import { demoNetworks, demoNetworkFromHash, SAMPLE_POST } from '@/lib/site-demo';
import { photoWalk, schedulePosts, setupTime, walkTime } from '@/lib/site-demo-schedule';

import { HOME_ASSISTANTS as assistants, linkedPhotoWalk } from '@/lib/site-comparison';
const networks = {
  linkedin: 'LinkedIn',
  discord: 'Discord',
  bluesky: 'Bluesky',
  x: 'X',
  mastodon: 'Mastodon',
  telegram: 'Telegram',
};
type App = keyof typeof assistants;
type Net = keyof typeof networks;
const apps = Object.keys(assistants) as App[];
const nets = Object.keys(networks) as Net[];
type Choice = { assistant: App; first: Net; second: Net };
const initial: Choice = { assistant: 'claude', first: 'linkedin', second: 'discord' };
// Only a sample selection travels between client routes. No browser storage or visitor text.
let lastChoice: Choice | null = null;
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function useComparison() {
  return useSyncExternalStore(
    subscribe,
    () => lastChoice,
    () => null,
  );
}
function subscribeToUrl(listener: () => void) {
  window.addEventListener('popstate', listener);
  return () => window.removeEventListener('popstate', listener);
}
function assistantFromUrl() {
  return new URLSearchParams(window.location.search).get('assistant');
}
function choose(value: Choice) {
  lastChoice = value;
  for (const listener of listeners) listener();
}
function selectNet(c: Choice, n: Net): Choice {
  return n === c.first ? c : { ...c, first: n, second: c.first };
}
function mark(n: Net) {
  return <NetworkIcon network={n} className="size-5 shrink-0" />;
}
function logo(id: App) {
  return <AssistantLogo id={id} size="home" />;
}
const sample: Record<Net, [string, string]> = {
  linkedin: ['Maya Chen', 'Organizer at City Walks · Personal profile'],
  discord: ['Maya', '#crew · City Walks'],
  bluesky: ['Maya Chen', '@maya.example'],
  x: ['Maya Chen', '@maya_example'],
  mastodon: ['Maya Chen', '@maya@photos.example'],
  telegram: ['City Walks', 'Channel announcement'],
};
function ExamplePost({ net, words, channel }: { net: Net; words?: string; channel: string }) {
  const [who, meta] = sample[net];
  const body = words ?? photoWalk[net];
  return (
    <article aria-label={networks[net] + ' sample'} className={css.post} data-network={net}>
      <div className={css.profile}>
        <svg aria-hidden="true" width="39" height="39" viewBox="0 0 40 40" className="shrink-0 rounded-full">
          <rect width="40" height="40" fill="#213b41" />
          <circle cx="25" cy="13" r="6" fill="#ffb784" />
          <path fill="#84c6bc" d="M0 37V27l12-12 11 12 7-6 10 9v10H0Z" />
          <path fill="#d8f7e8" d="M0 40V31l10-6 9 7 6-4 15 9v3Z" />
        </svg>
        <div className="min-w-0 flex-1">
          <strong>{who}</strong>
          <div className="text-sm text-ink-secondary">{net === 'discord' ? channel : meta}</div>
        </div>
        {mark(net)}
      </div>
      <p dir="auto" className="mt-2 whitespace-pre-line [overflow-wrap:anywhere]">{body}</p>
    </article>
  );
}
interface ExampleProps {
  prelaunch?: boolean;
  headline: string;
  subline: string;
  availability: ReactNode;
  children: ReactNode;
  heroArt?: ReactNode;
  networks: string[];
  assistants: string[];
  paidAvailable: boolean;
}

export function HomeExample({
  headline,
  prelaunch = false,
  subline,
  availability,
  children,
  heroArt,
  networks: available,
  assistants: shown,
  paidAvailable,
}: ExampleProps) {
  const previous = useComparison() ?? initial;
  const [editing, setEditing] = useState(false);
  const [start, setStart] = useState<DemoStart>();
  const [resume, setResume] = useState(false);
  const [writeMode, setWriting] = useState(true);
  const writing = shown.length === 0 || writeMode;
  const [fromEditor, setFromEditor] = useState<ReturnType<typeof readPreview>>();
  const [linkedNetwork, setLinkedNetwork] = useState<ReturnType<typeof demoNetworkFromHash>>(null);
  useEffect(() => {
    const sync = () => {
      const hash = window.location.hash;
      const network = demoNetworkFromHash(hash);
      // Section links such as #account-types must leave the current comparison intact.
      if (network || hash === '#write' || hash === '#example') {
        setEditing(true);
      } else if (hash === '' || hash === '#examples') {
        setStart(undefined);
        setEditing(false);
        setResume(hasPreviewWork());
      }
      if (network) setLinkedNetwork(network);
      if (network || hash === '#write') setWriting(true);
      if (hash === '#example') {
        setFromEditor(linkedPhotoWalk(window.location.search, hash, available, shown) ? undefined : readPreview());
        setWriting(false);
      }
    };
    const fromGuide = linkedPhotoWalk(window.location.search, window.location.hash, available, shown);
    if (fromGuide) {
      setLinkedNetwork(null);
      choose(fromGuide);
    }
    sync();
    window.addEventListener('popstate', sync);
    window.addEventListener('pageshow', sync);
    const anchor = () => {
      sync();
      if (window.location.hash === '#write' || window.location.hash === '#example' || demoNetworkFromHash(window.location.hash)) {
        requestAnimationFrame(() => document.getElementById('example')?.scrollIntoView({ block: 'start' }));
      }
    };
    window.addEventListener('hashchange', anchor);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener('pageshow', sync);
      window.removeEventListener('hashchange', anchor);
    };
  }, [available, shown]);
  const options = apps.filter((id) => shown.includes(id));
  const places = nets.filter((id) => available.includes(id));
  const defaultFirst = places.includes(previous.first) ? previous.first : places[0];
  const first = places.find((network) => network === linkedNetwork) ?? defaultFirst;
  const preferredSecond = first !== defaultFirst ? defaultFirst : previous.second;
  const second = preferredSecond && places.includes(preferredSecond) && preferredSecond !== first
    ? preferredSecond
    : places.find((n) => n !== first);
  const assistant = options.includes(previous.assistant) ? previous.assistant : options[0] ?? initial.assistant;
  if (!first || !second)
    return (
      <>
        <h1 id="hero">{headline}</h1>
        <p>{subline}</p>
        {availability}
        <div className={css.anchor} id="write">
          {demoNetworks().map(({ network }) => <span key={network} id={`write-${network}`} className="scroll-mt-24" />)}
        </div>
        {children}
      </>
    );
  const choice = { assistant, first, second };
  const editorFirst = linkedNetwork ?? first;
  const editorSecond = editorFirst === first ? second : first;
  const app = assistants[assistant];
  const chat = assistant === 'claude' || assistant === 'chatgpt' || assistant === 'gemini' || assistant === 'mistral-vibe';
  function switchMode(edit: boolean, focusEditor = false) {
    if (writing === edit) {
      if (edit) document.getElementById('demo-post')?.focus();
      return;
    }
    setFromEditor(edit ? undefined : readPreview());
    setWriting(edit);
    // The mode buttons stay mounted. A delayed refocus can undo a fast Tab or Copy.
    if (focusEditor) {
      requestAnimationFrame(() => {
        const box = document.getElementById('demo-post');
        box?.focus({ preventScroll: true });
        box?.scrollIntoView({ block: 'center' });
      });
    }
    const hash = edit ? '#write' : '#example';
    window.history.replaceState(window.history.state, '', window.location.pathname + hash);
  }
  const draft = !writing && fromEditor?.draft;
  const custom = draft && (draft.text !== SAMPLE_POST || Object.keys(draft.versions).length > 0)
    ? schedulePosts(draft.text, draft.versions, [first, second]) : null;
  const request = custom
    ? `Use Builtiz to prepare a draft for ${networks[first]} and ${networks[second]}. Keep the two audiences separate. Ask about any missing details. Show me both versions. Do not schedule or post.`
    : `Use Builtiz to draft posts for ${networks[first]} and ${networks[second]} about our free Saturday photo walk. Meet at the library steps at ${walkTime}. Bring a phone.${[first, second].includes('discord') ? ` For Discord only, ask the crew to arrive at ${setupTime} with spare badges.` : ''} Show me both versions.`;
  const channel = demoChannel(draft ? draft.moment : 'event');
  const intro = (
    <div className={css.intro}>
        <h1 id="hero">{headline}</h1>
        <p>{editorFirst === 'threads' ? 'Compare both versions here. Threads is available for preview only.'
          : 'Write once, tailor each version and check the schedule.'}</p>
        {availability}
        <noscript>
          <p className="mt-4">Sample draft</p>
          <p className="mt-2 rounded-panel bg-card p-4">{SAMPLE_POST}</p>
          <p className="mt-2 text-body">Enable JavaScript to edit this example or compare other networks.</p>
        </noscript>
        {options.length > 0 && <div className={css.modes} role="group" aria-label="Try Builtiz">
          <button aria-pressed={writing} onClick={(event) => { event.currentTarget.focus({ preventScroll: true }); switchMode(true); }}>
            <PenLine size={17} aria-hidden="true" />
            Write your own
          </button>
          <button aria-pressed={!writing} onClick={(event) => { event.currentTarget.focus({ preventScroll: true }); switchMode(false); }}>
            <MessageCircle size={17} aria-hidden="true" />
            Use an AI assistant
          </button>
        </div>}
      </div>
  );
  function selectPlace(slot: 'first' | 'second', value: string) {
    const selected = places.find((place) => place === value);
    if (!selected) return;
    const other = slot === 'first' ? editorSecond : editorFirst;
    if (selected === other) return;
    if (editorFirst === 'threads' && slot === 'second') {
      choose(selectNet(choice, selected));
      return;
    }
    setLinkedNetwork(null);
    choose(slot === 'first' ? { ...choice, first: selected, second: editorSecond } : { ...choice, second: selected });
  }
  const pickers = (
    <div className={css.pair} role="group" aria-label="Choose two networks">
      {([editorFirst, editorSecond] as const).map((net, index) => (
        <label className={css.destination} key={index}>
          <NetworkIcon network={net} className="size-5 shrink-0" />
          <select
            aria-label={index === 0 ? 'First network' : 'Second network'}
            value={net}
            onChange={(event) => selectPlace(index === 0 ? 'first' : 'second', event.currentTarget.value)}
          >
            {!places.some((place) => place === net) ? <option value={net}>Threads</option> : null}
            {places.map((id) => (
              <option key={id} value={id} disabled={id === (index === 0 ? editorSecond : editorFirst)}>
                {networks[id]}
              </option>
            ))}
          </select>
          <ChevronDown size={16} aria-hidden="true" />
        </label>
      ))}
    </div>
  );
  if (!editing && places.includes('linkedin') && places.includes('discord')) {
    return (
      <div id="examples">
        {/* A link from another page looks for its target once, on this first draw, before the editor replaces the showcase. */}
        <div className={css.anchor} id="example">
          <span id="write" />
          {demoNetworks().map(({ network }) => <span key={network} id={`write-${network}`} />)}
        </div>
        <Showcase networks={available} prelaunch={prelaunch} hasDraft={resume} heroArt={heroArt} aiAvailable={options.length > 0}
          begin={intent => {
            const prior = readPreview();
            const usePrior = !intent.schedule && hasPreviewWork();
            const pair = usePrior ? prior?.pair : intent.moment.pair;
            const left = places.find(n => n === pair?.[0]);
            const right = places.find(n => n === pair?.[1]);
            if (left && right) choose({ assistant, first: left, second: right });
            setLinkedNetwork(pair?.[0] === 'threads' ? 'threads' : null);
            setStart(usePrior ? undefined : intent);
            setWriting(true);
            setEditing(true);
            window.history.pushState(null, '', '#write');
            if (!intent.schedule) requestAnimationFrame(() => {
              const box = document.getElementById('demo-post') as HTMLTextAreaElement | null;
              box?.focus({ preventScroll: true });
              if (!usePrior) box?.select();
              box?.scrollIntoView({ block: 'nearest' });
            });
          }}
        />
      </div>
    );
  }
  return (
    <div id="example" className={css.example}>
      {intro}
      <button type="button" className={css.returnLink} onClick={() => {
        window.history.pushState(null, '', '#examples');
        setResume(hasPreviewWork());
        setStart(undefined);
        setEditing(false);
        requestAnimationFrame(() => {
          const title = document.getElementById('hero');
          title?.focus({ preventScroll: true });
          title?.scrollIntoView({ block: 'start' });
        });
      }}>Back to examples</button>
      <div className={css.anchor} id="write">
        {demoNetworks().map(({ network }) => <span key={network} id={`write-${network}`} className="scroll-mt-24" />)}
      </div>
      {options.length > 0 && <div hidden={writing}>
        <div className={css.panels}>
          <section className={css.pick}>
            <h2>Ask your assistant</h2>
            <div className={css.apps} role="group" aria-label="Choose your assistant">
              {options.map((id) => (
                <button key={id} aria-pressed={assistant === id} onClick={() => choose({ ...choice, assistant: id })}>
                  {logo(id)}
                  {assistants[id]}
                </button>
              ))}
            </div>
            <div className={css.speech}>
              <div className="mb-2 text-sm font-semibold text-ink-secondary">Example request for {app}</div>
              <CopyText kind="message" text={request} what="draft request" inCard />
              {custom && <div className="mt-2 text-body text-ink-secondary">The request leaves out your post text. Choose what to share with {app}.</div>}
              <div className="mt-4 text-body"><strong>Drafts only</strong> · Find saved drafts in Approvals. You choose when to post.</div>
            </div>
          </section>
          <section className={css.compare} aria-labelledby="comparison-title">
            <h2 id="comparison-title">{custom ? 'Your two versions' : 'One invite, two versions'}</h2>
            <p className="mt-1 text-sm text-ink-secondary">{custom ? 'From the editor. No AI has changed these words.' : 'Compare sample posts for the last two networks you select.'}</p>
            <div className={css.nets} role="group" aria-label="Compare networks">
              {places.map((n) => (
                <button key={n} aria-pressed={n === first || n === second} onClick={() => {
                  setLinkedNetwork(null);
                  choose(selectNet(choice, n));
                }}>
                  {mark(n)}
                  {networks[n]}
                </button>
              ))}
            </div>
            <div aria-live="polite">
              {[first, second].includes('x') ? (
                <p className="mb-3 text-body">
                  Posting to X requires a paid plan. {paidAvailable ? null : 'Paid plans aren’t available yet. '}
                  <Link href="/pricing" className="font-semibold text-link underline">
                    See pricing
                  </Link>
                </p>
              ) : null}
              {[first, second].includes('discord') ? (
                <p className="mb-3 text-body text-ink-secondary">Connecting Discord requires Manage Server permission.</p>
              ) : null}
              <ExamplePost channel={channel} net={first} words={custom?.[0]?.text} />
              <ExamplePost channel={channel} net={second} words={custom?.[1]?.text} />
              {custom?.some((post) => post.needsReview) && <p className="mt-2 text-body font-semibold">Your main post changed. Review your edits before you share.</p>}
              <button type="button" className="mt-2 min-h-11 font-semibold text-link underline underline-offset-4" onClick={() => switchMode(true, true)}>Edit both versions</button>
            </div>
            <div className={css.guides}>
              {[first, second].map((n) => (
                <Link key={n} href={'/networks/' + n} onClick={() => choose(choice)}>
                  {networks[n]} guide <ArrowRight aria-hidden="true" size={15} />
                </Link>
              ))}
            </div>
          </section>
          <div className={css.setup}>
            <p>
              Use {app} {chat ? 'in your browser' : 'in your terminal'}. Choose “Drafts only” to review and post each version
              yourself. With scheduling enabled, {app} can post to the accounts you select.
              Builtiz can’t check what you agreed to in chat.
            </p>
            <Link className={css.action} href={'/assistants/' + assistant} onClick={() => choose(choice)}>
              See {app} setup
              <ArrowRight size={18} aria-hidden="true" />
            </Link>
          </div>
        </div>
        <p className="mt-4 text-center text-sm text-ink-secondary">
          Sample conversation. Nothing is sent to your assistant, saved or posted.
        </p>
      </div>}
      <div className={css.writing} hidden={!writing}>
        <DemoHeader.Provider value={{
          writing,
          start,
          pickers,
          paidAvailable,
          pickPair: (a, b) => {
            const first = places.find((net) => net === a);
            const second = places.find((net) => net === b);
            // A draft opened from the Threads checker must stay preview-only on restore.
            if (a === 'threads' && second) {
              setLinkedNetwork('threads');
              choose(selectNet(choice, second));
              return;
            }
            if (!first || !second || first === second) return;
            setLinkedNetwork(null);
            choose({ first, second, assistant });
          },
        }}>
          <DemoDestinations.Provider value={[editorFirst, editorSecond]}>{children}</DemoDestinations.Provider>
        </DemoHeader.Provider>
      </div>
    </div>
  );
}

type GuideTarget = { id: string; name: string; href: string; availability?: string };

export function GuideDraftExampleLink({
  network,
  guides,
}: {
  network: string;
  guides: [GuideTarget, ...GuideTarget[]];
}) {
  const previous = useComparison();
  const originatingAssistant = useSyncExternalStore(subscribeToUrl, assistantFromUrl, () => null);
  const fromOrigin = originatingAssistant
    ? guides.find(({ id }) => id === originatingAssistant)
    : undefined;
  const fromComparison = previous && (previous.first === network || previous.second === network)
    ? guides.find(({ id }) => id === previous.assistant)
    : undefined;
  const guide = fromOrigin ?? fromComparison ?? guides[0];
  return (
    <Link href={`${guide.href}#first-draft-title`} className={`inline-flex items-center pointer-coarse:min-h-11 ${TEXT_LINK}`}>
      See a draft example in {guide.name}
    </Link>
  );
}

/** Keep the comparison in reach and expose sibling guides independently of the top-level menu. */
export function GuideSwitch({ group, id, guides, originAssistantIds = [], linksInExample = [] }: {
  group: 'networks' | 'assistants';
  id: string;
  guides: GuideTarget[];
  originAssistantIds?: string[];
  linksInExample?: string[];
}) {
  const previous = useComparison();
  const originatingAssistant = useSyncExternalStore(subscribeToUrl, assistantFromUrl, () => null);
  const originQuery = originatingAssistant && originAssistantIds.includes(originatingAssistant)
    ? `?assistant=${encodeURIComponent(originatingAssistant)}`
    : '';
  const assistant = group === 'assistants';
  const related = previous && (assistant ? id === previous.assistant : id === previous.first || id === previous.second);
  const choice = previous ?? initial;
  const preview = assistant ? apps.includes(id as App) : nets.includes(id as Net);
  const label = assistant ? assistants[id as App] : networks[id as Net];
  const pair = assistant ? '/networks/' + choice.first : '/assistants/' + choice.assistant;
  const ordered = assistant ? assistantOrder(guides) : guides;
  const large = guides.length > 8;
  const items = ordered.map(guide => ({
    ...guide,
    label: guide.name,
    mark: assistant ? { assistant: guide.id } : { network: guide.id as Network },
  }));
  const renderGuide = (guide: typeof items[number], marks: ReactNode, shape: string) => {
    const active = guide.id === id;
    const contents = (
      <>
        {marks}
        <span className="min-w-0 [overflow-wrap:anywhere]">
          <span>{guide.name}</span>
          {guide.availability && <span className="block text-xs font-normal text-ink-secondary">{guide.availability}</span>}
        </span>
      </>
    );
    const paidDescription = !assistant && guide.id === 'x' ? 'Requires a paid plan' : undefined;
    return active ? (
      <span aria-current="page" aria-description={paidDescription} className={`${shape} border-foreground font-bold`}>{contents}</span>
    ) : (
      <Link prefetch={false} href={guide.href + (assistant ? '' : originQuery)} aria-description={paidDescription} className={`${shape} border-input-edge/40 font-medium hover:border-foreground hover:bg-accent`}>
        {contents}
      </Link>
    );
  };
  const list = large ? (
    <GuidePickerList items={items} grouped={assistant} wide renderLink={renderGuide} />
  ) : (
    <ul className={assistant ? 'grid grid-cols-2 gap-2 sm:flex sm:flex-wrap' : 'flex flex-wrap gap-2'} role="list">
      {items.map(guide => (
        <li key={guide.id} className="min-w-0">
          {renderGuide(guide, <GuidePickerMarks item={guide} />, 'inline-flex h-full min-h-11 w-full items-center gap-2 rounded-xl border bg-card px-3 py-1.5 text-body')}
        </li>
      ))}
    </ul>
  );

  return (
    <>
      <nav aria-label="Related guides" className={css.cross}>
        <Link href={previous ? '/#example' : '/' + group}>
          <ArrowLeft size={16} aria-hidden="true" />
          {previous ? 'Back to comparison' : assistant ? 'AI assistants' : 'All networks'}
        </Link>
        {related && !linksInExample.includes(pair) ? (
          <Link href={pair}>
            {assistant ? mark(choice.first) : logo(choice.assistant)}
            {assistant ? networks[choice.first] : assistants[choice.assistant]} guide
          </Link>
        ) : null}
        {!related && preview ? (
          <Link
            href="/#example"
            onNavigate={() => choose(assistant ? { ...choice, assistant: id as App } : selectNet(choice, id as Net))}
          >
            Preview with {label} <ArrowRight size={15} aria-hidden="true" />
          </Link>
        ) : null}
        {previous ? <Link href={'/' + group}>{assistant ? 'All assistants' : 'All networks'}</Link> : null}
      </nav>
      <nav aria-label={assistant ? 'AI assistant guides' : 'Network guides'} className="mb-3 min-w-0 max-w-full">
        {large ? (
          <details key={id} className="group/guides">
            <summary className="mb-2 flex min-h-11 w-fit cursor-pointer list-none items-center gap-2 rounded-xl border border-input-edge/40 bg-card px-3 text-lead font-semibold hover:bg-accent [&::-webkit-details-marker]:hidden">
              {assistant ? 'Switch assistant' : 'Switch network'}
              <ChevronDown aria-hidden="true" className="size-4 group-open/guides:rotate-180" />
            </summary>
            {list}
          </details>
        ) : list}
      </nav>
    </>
  );
}
