/**
 * How AI assistants sign in: the parts of the sign-in library's OAuth server Builtiz uses, and the rest closed.
 * docs/architecture.md, "AI assistants".
 */

/**
 * What an assistant can be allowed. `drafts`: read social accounts and posts, write drafts. `posts`: schedule,
 * post now and unschedule ("Schedule after you confirm in the chat"). "Drafts only" is `drafts` without `posts`.
 * `openid` and `offline_access` are the sign-in's own: who the person is, and staying connected past 15 minutes.
 */
export const ASSISTANT_SCOPES = ['openid', 'offline_access', 'drafts', 'posts'] as const;

/** The scopes each choice on the permission screen grants. The `assistants` row is the live setting; this is its ceiling. */
export function scopesFor(canPost: boolean): string[] {
  return canPost ? [...ASSISTANT_SCOPES] : ASSISTANT_SCOPES.filter((scope) => scope !== 'posts');
}

/**
 * The library's OAuth addresses an assistant's own server calls, with no browser, no cookie and no `origin`: the
 * token, registering itself, and handing a token back. Each is protected by what the OAuth rules ask (PKCE, the
 * code being single use, the token's audience), not by `origin`.
 */
export const ASSISTANT_SERVER_PATHS = new Set(['/api/auth/oauth2/token', '/api/auth/oauth2/register', '/api/auth/oauth2/revoke', '/api/auth/device/code']);

/** The public signing keys, read by an assistant's server with no cookie. */
export const SIGNING_KEYS_PATH = '/api/auth/jwks';

/**
 * The library's addresses Builtiz never uses, closed so there is less to attack. Its public signing keys (`/jwks`)
 * stay open: the description names them, and an app that asked for `openid` checks its id token with them.
 * `userinfo`, `introspection` and `end_session` are still named in the description (the library cannot leave them
 * out) and answer "not found"; no assistant uses them. The permission screen's Allow and
 * Not now go through Builtiz's own route (assistants.controller.ts), which calls the library's consent from inside
 * the API; nothing else of the library's client, consent or session tools is reachable.
 */
export const CLOSED_ASSISTANT_PATHS = [
  '/token',
  '/oauth2/consent',
  '/oauth2/continue',
  '/oauth2/introspect',
  '/oauth2/userinfo',
  '/oauth2/end-session',
  '/oauth2/end-session/confirm',
  '/oauth2/create-client',
  '/oauth2/get-client',
  '/oauth2/public-client',
  '/oauth2/public-client-prelogin',
  '/oauth2/get-clients',
  '/oauth2/update-client',
  '/oauth2/client/rotate-secret',
  '/oauth2/client/rotate-keys',
  '/oauth2/delete-client',
  '/oauth2/get-consent',
  '/oauth2/get-consents',
  '/oauth2/update-consent',
  '/oauth2/delete-consent',
  // A terminal's code (`builtiz login`) is asked for at `/device/code` and collected at `/oauth2/token`. The library's
  // own screens for it are closed: Builtiz's Allow (assistants.controller.ts) writes the assistant's row with the yes.
  // `/device/token` would give a full sign-in, which no assistant ever holds.
  '/device',
  '/device/approve',
  '/device/deny',
  '/device/token',
];

/**
 * Limits per caller address on the assistants' sign-in. Every Claude user's assistant calls from one address block
 * (study.md, section 5), so the token route is counted generously; registering is counted tightly, since a script
 * could fill the clients table.
 */
export const ASSISTANT_TOKEN_ROUTES = {
  '/oauth2/token': { window: 60, max: 600 },
  '/oauth2/register': { window: 60, max: 10 },
  '/oauth2/revoke': { window: 60, max: 120 },
  '/oauth2/authorize': { window: 60, max: 60 },
  // A terminal asks for one code per sign-in; a script asking for many would fill the table.
  '/device/code': { window: 60, max: 10 },
};

/**
 * Builtiz's own command-line tool (`builtiz login`), one app Builtiz makes itself rather than one that registers:
 * a terminal's code has no return address to show beside a name, so only this app may sign in with a code.
 */
export const COMMAND_LINE_CLIENT_ID = 'builtiz-command-line';

/** The grant a terminal collects its key with, once the person allowed its code (RFC 8628). */
export const DEVICE_CODE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code';

/** How long a terminal's code can be allowed, and how often the command line may ask whether it was. */
export const DEVICE_CODE_MINUTES = 10;
export const DEVICE_CODE_POLL_SECONDS = 5;
