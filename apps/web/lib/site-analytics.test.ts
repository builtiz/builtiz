import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ANALYTICS_IDLE_TIMEOUT_MS,
  analyticsKey,
  browserSaysNo,
  keepOnly,
  POSTHOG_HOST,
  POSTHOG_SETTINGS,
  resetAnalyticsForTests,
  scheduleAnalyticsStart,
  SENT_FIELDS,
  SITE_EVENTS,
  countToolUse,
  siteEvent,
  sitePageView,
  startAnalytics,
  type AnalyticsClient,
} from './site-analytics';
import { sitemapPaths, sitemapXml } from './site-crawl';
import { siteMap } from './site-map';

/** The addresses counted: the sitemap's, as the site's layout hands them over. */
const PAGES = new Set(sitemapPaths());

// A made-up project key in PostHog's shape.
const PROJECT = 'phc_example';
const BROWSER = { doNotTrack: null, globalPrivacyControl: false };

function fakeClient() {
  const sent: string[] = [];
  const client: AnalyticsClient & { settings?: Record<string, unknown> } = {
    init: vi.fn((_key: string, settings: Record<string, unknown>) => {
      client.settings = settings;
    }),
    capture: vi.fn((event: string) => {
      sent.push(event);
    }),
  };
  return { client, sent };
}

beforeEach(() => resetAnalyticsForTests());
afterEach(() => vi.unstubAllGlobals());

describe('analytics is off until the key is set', () => {
  it('reads only a PostHog project key', () => {
    expect(analyticsKey(undefined)).toBeNull();
    expect(analyticsKey('')).toBeNull();
    expect(analyticsKey('   ')).toBeNull();
    expect(analyticsKey('not-a-key')).toBeNull();
    expect(analyticsKey(` ${PROJECT} `)).toBe(PROJECT);
  });

  it('with no key, never fetches PostHog and counts nothing', async () => {
    const load = vi.fn();
    expect(await startAnalytics({ pages: [...PAGES], key: analyticsKey(undefined), browser: BROWSER, load })).toBeNull();
    siteEvent(SITE_EVENTS.demoTyped);
    await Promise.resolve();
    expect(load).not.toHaveBeenCalled();
  });

  it('with Do Not Track or Global Privacy Control, never fetches PostHog', async () => {
    for (const browser of [{ doNotTrack: '1' }, { doNotTrack: 'yes' }, { windowDoNotTrack: '1' }, { msDoNotTrack: '1' }, { doNotTrack: 'unspecified', windowDoNotTrack: 'yes' }, { globalPrivacyControl: true }, undefined]) {
      resetAnalyticsForTests();
      const load = vi.fn();
      expect(await startAnalytics({ pages: [...PAGES], key: PROJECT, browser, load })).toBeNull();
      expect(load).not.toHaveBeenCalled();
    }
    expect(browserSaysNo({ doNotTrack: '0', globalPrivacyControl: false })).toBe(false);
    expect(browserSaysNo({ doNotTrack: null, windowDoNotTrack: null, msDoNotTrack: '0', globalPrivacyControl: false })).toBe(false);
  });

  it('with a key, starts PostHog once with the decided settings and the allowlist', async () => {
    const { client, sent } = fakeClient();
    const load = vi.fn(async () => client);
    await startAnalytics({ pages: [...PAGES], key: PROJECT, browser: BROWSER, load });
    await startAnalytics({ pages: [...PAGES], key: PROJECT, browser: BROWSER, load });
    expect(load).toHaveBeenCalledTimes(1);
    expect(client.init).toHaveBeenCalledWith(PROJECT, expect.objectContaining({ before_send: expect.any(Function) }));
    siteEvent(SITE_EVENTS.launchJoined);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sent).toEqual(['site_launch_joined']);
  });

  it('can count repeated launch form successes without a bar click or any form data', async () => {
    const { client } = fakeClient();
    await startAnalytics({ pages: [...PAGES], key: PROJECT, browser: BROWSER, load: async () => client });
    siteEvent(SITE_EVENTS.launchJoined);
    siteEvent(SITE_EVENTS.launchJoined);
    await Promise.resolve();
    expect(vi.mocked(client.capture).mock.calls).toEqual([['site_launch_joined'], ['site_launch_joined']]);
  });

  it('sends an event counted before it started once it starts, and drops it when off', async () => {
    siteEvent(SITE_EVENTS.demoTyped);
    siteEvent(SITE_EVENTS.demoTyped);
    const { client, sent } = fakeClient();
    await startAnalytics({ pages: [...PAGES], key: PROJECT, browser: BROWSER, load: async () => client });
    expect(sent).toEqual(['site_demo_typed']);

    resetAnalyticsForTests();
    siteEvent(SITE_EVENTS.demoTyped);
    const load = vi.fn();
    await startAnalytics({ pages: [...PAGES], key: null, browser: BROWSER, load });
    expect(load).not.toHaveBeenCalled();
  });

  it('counts a free tool once per page, however much is typed, and never what', async () => {
    const at = (href: string) => {
      vi.stubGlobal('window', { location: { href } });
      vi.stubGlobal('document', { referrer: '' });
    };
    const { client } = fakeClient();
    await startAnalytics({ pages: [...PAGES], key: PROJECT, browser: BROWSER, load: async () => client });
    at('https://builtiz.com/tools/social-post-checker?text=PRIVATE_MARKER#PRIVATE_MARKER');
    countToolUse();
    countToolUse();
    at('https://builtiz.com/tools/social-link-checker');
    countToolUse();
    at('https://builtiz.com/tools/social-post-checker');
    countToolUse();
    await Promise.resolve();
    const calls = vi.mocked(client.capture).mock.calls;
    expect(calls.map(([event, properties]) => [event, properties?.$pathname])).toEqual([
      ['site_tool_used', '/tools/social-post-checker'],
      ['site_tool_used', '/tools/social-link-checker'],
    ]);
    expect(JSON.stringify(calls)).not.toContain('PRIVATE_MARKER');
  });

  it('a PostHog code that fails to load breaks nothing', async () => {
    expect(await startAnalytics({ pages: [...PAGES], key: PROJECT, browser: BROWSER, load: () => Promise.reject(new Error('blocked')) })).toBeNull();
    expect(() => siteEvent(SITE_EVENTS.launchClicked)).not.toThrow();
  });
});

