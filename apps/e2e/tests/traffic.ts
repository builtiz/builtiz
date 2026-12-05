import { test as base, type BrowserContext, type Page, type Request } from '@playwright/test';
import { E2E } from '../ports.mjs';

/** One request a page made, as the browser sent it. */
export interface Sent {
  url: string;
  method: string;
  /** The page that was open when it left, by its address's path. */
  from: string;
  headers: Record<string, string>;
  body: string;
}

/** The hosts the browser may reach: the web app (the app and, as builtiz.com, the public pages). */
const OWN_HOSTS = new Set([new URL(E2E.appUrl).host, E2E.siteHost]);

export const isPostHog = (sent: Sent) => new URL(sent.url).hostname.endsWith('posthog.com');
export const isSentry = (sent: Sent) => new URL(sent.url).host === E2E.sentryHost;
export const isOwn = (sent: Sent) => sent.url.startsWith('data:') || sent.url.startsWith('blob:') || OWN_HOSTS.has(new URL(sent.url).host);

/**
 * Every request the browser makes, kept with its headers and body. Nothing leaves this machine: PostHog's and
 * Sentry's hosts are answered in the browser (so their code carries on as it would), and any other outside host is
 * refused. The tests then read what would have been sent.
 */
export class Traffic {
  readonly sent: Sent[] = [];

  static async watch(context: BrowserContext): Promise<Traffic> {
    const traffic = new Traffic();
    await context.route(
      (url) => !OWN_HOSTS.has(url.host),
      async (route) => {
        const url = new URL(route.request().url());
        if (url.host === E2E.sentryHost || url.hostname.endsWith('posthog.com')) {
          // Both read their answer as JSON, from another origin.
          await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{}' });
        } else {
          await route.abort('blockedbyclient');
        }
      },
    );
    context.on('request', (request) => void traffic.keep(request));
    return traffic;
  }

  private async keep(request: Request): Promise<void> {
    let from = '';
    try {
      from = new URL(request.frame().page().url()).pathname;
    } catch {}
    const entry: Sent = { url: request.url(), method: request.method(), from, headers: {}, body: '' };
    this.sent.push(entry);
    entry.body = request.postData() ?? '';
    try {
      entry.headers = await request.allHeaders();
    } catch {
      entry.headers = request.headers();
    }
  }

  /** What was sent from now on, for the steps that follow. */
  mark(): () => Sent[] {
    const start = this.sent.length;
    return () => this.sent.slice(start);
  }
}

/** Errors the page threw that nothing caught, and its console's errors. */
export function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(`page error: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  return errors;
}

export const test = base.extend<{ traffic: Traffic }>({
  traffic: async ({ context }, use) => {
    await use(await Traffic.watch(context));
  },
});

export { expect } from '@playwright/test';
