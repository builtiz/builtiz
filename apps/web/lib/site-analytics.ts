/**
 * Counting visits to the public pages (builtiz.com), as plain rules with tests (site-analytics.test.ts). Decided 2 Dec
 * 2026 (the measurement slice, its site part): PostHog on its EU Cloud, with no cookies, nothing kept in the browser,
 * no person profiles, no autocapture and no session replay. `components/site/site-analytics.tsx` only does what
 * these say. The app (app.builtiz.com) loads none of this.
 *
 * Off until PostHog's project key is set at build (`NEXT_PUBLIC_POSTHOG_KEY`): with no key, the PostHog code is never
 * fetched and no request leaves the page. A browser that sends Do Not Track or Global Privacy Control sends nothing.
 *
 * What is sent is an allowlist (`keepOnly`): the page view and the four site events below, each with only the fields
 * in `SENT_FIELDS`. Anything else PostHog's code would add is dropped before sending, so what a person types (the
 * demo's post, an email address) can never ride along.
 */
import type { PostHogConfig } from 'posthog-js';

/** PostHog's EU Cloud, where the data is stored (Frankfurt). Fixed: the region is decided, not a setting. */
export const POSTHOG_HOST = 'https://eu.i.posthog.com';

/*
 * The addresses that are counted are the sitemap's (`sitemapPaths` in lib/site-crawl.ts), and nothing else. The site's
 * layout reads them on the server at build, as the sitemap is built, and hands them to `startAnalytics`: the network
 * pages' words and the assistants' list stay out of the browser's code.
 */

/**
 * The four things the site counts besides page views: three decided 2 Dec (the acquisition dashboard: visit, demo,
 * launch list) and the use of a free tool (29 Dec). None carries a property of its own.
 */
export const SITE_EVENTS = {
  /** The first key typed in the demo on a page load. Never what was typed. */
  demoTyped: 'site_demo_typed',
  /** "Email me at launch" pressed in the bar. */
  launchClicked: 'site_launch_clicked',
  /** The launch form reported success, including a repeat submission. Never the address. */
  launchJoined: 'site_launch_joined',
  /** A free tool used, once per page (`countToolUse`). The page's address says which. Never what was typed or chosen. */
  toolUsed: 'site_tool_used',
} as const;

export type SiteEvent = (typeof SITE_EVENTS)[keyof typeof SITE_EVENTS];

/** The events that may leave the page: the page view and the four above. */
export const SENT_EVENTS: ReadonlySet<string> = new Set(['$pageview', ...Object.values(SITE_EVENTS)]);

// Campaign tags come from arbitrary links. Keep only public labels, never a visitor-specific value.
// Add the label here before sharing a new link. Unknown tags do not prevent counting the visit.
const CAMPAIGN_LABELS = new Map<string, ReadonlySet<string>>([
  ['utm_source', new Set([
    'bluesky', 'bsky', 'discord', 'instagram', 'linkedin', 'mastodon', 'telegram', 'threads', 'tiktok', 'x', 'twitter', 'youtube',
    'github', 'hackernews', 'hn', 'producthunt', 'reddit', 'newsletter',
    'claude', 'chatgpt', 'codex', 'mcp', 'google', 'bing', 'duckduckgo',
  ])],
  ['utm_medium', new Set(['social', 'organic', 'referral', 'email', 'directory', 'community', 'profile', 'docs'])],
  ['utm_campaign', new Set(['launch', 'early-access', 'profile-kit', 'build-in-public', 'release', 'free-tools', 'assistants'])],
]);

/**
 * Every field an event may carry, each named in the privacy policy and the pull request. Any other field is dropped.
 * The page's address is cut to its path (`pagePath`) and the referrer to its host (`referrerHost`) first.
 */
export const SENT_FIELDS: ReadonlySet<string> = new Set([
  // Which project and which library: PostHog needs these to accept the event.
  'token',
  '$lib',
  '$lib_version',
  // Cookieless counting: PostHog's servers swap this marker for a daily code made from the visit (no id in the browser).
  'distinct_id',
  '$cookieless_mode',
  '$process_person_profile',
  // Which page, from where.
  '$current_url',
  '$host',
  '$pathname',
  '$referrer',
  '$referring_domain',
  ...CAMPAIGN_LABELS.keys(),
  // The browser's own description of itself: PostHog's servers need it, with the IP address, to make the daily code
  // that counts visitors without cookies, and drop a cookieless event without it. PostHog does not keep it.
  '$raw_user_agent',
  // The browser and screen, as general kinds.
  '$browser',
  '$browser_version',
  '$os',
  '$device_type',
  '$screen_width',
  '$screen_height',
  '$viewport_width',
  '$viewport_height',
  '$browser_language',
  '$timezone',
  // When, and a number that stops one event counting twice.
  '$time',
  '$insert_id',
]);

