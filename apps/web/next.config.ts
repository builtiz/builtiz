import { join } from 'node:path';
import type { NextConfig } from 'next';
import { PHASE_PRODUCTION_BUILD } from 'next/constants';
import { phaseFrom, phaseMismatch } from './lib/site-phase';
import { SECURITY_HEADERS } from './lib/security-headers';
import { readSiteSettings, siteAddress } from './lib/site-host';

const config: NextConfig = {
  reactStrictMode: true,
  // The Next.js badge (development only) sits bottom right, off the account menu at the menu's foot.
  devIndicators: { position: 'bottom-right' },
  // Shared shapes and limits come from the workspace as source, so the web app builds without building them first.
  transpilePackages: ['@builtiz/contracts', '@builtiz/connectors'],
  // The public site's address, built into the app so its menu can link the privacy policy (empty without a site).
  env: { BUILTIZ_SITE_URL: siteAddress(process.env) ?? '' },
  // No framing, no type guessing, a short referrer: on every address of both hosts (lib/security-headers.ts).
  headers: async () => [{ source: '/:path*', headers: SECURITY_HEADERS }],
  // Dockerfile.web alone sets this: the build then also writes a folder that runs without node_modules.
  ...(process.env.BUILTIZ_STANDALONE === '1' ? { output: 'standalone' as const, outputFileTracingRoot: join(import.meta.dirname, '../..') } : {}),
};

/**
 * Before a build of a copy with public pages (`SITE_HOST` set), checks what the pages will say: the site's phase
 * comes from `SIGNUPS`, and the API must agree, so a page can never offer a trial while the API takes no accounts.
 * A copy without `SITE_HOST` (a self-hosted copy, CI) has no pages and skips the check.
 */
async function checkSite(): Promise<void> {
  const site = readSiteSettings(process.env);
  if (!site.siteHost) return;
  const phase = phaseFrom(process.env.SIGNUPS);

  const api = process.env.API_URL;
  if (!api) throw new Error('API_URL must be set when SITE_HOST is set: the build asks the API whether it takes new accounts.');
  const headers: Record<string, string> = {};
  if (process.env.PROXY_SECRET) headers['x-builtiz-proxy-secret'] = process.env.PROXY_SECRET;
  let signUps: unknown;
  // The API and the web app deploy together, so the API may be restarting: ask 3 times, 10 seconds apart.
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(new URL('/api/sign-in-options', api), { headers, signal: AbortSignal.timeout(15_000) });
      if (!response.ok) throw new Error(`it answered ${response.status}`);
      signUps = ((await response.json()) as { signUps?: unknown }).signUps;
      break;
    } catch (error) {
      if (attempt < 3) {
        await new Promise((resolve) => setTimeout(resolve, 10_000));
        continue;
      }
      throw new Error(`The build could not ask the API at ${api} whether it takes new accounts (${(error as Error).message}). The public pages are not built without that answer.`);
    }
  }
  if (signUps !== 'open' && signUps !== 'set_up' && signUps !== 'closed') {
    throw new Error('The API answered sign-in-options without a known signUps value, so the public pages are not built.');
  }
  const mismatch = phaseMismatch(phase, signUps);
  if (mismatch) throw mismatch;
}

export default async function nextConfig(phase: string): Promise<NextConfig> {
  if (phase === PHASE_PRODUCTION_BUILD) await checkSite();
  return config;
}
