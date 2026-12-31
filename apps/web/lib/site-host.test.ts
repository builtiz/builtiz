import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SITE_PAGES } from './site-claims';
import { APP_ROUTES, SERVER_ROUTES, SHARED_ROUTES, hostPlan, isBrandFile, readSiteSettings, siteApiPaths, SITE_PREFIX, sameHost, type HostPlan } from './site-host';

const SITE = { siteHost: 'builtiz.com', appUrl: 'https://app.builtiz.com' };

function plan(host: string | null, pathname: string, search = '', settings: { siteHost: string | null; appUrl: string | null } = SITE, emailList = true): HostPlan {
  return hostPlan({ ...settings, host, pathname, search, emailList });
}

describe('hostPlan with no site (a self-hosted copy)', () => {
  const NONE = { siteHost: null, appUrl: null };

  it('changes nothing for the app', () => {
    for (const path of ['/', '/calendar', '/sign-in', '/api/me', '/drafts/new']) {
      expect(plan('localhost:3001', path, '', NONE)).toEqual({ kind: 'next', noindex: false });
    }
  });

  it('never answers the site pages, at their inner address or below it', () => {
    for (const path of ['/site', '/site/', '/site/pricing', '/SITE', '/%73ite', '/site%2Fpricing']) {
      expect(plan('localhost:3001', path, '', NONE)).toEqual({ kind: 'not-found' });
    }
  });
});

describe('robots.txt and sitemap.xml', () => {
  it('answers them from the site on the site host', () => {
    expect(plan('builtiz.com', '/robots.txt')).toEqual({ kind: 'rewrite', path: '/site/robots.txt', search: '' });
    expect(plan('builtiz.com', '/sitemap.xml')).toEqual({ kind: 'rewrite', path: '/site/sitemap.xml', search: '' });
  });

  it('leaves them to the app on the app host, which has neither and keeps noindex', () => {
    for (const path of ['/robots.txt', '/sitemap.xml']) {
      expect(plan('app.builtiz.com', path)).toEqual({ kind: 'next', noindex: true });
      expect(plan('app.builtiz.com', `/site${path}`)).toEqual({ kind: 'not-found' });
    }
  });

  it('leaves them to the app on a copy with no site', () => {
    const NONE = { siteHost: null, appUrl: null };
    expect(plan('localhost:3001', '/robots.txt', '', NONE)).toEqual({ kind: 'next', noindex: false });
    expect(plan('localhost:3001', '/site/sitemap.xml', '', NONE)).toEqual({ kind: 'not-found' });
  });

  it('has no robots or sitemap file at the app\'s root, so the app host never answers one', () => {
    const app = fileURLToPath(new URL('../app', import.meta.url));
    for (const name of ['robots.ts', 'robots.txt', 'sitemap.ts', 'sitemap.xml']) {
      expect(() => statSync(join(app, name))).toThrow();
    }
    expect(statSync(join(app, '(site)/site/robots.txt/route.ts')).isFile()).toBe(true);
    expect(statSync(join(app, '(site)/site/sitemap.xml/route.ts')).isFile()).toBe(true);
  });
});

