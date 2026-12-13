import { proxyHopsWarning } from './lib/proxy-rules';

/** Runs once when the web app's server starts (Next.js calls it): says in the log when a setting leaves a gap. */
export function register(): void {
  const warning = proxyHopsWarning({ PROXY_SECRET: process.env.PROXY_SECRET, TRUSTED_PROXY_HOPS: process.env.TRUSTED_PROXY_HOPS });
  if (warning) console.warn(`[start] ${warning}`);
}