describe('the decided settings', () => {
  it('keeps nothing in the browser, makes no person profiles, captures no clicks and records no sessions', () => {
    expect(POSTHOG_SETTINGS).toMatchObject({
      api_host: 'https://eu.i.posthog.com',
      cookieless_mode: 'always',
      persistence: 'memory',
      person_profiles: 'never',
      autocapture: false,
      disable_session_recording: true,
      disable_surveys: true,
      advanced_disable_flags: true,
      disable_external_dependency_loading: true,
      capture_pageview: false,
      // Where a visit came from rides on each event only when this is on; it is kept in memory, never in storage.
      save_referrer: true,
    });
    expect(POSTHOG_HOST).toMatch(/^https:\/\/eu\./);
  });

  it('names exactly four site events', () => {
    expect(Object.values(SITE_EVENTS)).toEqual(['site_demo_typed', 'site_launch_clicked', 'site_launch_joined', 'site_tool_used']);
  });
});

describe('what leaves the page', () => {
  const MARKER = 'MARKER-post-text-7f3a and maya@example.com';

  it('drops any field not on the list, so typed text and addresses can never be sent', () => {
    const out = keepOnly({
      event: SITE_EVENTS.demoTyped,
      properties: { $pathname: '/', text: MARKER, email: 'maya@example.com', $el_text: MARKER, $session_id: 'abc', $elements: [{ text: MARKER }] },
      $set: { email: 'maya@example.com' },
      $set_once: { first: MARKER },
    }, PAGES);
    expect(out).not.toBeNull();
    expect(JSON.stringify(out)).not.toContain('MARKER');
    expect(JSON.stringify(out)).not.toContain('maya@');
    expect(Object.keys(out!.properties)).toEqual(['$pathname']);
  });

  it.each(['utm_source', 'utm_medium', 'utm_campaign'])('drops free text in %s even when the page URL is clean', (field) => {
    for (const value of ['maya@example.com', 'maya%40example.com', MARKER, '1234567890', 'visitor-42', ['social'], { email: MARKER }, null]) {
      for (const event of ['$pageview', ...Object.values(SITE_EVENTS)]) {
        const out = keepOnly({ event, properties: { $pathname: '/', [field]: value } }, PAGES);
        expect(out?.properties).toEqual({ $pathname: '/' });
      }
    }
  });

  it.each(['instagram', 'threads', 'tiktok', 'youtube'])('retains public %s campaign sources without user tags', (utm_source) => {
    const properties = { $pathname: '/', utm_source, utm_medium: 'social', utm_campaign: 'build-in-public' };
    const tagged = { ...properties, utm_content: MARKER, utm_term: 'visitor-42' };
    expect(keepOnly({ event: '$pageview', properties: tagged }, PAGES)?.properties).toEqual(properties);
  });

  it('keeps known public campaign labels only in the field they belong to', () => {
    const tags = { utm_source: 'github', utm_medium: 'referral', utm_campaign: 'profile-kit' };
    const properties = { $pathname: '/', ...tags };
    expect(keepOnly({ event: '$pageview', properties }, PAGES)?.properties).toEqual(properties);
    const mixed = { ...properties, utm_source: 'profile-kit', utm_campaign: 'github' };
    expect(keepOnly({ event: '$pageview', properties: mixed }, PAGES)?.properties).toEqual({ $pathname: '/', utm_medium: 'referral' });
  });

  it('cuts the page address to its path and the referrer to its host', () => {
    const out = keepOnly({
      event: '$pageview',
      properties: { $pathname: '/privacy', $current_url: 'https://builtiz.com/privacy?email=maya@example.com#who', $referrer: 'https://news.example/item?id=1' },
    }, PAGES);
    expect(out!.properties).toEqual({ $pathname: '/privacy', $current_url: 'https://builtiz.com/privacy', $referrer: 'https://news.example/' });
  });

  it('sends no event that is not the page view or a site event', () => {
    for (const event of ['$autocapture', '$pageleave', '$identify', '$set', '$snapshot', '$exception', 'survey shown', '$web_vitals']) {
      expect(keepOnly({ event, properties: { $pathname: '/' } }, PAGES)).toBeNull();
    }
    expect(keepOnly(null, PAGES)).toBeNull();
  });

  it('counts only the site\'s real pages, never an address someone typed', () => {
    expect(keepOnly({ event: '$pageview', properties: { $pathname: '/terms' } }, PAGES)).not.toBeNull();
    expect(keepOnly({ event: '$pageview', properties: { $pathname: '/terms/' } }, PAGES)).not.toBeNull();
    for (const $pathname of ['/my-secret-launch-plan', '/site', '/calendar', '', undefined]) {
      expect(keepOnly({ event: '$pageview', properties: { $pathname } }, PAGES)).toBeNull();
    }
  });

  it('counts every page the sitemap lists, the networks and each network\'s page too, and nothing more', () => {
    const listed = [...sitemapXml('https://builtiz.com').matchAll(/<loc>https:\/\/builtiz\.com([^<]*)<\/loc>/g)].map((match) => match[1]);
    expect([...PAGES].sort()).toEqual(listed.sort());
    expect(PAGES.has('/networks')).toBe(true);
    for (const page of siteMap().filter((one) => one.group === 'networks')) {
      expect(keepOnly({ event: '$pageview', properties: { $pathname: page.href } }, PAGES)).not.toBeNull();
      expect(keepOnly({ event: '$pageview', properties: { $pathname: `${page.href}/` } }, PAGES)).not.toBeNull();
    }
  });

  it('sends where a visit came from as a host only: the referring site, never its page or what follows a question mark', () => {
    const out = keepOnly(
      { event: '$pageview', properties: { $pathname: '/', $referrer: 'https://news.example/item?id=1&q=secret', $referring_domain: 'news.example', $initial_referrer: 'x', oppref: 'y' } },
      PAGES,
    );
    expect(out?.properties).toEqual({ $pathname: '/', $referrer: 'https://news.example/', $referring_domain: 'news.example' });
  });

  it('lists no field that could hold what a person typed', () => {
    for (const field of SENT_FIELDS) expect(field).not.toMatch(/text|email|input|value|el_|set|elements|ip/i);
  });

  // The privacy policy names each of these (app/(site)/site/privacy/page.tsx, "Visits to the public pages"). A field
  // added here is a change to that page in the same pull request.
  it('sends exactly the fields the privacy policy names', () => {
    expect([...SENT_FIELDS].sort()).toEqual(
      [
        'token', '$lib', '$lib_version', 'distinct_id', '$cookieless_mode', '$process_person_profile',
        '$current_url', '$host', '$pathname', '$referrer', '$referring_domain', 'utm_source', 'utm_medium', 'utm_campaign',
        '$raw_user_agent', '$browser', '$browser_version', '$os', '$device_type', '$screen_width', '$screen_height',
        '$viewport_width', '$viewport_height', '$browser_language', '$timezone', '$time', '$insert_id',
      ].sort(),
    );
  });
});


