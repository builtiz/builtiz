/** Calls to the sign-in routes through the web app's proxy. Each answers a plain outcome, never the library's own words. */

import { isDevices, isMe, NOT_THROUGH_THE_APP, isSignInOptions, type Device, type Me, type SignInNetwork, type SignInOptions } from '@builtiz/contracts';
import { CLIENT_HEADER, CLIENT_HEADER_VALUE } from './proxy-rules';
import { refusedForNotSignedIn } from './refused';

export type Outcome =
  | { kind: 'ok' }
  /** The email and password do not match (the same for an unknown email). */
  | { kind: 'wrong' }
  /** Right password, but the email is not confirmed yet. A new link was sent. */
  | { kind: 'unconfirmed' }
  /** Too many tries. `seconds` is how long to wait, when the API said. */
  | { kind: 'too_many'; seconds: number | null }
  /** A link that has run out or was used, or a password the API does not take. */
  | { kind: 'refused'; needsSetupCode?: true }
  /** Refused before the password was looked at: the call did not come from Builtiz's own address. */
  | { kind: 'not_here' }
  /** Builtiz did not answer. */
  | { kind: 'unreachable' };

async function call(method: 'GET' | 'POST', path: string, body?: object): Promise<Response | null> {
  try {
    return await fetch(`/api/${path}`, {
      method,
      cache: 'no-store',
      headers: method === 'POST' ? { 'content-type': 'application/json', [CLIENT_HEADER]: CLIENT_HEADER_VALUE } : undefined,
      ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
    });
  } catch {
    return null;
  }
}

async function outcomeOf(response: Response | null): Promise<Outcome> {
  if (!response || response.status >= 500) return { kind: 'unreachable' };
  if (response.ok) return { kind: 'ok' };
  if (response.status === 429) {
    const wait = Number(response.headers.get('retry-after'));
    return { kind: 'too_many', seconds: Number.isFinite(wait) && wait > 0 ? wait : null };
  }
  if (response.status === 401) return { kind: 'wrong' };
  if (response.status === 403) {
    const answer = (await response.json().catch(() => null)) as { code?: unknown; message?: unknown } | null;
    if (answer?.code === 'EMAIL_NOT_VERIFIED') return { kind: 'unconfirmed' };
    // A first account can be refused for the email itself, even with a valid set-up code.
    if (answer?.code === 'needs_setup_code') return { kind: 'refused', needsSetupCode: true };
    // Only this one refusal means "opened at another address". Every other refusal keeps the screen's own words.
    if (answer?.message === NOT_THROUGH_THE_APP) return { kind: 'not_here' };
    return { kind: 'refused' };
  }
  return { kind: 'refused' };
}

const post = async (path: string, body?: object) => outcomeOf(await call('POST', path, body));

/** For calls only a signed-in person makes: a "not signed in" answer is told to the session, which shows the way back in. */
function whileSignedIn(response: Response | null): Response | null {
  if (response?.status === 401) refusedForNotSignedIn();
  return response;
}
const postSignedIn = async (path: string, body?: object) => outcomeOf(whileSignedIn(await call('POST', path, body)));

/** Who is signed in. `null` when nobody is. Throws when Builtiz did not answer. */
export async function fetchMe(): Promise<Me | null> {
  const response = await call('GET', 'me');
  if (response?.status === 401) return null;
  if (!response?.ok) throw new Error('Builtiz did not answer.');
  const me: unknown = await response.json();
  if (!isMe(me)) throw new Error('Builtiz gave an answer this app cannot read.');
  return me;
}

/** What the sign-in screen shows. `null` when Builtiz did not answer. */
export async function fetchSignInOptions(): Promise<SignInOptions | null> {
  const response = await call('GET', 'sign-in-options');
  if (!response?.ok) return null;
  const options: unknown = await response.json().catch(() => null);
  return isSignInOptions(options) ? options : null;
}

export const signIn = (email: string, password: string) => post('auth/sign-in/email', { email, password });
/** A copy with no email: email and password at once. Answered the same whether or not the email has an account; it never signs in by itself. */
export const createAccount = (email: string, password: string) => post('auth/sign-up/email', { email, password, name: '' });
/**
 * Create account on a copy that sends email: only the email. Answered the same whether or not it has an account; the
 * link it sends opens `/choose-password`. Refused on a new copy when this browser has no set-up code.
 */
export const startSignUp = (email: string) => post('auth/sign-up/start', { email });