describe('hostPlan on the site host', () => {
  it('serves the brand files and the home-screen icon as they are, on both hosts', () => {
    for (const path of ['/brand/story/puffin.webp', '/brand/story/draft.svg', '/brand/link-preview.png', '/brand/wordmark.svg', '/brand/icon.svg', '/apple-icon.png']) {
      expect(plan('builtiz.com', path)).toEqual({ kind: 'next', noindex: false });
      expect(plan('app.builtiz.com', path)).toEqual({ kind: 'next', noindex: true });
    }
    expect(isBrandFile('/brand/../site')).toBe(false);
    expect(isBrandFile('/brand/..')).toBe(false);
    expect(isBrandFile('/brand/.hidden')).toBe(false);
    expect(isBrandFile('/brand/sub/file.png')).toBe(false);
    expect(plan('builtiz.com', '/branding')).toEqual({ kind: 'rewrite', path: '/site/branding', search: '' });
  });

  it('answers the home page from the site', () => {
    expect(plan('builtiz.com', '/')).toEqual({ kind: 'rewrite', path: '/site', search: '' });
  });

  it('answers a page at its own address, keeping the query', () => {
    expect(plan('builtiz.com', '/pricing', '?billing=yearly')).toEqual({ kind: 'rewrite', path: '/site/pricing', search: '?billing=yearly' });
  });

  it('answers /assistants from the site, and sends the app\'s own /assistants/allow to the app', () => {
    for (const path of ['/assistants', '/assistants/', '/assistants/claude-code', '/Assistants']) {
      expect(plan('builtiz.com', path)).toEqual({ kind: 'rewrite', path: `/site${path}`, search: '' });
    }
    for (const path of ['/assistants/allow', '/assistants/Allow', '/assistants/%61llow', '/assistants/allow/', '/%61ssistants/%41LLOW', '/assistants%2Fallow', '/ASSISTANTS/allow']) {
      expect(plan('builtiz.com', path, '?request=1')).toEqual({ kind: 'redirect', url: `https://app.builtiz.com${path}?request=1` });
    }
    // On the app's host, /assistants/allow is the app's page as before, and nothing under /assistants is the site.
    expect(plan('app.builtiz.com', '/assistants/allow')).toEqual({ kind: 'next', noindex: true });
    // A terminal's code screen (builtiz login) is the app's too.
    expect(plan('builtiz.com', '/assistants/code')).toEqual({ kind: 'redirect', url: 'https://app.builtiz.com/assistants/code' });
    expect(plan('app.builtiz.com', '/assistants/code')).toEqual({ kind: 'next', noindex: true });
    expect(plan('app.builtiz.com', '/site/assistants')).toEqual({ kind: 'not-found' });
  });

  it('shares a name only with a route the app has, keeping every address the app answers under it', () => {
    const app = fileURLToPath(new URL('../app', import.meta.url));
    for (const [route, kept] of Object.entries(SHARED_ROUTES)) {
      expect(APP_ROUTES as readonly string[]).toContain(route);
      // Every folder the app has under the name, in any of its groups: a new one must be kept here, or the site
      // host would answer it with the site's not-found instead of sending it to the app.
      const appHas: string[] = [];
      for (const group of readdirSync(app).filter((entry) => entry.startsWith('(') && entry !== '(site)')) {
        const dir = join(app, group, route);
        if (!existsSync(dir)) continue;
        for (const entry of readdirSync(dir)) if (statSync(join(dir, entry)).isDirectory()) appHas.push(entry);
        expect(existsSync(join(dir, 'page.tsx')), `${group}/${route}/page.tsx would be the site's on its host`).toBe(false);
      }
      expect(appHas.sort()).toEqual([...kept].sort());
    }
  });

  it('keeps Paddle transaction links on the app host', () => {
    const query = '?_ptxn=txn_00000000000000000000000001';
    expect(plan('app.builtiz.com', '/pay', query)).toEqual({ kind: 'next', noindex: true });
    expect(plan('builtiz.com', '/pay', query)).toEqual({ kind: 'not-found' });
    expect(plan('www.builtiz.com', '/pay', query)).toEqual({ kind: 'not-found' });
  });

  it('sends every known app route to the app, path and query kept', () => {
    for (const route of APP_ROUTES.filter((name) => name !== 'pay' && !Object.hasOwn(SHARED_ROUTES, name))) {
      expect(plan('builtiz.com', `/${route}`, '?x=1')).toEqual({ kind: 'redirect', url: `https://app.builtiz.com/${route}?x=1` });
    }
    expect(plan('builtiz.com', '/drafts/1d2e')).toEqual({ kind: 'redirect', url: 'https://app.builtiz.com/drafts/1d2e' });
    expect(plan('builtiz.com', '/sign-in/')).toEqual({ kind: 'redirect', url: 'https://app.builtiz.com/sign-in/' });
  });

  it('passes on no call to the API but the site\'s own: the others get the site not-found', () => {
    expect(plan('builtiz.com', '/api/early-access')).toEqual({ kind: 'next', noindex: false });
    expect(siteApiPaths(true)).toEqual(['/api/early-access', '/api/tools/mastodon-limit']);
    expect(plan('builtiz.com', '/api/tools/mastodon-limit')).toEqual({ kind: 'next', noindex: false });
    for (const path of ['/api/tools/mastodon-limit/', '/api/tools/mastodon-limits', '/api/tools', '/api/tools/x']) {
      expect(plan('builtiz.com', path)).toEqual({ kind: 'rewrite', path: `/site${path}`, search: '' });
    }
    for (const path of ['/api/early-access/', '/api/early-access/x', '/API/early-access', '/api/%65arly-access', '/api/early-access%2F']) {
      expect(plan('builtiz.com', path)).toEqual({ kind: 'rewrite', path: `/site${path}`, search: '' });
    }
    expect(plan('builtiz.com', '/api/me')).toEqual({ kind: 'rewrite', path: '/site/api/me', search: '' });
    expect(plan('builtiz.com', '/api/auth/callback/google', '?code=1')).toEqual({ kind: 'rewrite', path: '/site/api/auth/callback/google', search: '?code=1' });
  });

  it('passes on no call to the API while the email list is closed (no privacy page)', () => {
    // The Mastodon lookup saves nothing, so it stays.
    expect(siteApiPaths(false)).toEqual(['/api/tools/mastodon-limit']);
    expect(plan('builtiz.com', '/api/early-access', '', SITE, false)).toEqual({ kind: 'rewrite', path: '/site/api/early-access', search: '' });
    // The privacy page exists (26 Nov 2026), so by default the site passes on its one call.
    expect(hostPlan({ ...SITE, host: 'builtiz.com', pathname: '/api/early-access', search: '' })).toEqual({ kind: 'next', noindex: false });
  });

  it('gives an unknown address the site not-found, inside the site', () => {
    expect(plan('builtiz.com', '/nothing-here')).toEqual({ kind: 'rewrite', path: '/site/nothing-here', search: '' });
    // Names an object has on its own prototype are unknown addresses too, never a shared or app route.
    for (const path of ['/constructor', '/__proto__', '/toString', '/hasOwnProperty/x']) {
      expect(plan('builtiz.com', path)).toEqual({ kind: 'rewrite', path: `/site${path}`, search: '' });
    }
  });

  it('does not open the inner address a second time', () => {
    // `/site` on the site host is an unknown page there, so it lands on /site/site, which the site does not have.
    expect(plan('builtiz.com', '/site')).toEqual({ kind: 'rewrite', path: '/site/site', search: '' });
  });

  it('matches the host whatever its case, port or final dot', () => {
    for (const host of ['BUILTIZ.COM', 'builtiz.com:443', 'builtiz.com.', 'Builtiz.Com.:8080']) {
      expect(plan(host, '/')).toEqual({ kind: 'rewrite', path: '/site', search: '' });
    }
  });

  it('builds the redirect from the setting, never from the request', () => {
    const result = plan('builtiz.com', '/calendar', '?next=https://evil.example');
    expect(result).toEqual({ kind: 'redirect', url: 'https://app.builtiz.com/calendar?next=https://evil.example' });
    if (result.kind === 'redirect') expect(new URL(result.url).host).toBe('app.builtiz.com');
  });

  it('keeps a path that would climb or change host inside the app', () => {
    const result = plan('builtiz.com', '/sign-in//evil.example');
    if (result.kind !== 'redirect') throw new Error('expected a redirect');
    expect(new URL(result.url).host).toBe('app.builtiz.com');
  });
});