/** The settings PostHog starts with. Each one is a decision: a test pins them. */
export const POSTHOG_SETTINGS = {
  api_host: POSTHOG_HOST,
  // No cookies and nothing in local or session storage; visitors are counted on PostHog's servers instead.
  cookieless_mode: 'always',
  persistence: 'memory',
  person_profiles: 'never',
  // Only the page view and the three site events: no clicks, no copied text, no form fields.
  autocapture: false,
  rageclick: false,
  capture_dead_clicks: false,
  capture_heatmaps: false,
  capture_exceptions: false,
  capture_performance: false,
  // The site queues one sanitized page view per Next route. This preserves the route that existed before a deferred
  // import resolves; SiteAnalytics follows later history changes with usePathname.
  capture_pageview: false,
  capture_pageleave: false,
  // Each event goes at once: at most a page view and three events a visit, and none lost when the visitor leaves.
  request_batching: false,
  // Nothing else is asked of PostHog or loaded from it: no replay, surveys, flags, tours, chats or extra scripts.
  disable_session_recording: true,
  disable_surveys: true,
  disable_product_tours: true,
  disable_conversations: true,
  disable_web_experiments: true,
  advanced_disable_flags: true,
  disable_external_dependency_loading: true,
  // On: PostHog's code adds the referrer to each event only when it saves it, and it saves it in memory only
  // (`persistence: 'memory'`). `keepOnly` cuts it to its host; `$referring_domain` is that host. Off, no event said
  // where a visit came from, so the "Where visits come from" tile had nothing (found 8 Dec 2026, building it).
  save_referrer: true,
} as const satisfies Partial<PostHogConfig>;

/** The project key from the build's settings, or `null` when analytics is off. */
export function analyticsKey(raw: string | undefined): string | null {
  const key = raw?.trim() ?? '';
  return /^phc_[A-Za-z0-9]+$/.test(key) ? key : null;
}

/**
 * What a browser says about tracking. Do Not Track is read from each place a browser has kept it: `navigator.doNotTrack`
 * (most), `window.doNotTrack` (older Safari and Edge) and `navigator.msDoNotTrack` (Internet Explorer).
 */
export interface BrowserPrivacy {
  doNotTrack?: string | null;
  windowDoNotTrack?: string | null;
  msDoNotTrack?: string | null;
  globalPrivacyControl?: boolean;
}

/** Whether the browser asks not to be tracked: Do Not Track in any of its places, or Global Privacy Control. */
export function browserSaysNo(browser: BrowserPrivacy | undefined): boolean {
  if (!browser) return true;
  const no = (value: string | null | undefined) => value === '1' || value === 'yes';
  return no(browser.doNotTrack) || no(browser.windowDoNotTrack) || no(browser.msDoNotTrack) || browser.globalPrivacyControl === true;
}

/** The browser's privacy signals, read from the page (`undefined` outside a browser). */
export function readBrowserPrivacy(): BrowserPrivacy | undefined {
  if (typeof navigator === 'undefined') return undefined;
  const nav = navigator as Navigator & { msDoNotTrack?: string | null; globalPrivacyControl?: boolean };
  const win = typeof window === 'undefined' ? undefined : (window as Window & { doNotTrack?: string | null });
  return { doNotTrack: nav.doNotTrack, windowDoNotTrack: win?.doNotTrack ?? null, msDoNotTrack: nav.msDoNotTrack ?? null, globalPrivacyControl: nav.globalPrivacyControl === true };
}

/** At most this long after load before analytics starts when the browser never becomes idle. */
export const ANALYTICS_IDLE_TIMEOUT_MS = 2_000;

/** The small browser surface used to move the analytics import out of the page's load work. */
export interface AnalyticsBrowser {
  document: { readyState: string };
  addEventListener(type: 'load', listener: () => void, options?: { once: boolean }): void;
  removeEventListener(type: 'load', listener: () => void): void;
  requestIdleCallback?: (callback: () => void, options: { timeout: number }) => number;
  cancelIdleCallback?: (handle: number) => void;
  setTimeout(callback: () => void, timeout: number): ReturnType<typeof setTimeout>;
  clearTimeout(handle: ReturnType<typeof setTimeout>): void;
}

/**
 * Run analytics only after the page load and an idle window. The timeout keeps the page view bounded on a busy page;
 * browsers without requestIdleCallback start in the next task after load. A real conversion starts pending work
 * immediately, before a cross-document exit can discard it; unmounting cancels only visit-only pending work.
 */