describe('analytics starts outside the page load work', () => {
  function browser(readyState: string, idle = true) {
    let load: (() => void) | undefined;
    let idleCallback: (() => void) | undefined;
    let timerCallback: (() => void) | undefined;
    const source = {
      document: { readyState },
      addEventListener: vi.fn((_type: 'load', listener: () => void) => { load = listener; }),
      removeEventListener: vi.fn(),
      requestIdleCallback: idle ? vi.fn((callback: () => void) => { idleCallback = callback; return 7; }) : undefined,
      cancelIdleCallback: idle ? vi.fn() : undefined,
      setTimeout: vi.fn((callback: () => void) => { timerCallback = callback; return 11 as unknown as ReturnType<typeof setTimeout>; }),
      clearTimeout: vi.fn(),
    };
    return { source, load: () => load?.(), idle: () => idleCallback?.(), timer: () => timerCallback?.() };
  }

  it('waits for load and an idle window, with a bounded timeout', () => {
    const run = vi.fn();
    const waiting = browser('loading');
    const cancel = scheduleAnalyticsStart(run, waiting.source);
    expect(waiting.source.requestIdleCallback).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();

    waiting.load();
    expect(waiting.source.requestIdleCallback).toHaveBeenCalledWith(expect.any(Function), { timeout: ANALYTICS_IDLE_TIMEOUT_MS });
    expect(run).not.toHaveBeenCalled();
    waiting.idle();
    expect(run).toHaveBeenCalledTimes(1);

    cancel();
    expect(waiting.source.removeEventListener).toHaveBeenCalledWith('load', expect.any(Function));
    expect(waiting.source.cancelIdleCallback).toHaveBeenCalledWith(7);
  });

  it('uses the next task without requestIdleCallback and cancels it on unmount', () => {
    const run = vi.fn();
    const fallback = browser('complete', false);
    const cancel = scheduleAnalyticsStart(run, fallback.source);
    expect(fallback.source.setTimeout).toHaveBeenCalledWith(expect.any(Function), 0);
    expect(run).not.toHaveBeenCalled();

    cancel();
    fallback.timer();
    expect(run).not.toHaveBeenCalled();
    expect(fallback.source.clearTimeout).toHaveBeenCalledWith(11);
  });

  it('starts immediately when a real event is queued before the fallback task', async () => {
    const { client, sent } = fakeClient();
    const fallback = browser('complete', false);
    scheduleAnalyticsStart(() => {
      void startAnalytics({ pages: [...PAGES], key: PROJECT, browser: BROWSER, load: async () => client });
    }, fallback.source);
    siteEvent(SITE_EVENTS.demoTyped);
    expect(fallback.source.clearTimeout).toHaveBeenCalledWith(11);
    await Promise.resolve();
    await Promise.resolve();
    expect(sent).toEqual(['site_demo_typed']);
    fallback.timer();
    expect(sent).toEqual(['site_demo_typed']);
  });

  it('keeps the original page view, campaign and conversion when the route changes before import', async () => {
    const { client } = fakeClient();
    let finishLoad: ((value: AnalyticsClient) => void) | undefined;
    let start!: ReturnType<typeof startAnalytics>;
    const load = vi.fn(() => new Promise<AnalyticsClient>((resolve) => { finishLoad = resolve; }));
    const location = {
      href: 'https://builtiz.com/networks/x?utm_source=x&utm_medium=social&utm_campaign=launch',
    };
    vi.stubGlobal('window', { location });
    vi.stubGlobal('document', { referrer: 'https://example.test/from?visitor=42' });

    const waiting = browser('complete');
    const cancel = scheduleAnalyticsStart(() => {
      start = startAnalytics({ pages: [...PAGES], key: PROJECT, browser: BROWSER, load });
    }, waiting.source);

    sitePageView();
    siteEvent(SITE_EVENTS.launchClicked);
    location.href = 'https://builtiz.com/pricing';
    sitePageView();
    cancel();
    expect(load).toHaveBeenCalledTimes(1);

    // The import finishes on the later route, but both original captures retain their own sanitized attribution.
    finishLoad?.(client);
    await start;
    const original = {
      $current_url: 'https://builtiz.com/networks/x',
      $pathname: '/networks/x',
      $referrer: 'https://example.test/',
      utm_source: 'x',
      utm_medium: 'social',
      utm_campaign: 'launch',
    };
    expect(vi.mocked(client.capture).mock.calls).toEqual([
      ['$pageview', original],
      [SITE_EVENTS.launchClicked, original],
      ['$pageview', {
        $current_url: 'https://builtiz.com/pricing',
        $pathname: '/pricing',
        $referrer: 'https://example.test/',
      }],
    ]);

    const beforeSend = client.settings?.before_send as (event: {
      event: string;
      properties: Record<string, unknown>;
    }) => { properties: Record<string, unknown> } | null;
    expect(beforeSend({ event: '$pageview', properties: original })?.properties).toEqual({
      $current_url: 'https://builtiz.com/networks/x',
      $pathname: '/networks/x',
      $referrer: 'https://example.test/',
      utm_source: 'x',
      utm_medium: 'social',
      utm_campaign: 'launch',
    });
  });

  it('starts already queued conversions as soon as the scheduler registers', async () => {
    const { client, sent } = fakeClient();
    const load = vi.fn(async () => client);
    const context = { $pathname: '/networks/x', $current_url: 'https://builtiz.com/networks/x' };

    // The page view and a click can be queued before the layout's passive effect registers.
    sitePageView(context);
    siteEvent(SITE_EVENTS.launchClicked, context);
    const source = browser('loading');
    const cancel = scheduleAnalyticsStart(() => {
      void startAnalytics({ pages: [...PAGES], key: PROJECT, browser: BROWSER, load });
    }, source.source);

    expect(load).toHaveBeenCalledTimes(1);
    cancel();
    source.load();
    source.idle();
    await Promise.resolve();
    expect(sent).toEqual(['$pageview', SITE_EVENTS.launchClicked]);
    expect(source.source.requestIdleCallback).not.toHaveBeenCalled();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it.each([
    { key: null, privacy: BROWSER },
    { key: PROJECT, privacy: { doNotTrack: '1' } },
    { key: PROJECT, privacy: { globalPrivacyControl: true } },
  ])('keeps the privacy gate when a conversion predates the scheduler: %j', async ({ key, privacy }) => {
    siteEvent(SITE_EVENTS.launchClicked);
    const load = vi.fn();
    const run = vi.fn(() => startAnalytics({ pages: [...PAGES], key, browser: privacy, load }));
    const source = browser('complete');
    scheduleAnalyticsStart(run, source.source);
    expect(run).toHaveBeenCalledTimes(1);
    await expect(run.mock.results[0]?.value).resolves.toBeNull();
    expect(source.source.requestIdleCallback).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
  });

  it('starts a queued conversion immediately, before document load or exit', async () => {
    const { client } = fakeClient();
    const load = vi.fn(async () => client);
    const waiting = browser('loading');
    const cancel = scheduleAnalyticsStart(() => {
      void startAnalytics({ pages: [...PAGES], key: PROJECT, browser: BROWSER, load });
    }, waiting.source);

    siteEvent(SITE_EVENTS.launchClicked, {
      $current_url: 'https://builtiz.com/networks/x?utm_source=x&utm_content=visitor-42',
      $pathname: '/networks/x',
      $referrer: 'https://example.test/from?visitor=42',
      utm_source: 'x',
    });
    expect(load).toHaveBeenCalledTimes(1);
    cancel();
    await Promise.resolve();

    expect(load).toHaveBeenCalledTimes(1);
    expect(client.capture).toHaveBeenCalledWith(SITE_EVENTS.launchClicked, {
      $current_url: 'https://builtiz.com/networks/x',
      $pathname: '/networks/x',
      $referrer: 'https://example.test/',
      utm_source: 'x',
    });
    waiting.load();
    expect(waiting.source.requestIdleCallback).not.toHaveBeenCalled();
    waiting.idle();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('cancels before load without scheduling the analytics import', () => {
    const run = vi.fn();
    const waiting = browser('loading');
    const cancel = scheduleAnalyticsStart(run, waiting.source);
    cancel();
    waiting.load();
    waiting.idle();
    expect(waiting.source.requestIdleCallback).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });
});