describe('welcome on the app host', () => {
  it('serves the welcome at the root of the configured app for a signed-out read', () => {
    for (const host of ['app.builtiz.com', 'APP.BUILTIZ.COM:443', 'app.builtiz.com.']) {
      expect(hostPlan({ ...SITE, host, pathname: '/', search: '', signedOutRead: true }))
        .toEqual({ kind: 'rewrite', path: '/welcome', search: '', noindex: true });
    }
  });

  it('serves the welcome for campaign links to the signed-out app root', () => {
    const input = { ...SITE, host: 'app.builtiz.com', pathname: '/', signedOutRead: true };
    for (const search of [
      '?utm_source=directory',
      '?utm_source=directory&utm_medium=referral&utm_campaign=launch',
      '?gclid=example&fbclid=example',
      '?%75tm_campaign=example&utm_term=calendar',
    ]) {
      expect(hostPlan({ ...input, search })).toEqual({ kind: 'rewrite', path: '/welcome', search: '', noindex: true });
      expect(hostPlan({ ...input, search, signedOutRead: false })).toEqual({ kind: 'next', noindex: true });
      expect(hostPlan({ ...input, search, pathname: '/calendar' })).toEqual({ kind: 'next', noindex: true });
    }
  });

  it('keeps the normal host plan for other paths, hosts and authenticated requests', () => {
    const input = { ...SITE, host: 'app.builtiz.com', pathname: '/', search: '', signedOutRead: true };
    for (const change of [
      { signedOutRead: false },
      { pathname: '/calendar' },
      { search: '?view=failed' },
      { search: '?view=scheduled' },
      { search: '?view=posted' },
      { search: '?utm_source=directory&view=failed' },
      { search: '?utm_campaign=launch&next=%2Fsettings%2Fplan' },
      { search: '?marketing=unknown' },
      { pathname: '/assistants/allow' },
      { pathname: '/api/me' },
      { pathname: '/pay', search: '?_ptxn=txn_example' },
      { host: 'preview.example' },
    ]) {
      expect(hostPlan({ ...input, ...change })).toEqual({ kind: 'next', noindex: true });
    }
    expect(hostPlan({ ...input, siteHost: null, appUrl: null })).toEqual({ kind: 'next', noindex: false });
    expect(hostPlan({ ...input, siteHost: null })).toEqual({ kind: 'next', noindex: false });
    expect(hostPlan({ ...input, host: 'builtiz.com' })).toEqual({ kind: 'rewrite', path: '/site', search: '' });
  });
});

