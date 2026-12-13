import { callersCountedTogether } from './lib/proxy-rules';

/** Runs once when the web app's server starts (Next.js calls it): says in the log when a setting leaves a gap. */
export function register(): void {
  if (callersCountedTogether({ PROXY_SECRET: process.env.PROXY_SECRET, TRUSTED_PROXY_HOPS: process.env.TRUSTED_PROXY_HOPS })) {
    console.warn(
      "[start] TRUSTED_PROXY_HOPS is 0, unset or not a whole number while PROXY_SECRET is set: the API cannot tell callers apart, so its limits on sign-in guesses count everyone together. Set it to the number of proxies in front of the web app that add the caller's address (1 on a host such as Vercel).",
    );
  }
}