/** Whose link this is: its email, or `dead` when it ran out or was used. */
export async function peekSignUp(token: string): Promise<{ kind: 'ok'; email: string } | { kind: 'dead' } | { kind: 'unreachable' }> {
  const response = await call('POST', 'auth/sign-up/peek', { token });
  if (!response || response.status >= 500 || response.status === 429) return { kind: 'unreachable' };
  const answer = (await response.json().catch(() => null)) as { email?: unknown } | null;
  return response.ok && typeof answer?.email === 'string' ? { kind: 'ok', email: answer.email } : { kind: 'dead' };
}

export type FinishOutcome = Outcome | { kind: 'dead' } | { kind: 'taken' } | { kind: 'closed' } | { kind: 'needs_code' };

/** Chooses the password from the link: makes the account and signs this browser in. */
export async function finishSignUp(token: string, password: string): Promise<FinishOutcome> {
  const response = await call('POST', 'auth/sign-up/finish', { token, password });
  if (response && (response.status === 400 || response.status === 403)) {
    const code = ((await response.clone().json().catch(() => null)) as { code?: unknown } | null)?.code;
    if (code === 'link_dead') return { kind: 'dead' };
    if (code === 'account_exists') return { kind: 'taken' };
    if (code === 'sign_ups_closed') return { kind: 'closed' };
    if (code === 'needs_setup_code') return { kind: 'needs_code' };
  }
  return outcomeOf(response);
}
export const requestReset = (email: string) => post('auth/request-password-reset', { email });
export const saveNewPassword = (token: string, newPassword: string) => post('auth/reset-password', { token, newPassword });
export const changePassword = (currentPassword: string, newPassword: string) => postSignedIn('auth/change-password', { currentPassword, newPassword });
export const setFirstPassword = (password: string) => postSignedIn('password', { password });
export const enterSetupCode = (code: string) => post('setup', { code });
export const signOutEverywhereElse = () => postSignedIn('auth/revoke-other-sessions');

/** Ends this browser's sign-in. Throws when Builtiz did not answer, so nothing is emptied on a guess. */
export async function endSession(): Promise<void> {
  const outcome = await post('auth/sign-out');
  // Signed out, or already not signed in: either way this browser's sign-in is over, and what it remembers is
  // emptied. Any other answer (no answer, too many tries, a refusal) leaves the cookie as it was, so nothing here
  // is emptied on a guess.
  if (outcome.kind !== 'ok' && outcome.kind !== 'wrong') throw new Error('Builtiz did not sign out.');
}

/** Where to send the browser to sign in at a network. `null` when Builtiz did not answer or the network is not set up. */
export async function networkSignInAddress(network: SignInNetwork, comeBackTo: string): Promise<string | null> {
  const response = await call('POST', 'auth/sign-in/social', { provider: network, callbackURL: comeBackTo, errorCallbackURL: `/sign-in?next=${encodeURIComponent(comeBackTo)}` });
  if (!response?.ok) return null;
  const answer = (await response.json().catch(() => null)) as { url?: unknown } | null;
  return typeof answer?.url === 'string' ? answer.url : null;
}

/** The browsers this person is signed in on. `null` when Builtiz did not answer. */
export async function fetchDevices(): Promise<Device[] | null> {
  const response = whileSignedIn(await call('GET', 'devices'));
  if (!response?.ok) return null;
  const devices: unknown = await response.json().catch(() => null);
  return isDevices(devices) ? devices : null;
}

/** Signs one other device out. */
export async function signOutDevice(id: string): Promise<Outcome> {
  try {
    const response = await fetch(`/api/devices/${id}`, { method: 'DELETE', cache: 'no-store', headers: { [CLIENT_HEADER]: CLIENT_HEADER_VALUE } });
    return outcomeOf(whileSignedIn(response));
  } catch {
    return { kind: 'unreachable' };
  }
}

/** The ways this person signs in: `credential` for a password, or a network's name. `null` when Builtiz did not answer. */
export async function fetchSignInMethods(): Promise<string[] | null> {
  const response = whileSignedIn(await call('GET', 'auth/list-accounts'));
  if (!response?.ok) return null;
  const rows: unknown = await response.json().catch(() => null);
  if (!Array.isArray(rows)) return null;
  return rows.map((row: unknown) => (typeof row === 'object' && row !== null ? String((row as { providerId?: unknown }).providerId ?? '') : '')).filter(Boolean);
}

/** Where to send the browser to add a network to this account. `null` when it could not be started. */
export async function connectNetworkAddress(network: SignInNetwork): Promise<string | null> {
  const response = whileSignedIn(await call('POST', 'auth/link-social', { provider: network, callbackURL: '/settings', errorCallbackURL: '/settings' }));
  if (!response?.ok) return null;
  const answer = (await response.json().catch(() => null)) as { url?: unknown } | null;
  return typeof answer?.url === 'string' ? answer.url : null;
}
