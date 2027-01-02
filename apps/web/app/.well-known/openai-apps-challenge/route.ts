import { readSiteSettings } from '../../../lib/site-host';

export const dynamic = 'force-dynamic';

/** Public proof of control for the app host. This is separate from sign-in and never forwarded to the API. */
export function GET(request: Request): Response {
  const headers = {
    'content-type': 'text/plain; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'x-robots-tag': 'noindex',
  };
  const challenge = process.env.OPENAI_APPS_CHALLENGE;
  const { appUrl } = readSiteSettings(process.env);
  // Return exactly one opaque, printable token. A missing or malformed value must never produce a successful proof.
  if (!challenge || /[^!-~]/.test(challenge) || !appUrl?.startsWith('https://') ||
      request.headers.get('host')?.toLowerCase() !== new URL(appUrl).host) {
    return new Response(null, { status: 404, headers });
  }
  return new Response(challenge, { headers });
}
