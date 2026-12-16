/**
 * Headers sent with every page and answer of the web app, on the public site's host and the app's host alike
 * (`next.config.ts` sets them for every address and names no host).
 *
 * - No page of Builtiz may be drawn inside a frame, by anyone: the screen where a person allows an AI assistant to
 *   post, and sign-in, must never sit under another site's page. `frame-ancestors` is the rule browsers follow
 *   today and `X-Frame-Options` the older one; both are sent. Neither limits what a Builtiz page itself may frame
 *   (a payment provider's checkout frame sits inside our page, which this does not touch).
 * - A browser never guesses a file's type from its bytes.
 * - Another site learns only that a visit came from Builtiz, never which page.
 *
 * The policy holds `frame-ancestors` alone on purpose: a full content policy (scripts, styles, connections) is its
 * own piece of work, with each page checked against it.
 */
export const SECURITY_HEADERS: Array<{ key: string; value: string }> = [
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
];