export function scheduleAnalyticsStart(
  run: () => void,
  browser: AnalyticsBrowser = window as unknown as AnalyticsBrowser,
): () => void {
  let stopped = false;
  let began = false;
  let idleHandle: number | undefined;
  let timerHandle: ReturnType<typeof setTimeout> | undefined;
  const runOnce = () => {
    if (stopped || began) return;
    began = true;
    if (finishDeferredStart === runOnce) finishDeferredStart = null;
    if (idleHandle !== undefined) browser.cancelIdleCallback?.(idleHandle);
    if (timerHandle !== undefined) browser.clearTimeout(timerHandle);
    run();
  };
  const start = () => {
    if (stopped || began) return;
    if (browser.requestIdleCallback) {
      idleHandle = browser.requestIdleCallback(runOnce, { timeout: ANALYTICS_IDLE_TIMEOUT_MS });
    } else {
      timerHandle = browser.setTimeout(runOnce, 0);
    }
  };
  finishDeferredStart = runOnce;
  // A conversion may already be waiting before the layout effect registered its scheduler.
  if (waiting.some(({ event }) => event !== '$pageview')) runOnce();
  else if (browser.document.readyState === 'complete') start();
  else browser.addEventListener('load', start, { once: true });
  return () => {
    if (finishDeferredStart === runOnce) finishDeferredStart = null;
    stopped = true;
    browser.removeEventListener('load', start);
    if (idleHandle !== undefined) browser.cancelIdleCallback?.(idleHandle);
    if (timerHandle !== undefined) browser.clearTimeout(timerHandle);
  };
}

/** The address with no query or fragment, so nothing typed after a question mark is sent. */
export function pagePath(url: unknown): string | undefined {
  if (typeof url !== 'string') return undefined;
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return undefined;
  }
}

/** The referrer cut to its host (`https://news.example/`), or `$direct`. */
export function referrerHost(url: unknown): string {
  if (typeof url !== 'string') return '$direct';
  try {
    return `${new URL(url).origin}/`;
  } catch {
    return '$direct';
  }
}

export interface OutgoingEvent {
  event: string;
  properties: Record<string, unknown>;
  [other: string]: unknown;
}

/**
 * The last step before PostHog sends an event: drops events not in `SENT_EVENTS`, keeps only `SENT_FIELDS`, and cuts
 * the page's address and the referrer down. Returns `null` for an event that must not be sent.
 */
export function keepOnly<T extends OutgoingEvent>(event: T | null, pages: ReadonlySet<string>): T | null {
  if (!event || !SENT_EVENTS.has(event.event)) return null;
  // Only the site's real pages are counted: an address that is not one (the not-found page) may be words someone typed.
  const path = event.properties?.$pathname;
  if (typeof path !== 'string' || !pages.has(path.length > 1 ? path.replace(/\/$/, '') : path)) return null;
  const properties: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(event.properties ?? {})) {
    if (!SENT_FIELDS.has(field)) continue;
    const labels = CAMPAIGN_LABELS.get(field);
    if (labels && (typeof value !== 'string' || !labels.has(value))) continue;
    properties[field] = value;
  }
  if ('$current_url' in properties) properties.$current_url = pagePath(properties.$current_url);
  if ('$referrer' in properties) properties.$referrer = referrerHost(properties.$referrer);
  // Fields PostHog keeps beside the properties (`$set`, `$set_once`) hold person data: never sent.
  const { $set: _set, $set_once: _setOnce, ...rest } = event;
  return { ...rest, properties } as T;
}

/** Whether to load PostHog at all on this page load. */
export function shouldLoad(key: string | null, browser: BrowserPrivacy | undefined): key is string {
  return key !== null && !browserSaysNo(browser);
}

/** The part of PostHog's client the site uses. */
export interface AnalyticsClient {
  init(key: string, settings: Record<string, unknown>): unknown;
  capture(event: string, properties?: Record<string, unknown>): unknown;
}

export interface SiteEventContext extends Record<string, unknown> {
  $current_url?: string;
  $pathname?: string;
  $referrer?: string;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
}

type CapturedEvent = '$pageview' | SiteEvent;

interface WaitingEvent {
  event: CapturedEvent;
  properties: SiteEventContext;
}

let started: Promise<AnalyticsClient | null> | null = null;
/** Events counted before `startAnalytics` ran, with the route attribution from the moment they happened. */
let waiting: WaitingEvent[] = [];
/** Starts a deferred client immediately when a real conversion is queued, so an early document exit cannot lose it. */
let finishDeferredStart: (() => void) | null = null;