describe('hostPlan on www before the site host', () => {
  it('sends every address to the site itself, never the app', () => {
    expect(plan('www.builtiz.com', '/', '')).toEqual({ kind: 'redirect', url: 'https://builtiz.com/' });
    expect(plan('WWW.builtiz.com:443', '/api/me', '?a=1')).toEqual({ kind: 'redirect', url: 'https://builtiz.com/api/me?a=1' });
  });
});

describe('hostPlan on any other host, while a site host is set', () => {
  it('serves the app and tells search engines not to list it', () => {
    for (const host of ['app.builtiz.com', 'builtiz-web.vercel.app', null]) {
      expect(plan(host, '/')).toEqual({ kind: 'next', noindex: true });
      expect(plan(host, '/api/me')).toEqual({ kind: 'next', noindex: true });
    }
  });

  it('treats a host that only looks like the site as another host', () => {
    for (const host of ['builtiz.com.evil.example', 'xbuiltiz.com', 'evil-builtiz.com', 'builtiz.co']) {
      expect(plan(host, '/')).toEqual({ kind: 'next', noindex: true });
    }
  });

  it('never answers the site pages at their inner address', () => {
    for (const path of ['/site', '/site/pricing', '/Site/']) {
      expect(plan('app.builtiz.com', path)).toEqual({ kind: 'not-found' });
    }
  });
});

describe('sameHost', () => {
  it('compares host names only', () => {
    expect(sameHost('builtiz.com:3001', 'builtiz.com')).toBe(true);
    expect(sameHost('[::1]:3001', '[::1]')).toBe(true);
    expect(sameHost(null, 'builtiz.com')).toBe(false);
    expect(sameHost('', 'builtiz.com')).toBe(false);
  });
});

describe('readSiteSettings', () => {
  it('is no site when SITE_HOST is unset or empty', () => {
    expect(readSiteSettings({})).toEqual({ siteHost: null, appUrl: null });
    expect(readSiteSettings({ SITE_HOST: ' ', APP_URL: 'https://app.builtiz.com' })).toEqual({ siteHost: null, appUrl: null });
  });

  it('reads the host name and the app address', () => {
    expect(readSiteSettings({ SITE_HOST: 'Builtiz.com', APP_URL: 'https://app.builtiz.com' })).toEqual({ siteHost: 'builtiz.com', appUrl: 'https://app.builtiz.com' });
  });

  it('refuses a site host without the app address to send app routes to', () => {
    expect(() => readSiteSettings({ SITE_HOST: 'builtiz.com' })).toThrow(/APP_URL/);
    expect(() => readSiteSettings({ SITE_HOST: 'builtiz.com', APP_URL: 'https://app.builtiz.com/path' })).toThrow(/APP_URL/);
  });

  it('refuses a site host that is an address rather than a host name', () => {
    expect(() => readSiteSettings({ SITE_HOST: 'https://builtiz.com', APP_URL: 'https://app.builtiz.com' })).toThrow(/SITE_HOST/);
  });

  it('refuses an app address on the site host itself', () => {
    expect(() => readSiteSettings({ SITE_HOST: 'builtiz.com', APP_URL: 'https://builtiz.com' })).toThrow(/APP_URL/);
  });
});

/** Every top-level address the app answers, read from its folders: route groups are opened, the rest are names. */
function topLevelRoutes(dir: string): string[] {
  const names: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (!statSync(path).isDirectory()) continue;
    if (entry.startsWith('(') && entry.endsWith(')')) names.push(...topLevelRoutes(path));
    else if (!entry.startsWith('_')) names.push(entry);
  }
  return names;
}

describe('the app routes the site host sends away', () => {
  const app = fileURLToPath(new URL('../app', import.meta.url));
  const routes = topLevelRoutes(app).filter((name) => name !== 'api' && name !== SITE_PREFIX.slice(1) && !(SERVER_ROUTES as readonly string[]).includes(name));

  it('name every top-level route of the app, so a new one never shows on the site host', () => {
    expect(routes.length).toBeGreaterThan(5);
    for (const route of routes) expect(APP_ROUTES, `add "${route}" to APP_ROUTES in lib/site-host.ts`).toContain(route);
  });

  it('name no route the app does not have', () => {
    for (const route of APP_ROUTES) expect(routes, `"${route}" is no longer an app route`).toContain(route);
  });

  it('never share a name with a public page, which would be sent to the app', () => {
    for (const page of SITE_PAGES) expect(APP_ROUTES).not.toContain(page.href.split('/')[1]);
  });

  it('keep the site under one inner address that is not an app route', () => {
    expect(topLevelRoutes(join(app, '(site)'))).toEqual([SITE_PREFIX.slice(1)]);
    expect(APP_ROUTES).not.toContain(SITE_PREFIX.slice(1));
  });
});
