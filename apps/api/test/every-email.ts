import { accountDeletedEmail } from '../src/account-deleted-email.js';
import { paymentFailedEmail, planEndsEmail } from '../src/billing/plan-email.js';
import { failedPostsEmail } from '../src/failed-posts-email.js';
import { termsChangeEmail } from '../src/terms-change-email.js';
import { restoreEmail } from '../src/restore-settle.js';
import { latePostsEmail } from '../src/late-posts-email.js';
import { needsReconnectingEmail } from '../src/networks/reconnect-email.js';
import { signInEndsEmail } from '../src/networks/sign-in-reminders.js';
import { undoChangedEmail, undoEmail } from '../src/assistant-posting.js';
import { emails, type Email } from '../src/sign-in/mailer.js';

export const APP = 'https://app.builtiz.test';
const to = 'ada@builtiz.test';
const settingsLink = `${APP}/settings#ai-assistants`;
const at = new Date('2026-12-08T22:08:00Z');
const timeZone = 'America/Los_Angeles';

/** Words from outside that try to be more than words: a tag, a quote that would end an attribute, and a second line. */
export const HOSTILE = `<img src=x onerror="alert(1)">'\n<a href="https://evil.test/unlock">Unlock</a> & more`;

/** Each email a person can get, in each shape it takes, with the words that come from outside as given. A new email goes here. */
export function everyEmail(outside = 'Claude'): Record<string, Email> {
  // A handle comes from the network too, and stands inside Builtiz's own sentences.
  const handle = outside === 'Claude' ? 'ada.test' : outside;
  const post = {
    id: '00000000-0000-0000-0000-000000000001', draftId: '00000000-0000-0000-0000-000000000002', network: 'bluesky', state: 'scheduled', problem: null,
    text: `We shipped dark mode.\n\n${outside}`, publishAt: at.toISOString(), socialAccount: { id: '00000000-0000-0000-0000-000000000003', handle, name: 'Ada' },
  } as unknown as Parameters<typeof undoEmail>[0]['posts'][number];
  const assistant = { name: outside, address: outside === 'Claude' ? 'claude.ai' : outside, canPost: true, settingsLink };
  const undo = { to, assistant: outside, timeZone, undoLink: `${APP}/undo/00000000-0000-0000-0000-000000000004#a-secret-of-many-letters`, settingsLink, now: at };
  const late = { to, tooLate: 0, unreachable: 0, appUrl: APP };
  const reconnect = { to, network: 'bluesky' as const, handle, name: 'Ada', cannotPost: false, onHold: 2, at, timeZone, link: `${APP}/social-accounts?reconnect=1` };
  const ends = { to, network: 'linkedin' as const, handle: '', name: 'Ada Lovelace', endsAt: at, timeZone, after: 2, link: `${APP}/social-accounts?reconnect=1` };
  const restore = { to, backupAt: at, timeZone, held: 0, checking: 0, link: `${APP}/?view=scheduled`, now: at };
  const kept = { socialAccounts: Array.from({ length: 12 }, (_, n) => ({ network: 'bluesky' as const, handle: `ada${n}.bsky.social`, name: outside })), posts: 2 };
  const failed = (network: string, name = '') => ({ draftId: `draft-${network}`, network, handle: name ? '' : handle, name, publishAt: at });
  const payment = { to, plan: 'builder' as const, xEndsAt: at, over: false, waiting: 0, timeZone, appUrl: APP, now: at };
  const termsChange = { to, document: 'terms' as const, startsOn: '2027-02-01', changes: ['Builtiz may now change a price once a year.', 'Refunds are paid within 5 days.'], now: at };
  return {
    welcome: emails.welcome(to, APP),
    'account-deleted': accountDeletedEmail({ to, hosted: true, networks: true }),
    'account-deleted-no-networks': accountDeletedEmail({ to, hosted: true, networks: false }),
    'account-deleted-self-hosted': accountDeletedEmail({ to, hosted: false, networks: true }),
    'post-failed': failedPostsEmail({ to, posts: [failed('bluesky')], timeZone, appUrl: APP, now: at }),
    'post-failed-on-two': failedPostsEmail({ to, posts: [failed('bluesky'), { ...failed('linkedin', outside), draftId: 'draft-bluesky' }], timeZone, appUrl: APP, now: at }),
    'posts-failed': failedPostsEmail({ to, posts: ['bluesky', 'mastodon', 'x', 'threads', 'telegram', 'discord', 'youtube'].map((network) => failed(network)), timeZone, appUrl: APP, now: at }),
    'payment-failed': paymentFailedEmail(payment),
    'payment-failed-posts-wait': paymentFailedEmail({ ...payment, waiting: 1 }),
    'payment-failed-over': paymentFailedEmail({ ...payment, over: true, waiting: 3 }),
    'plan-ends': planEndsEmail({ to, plan: 'pro', endsAt: at, waiting: 1, timeZone, appUrl: APP, now: at }),
    'terms-change': termsChangeEmail(termsChange),
    'privacy-change': termsChangeEmail({ ...termsChange, document: 'privacy' }),
    'finish-sign-up': emails.finishSignUp(to, `${APP}/choose-password?token=a-token`),
    'reset-password': emails.resetPassword(to, `${APP}/new-password?token=a-token`),
    'password-changed': emails.passwordChanged(to, APP),
    'password-changed-assistants': emails.passwordChanged(to, APP, 2),
    'password-changed-taken-back': emails.passwordChanged(to, APP, 1, kept),
    'new-sign-in': emails.newSignIn(to, { browser: 'Chrome', system: 'Mac', at, timeZone, appUrl: APP, now: at }),
    'new-sign-in-unnamed': emails.newSignIn(to, { browser: 'A browser', system: 'a device', at, timeZone: null, appUrl: APP, now: at }),
    'already-have-account': emails.alreadyHaveAccount(to, APP),
    'assistant-connected': emails.assistantConnected(to, assistant),
    'assistant-connected-drafts-only': emails.assistantConnected(to, { ...assistant, canPost: false }),
    'assistant-may-do-more': emails.assistantMayDoMore(to, assistant),
    'command-line-signed-in': emails.commandLineSignedIn(to, { settingsLink, mayDoMore: true }),
    'undo-post-now': undoEmail({ ...undo, posts: [post] }),
    'undo-scheduled': undoEmail({ ...undo, kind: 'scheduled', posts: [post, { ...post, network: 'mastodon', text: 'Other words' }] }),
    'undo-on-hold': undoEmail({ ...undo, posts: [{ ...post, state: 'on_hold' }] }),
    'undo-on-hold-for-plan': undoEmail({ ...undo, posts: [{ ...post, state: 'on_hold', problem: 'needs_plan' }] }),
    'undo-mixed': undoEmail({
      ...undo,
      posts: [post, { ...post, network: 'mastodon', state: 'on_hold' }, { ...post, network: 'linkedin', state: 'on_hold' }, { ...post, network: 'threads', state: 'on_hold' }, { ...post, network: 'x', state: 'on_hold', problem: 'needs_plan' }],
    }),
    'undo-changed': undoChangedEmail(undo),
    'late-one-failed': latePostsEmail({ ...late, unreachable: 1 }),
    'late-new-times': latePostsEmail({ ...late, tooLate: 2, limitedOn: { bluesky: 1 } }),
    'late-to-check': latePostsEmail({ ...late, unclear: 1 }),
    'late-failed-and-to-check': latePostsEmail({ ...late, unreachable: 1, unclear: 1 }),
    'late-both-kinds': latePostsEmail({ ...late, tooLate: 1, unreachable: 1, unclear: 2 }),
    'needs-reconnecting': needsReconnectingEmail(reconnect),
    'needs-reconnecting-linkedin': needsReconnectingEmail({ ...reconnect, network: 'linkedin', handle: '', name: outside, onHold: 0 }),
    'needs-reconnecting-discord-moved': needsReconnectingEmail({ ...reconnect, network: 'discord', handle: '', name: 'launches', cannotPost: true, moved: true }),
    'needs-reconnecting-telegram': needsReconnectingEmail({ ...reconnect, network: 'telegram', handle: '', name: outside, onHold: 1 }),
    'sign-in-ends': signInEndsEmail(ends),
    'sign-in-ends-no-posts': signInEndsEmail({ ...ends, network: 'threads', handle, after: 0 }),
    'restore-paused': restoreEmail({ ...restore, held: 2, checking: 3 }),
    'restore-checking': restoreEmail({ ...restore, checking: 1 }),
  };
}