/** Reduce attribution before it enters the memory-only queue, not only immediately before network send. */
function sanitizeSiteEventContext(input: SiteEventContext): SiteEventContext {
  const properties: SiteEventContext = {};
  const currentUrl = pagePath(input.$current_url);
  if (currentUrl) properties.$current_url = currentUrl;
  if (typeof input.$pathname === 'string') properties.$pathname = input.$pathname;
  if ('$referrer' in input) properties.$referrer = referrerHost(input.$referrer);
  for (const [field, labels] of CAMPAIGN_LABELS) {
    const value = input[field];
    if (typeof value === 'string' && labels.has(value)) properties[field] = value;
  }
  return properties;
}

/** Public route and allowlisted campaign labels at the instant an event happened; no arbitrary query value survives. */
export function readSiteEventContext(): SiteEventContext {
  if (typeof window === 'undefined') return {};
  const url = new URL(window.location.href);
  return sanitizeSiteEventContext({
    $current_url: url.href,
    $pathname: url.pathname,
    $referrer: document.referrer,
    utm_source: url.searchParams.get('utm_source') ?? undefined,
    utm_medium: url.searchParams.get('utm_medium') ?? undefined,
    utm_campaign: url.searchParams.get('utm_campaign') ?? undefined,
  });
}

function captureSiteEvent(client: AnalyticsClient, event: CapturedEvent, properties: SiteEventContext): void {
  if (Object.keys(properties).length > 0) client.capture(event, properties);
  else client.capture(event);
}

/**
 * Starts counting once per page load, if `shouldLoad` says so: only then is `load` called, which fetches PostHog's
 * code. Returns the started client, or `null` when analytics is off.
 */
export function startAnalytics(input: {
  key: string | null;
  browser: BrowserPrivacy | undefined;
  load: () => Promise<AnalyticsClient>;
  /** The site's pages, as the sitemap lists them: an event on any other address is not sent. */
  pages: readonly string[];
}): Promise<AnalyticsClient | null> {
  if (started) return started;
  const early = waiting;
  waiting = [];
  if (!shouldLoad(input.key, input.browser)) {
    started = Promise.resolve(null);
    return started;
  }
  const key = input.key;
  const pages: ReadonlySet<string> = new Set(input.pages);
  started = input
    .load()
    .then((client) => {
      client.init(key, { ...POSTHOG_SETTINGS, before_send: (event: OutgoingEvent | null) => keepOnly(event, pages) });
      for (const { event, properties } of early) captureSiteEvent(client, event, properties);
      return client;
    })
    .catch(() => null);
  return started;
}

/** Counts one sanitized page view for the current Next route, even when the client is still deferred. */
export function sitePageView(properties: SiteEventContext = readSiteEventContext()): void {
  properties = sanitizeSiteEventContext(properties);
  if (!started) {
    const last = waiting.at(-1);
    if (last?.event !== '$pageview' || last.properties.$current_url !== properties.$current_url) {
      waiting.push({ event: '$pageview', properties });
    }
    return;
  }
  void started.then((client) => { if (client) captureSiteEvent(client, '$pageview', properties); }).catch(() => undefined);
}

/** Counts one site event, if analytics started. Never waits for it and never fails the page. */
export function siteEvent(event: SiteEvent, properties: SiteEventContext = readSiteEventContext()): void {
  properties = sanitizeSiteEventContext(properties);
  if (!started) {
    if (!waiting.some((one) => one.event === event)) waiting.push({ event, properties });
    // A conversion may be followed by a cross-document exit, where React cleanup is not guaranteed to run.
    finishDeferredStart?.();
    return;
  }
  void started.then((client) => { if (client) captureSiteEvent(client, event, properties); }).catch(() => undefined);
}

/** The tool pages counted since the page loaded. The site moves between pages without loading again, so by address. */
const toolsCounted = new Set<string>();

/**
 * Counts that the free tool on this page was used, once per page however much a person types. Call it only from what a
 * person does (types, picks a file, presses the tool's button), never when the page fills a field by itself.
 */
export function countToolUse(): void {
  const properties = readSiteEventContext();
  const path = properties.$pathname ?? '';
  if (toolsCounted.has(path)) return;
  toolsCounted.add(path);
  siteEvent(SITE_EVENTS.toolUsed, properties);
}

/** For tests only: forget the started client. */
export function resetAnalyticsForTests(): void {
  started = null;
  waiting = [];
  finishDeferredStart = null;
  toolsCounted.clear();
}
