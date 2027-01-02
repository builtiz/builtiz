/**
 * What the web app's proxy passes on to the API, as plain rules with tests.
 * Browsers call the web app's own address; the proxy passes on only the calls
 * named here, so the API has no address a browser can reach that is not on
 * this list. The route file only does what these rules say.
 */

import { NOT_THROUGH_THE_APP } from '@builtiz/contracts';
import { NETWORKS, RULES, type Network } from '@builtiz/connectors/rules';
import { emailListOpen } from './site-pages';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A network's name, or a one-time link's token: letters, digits, `-` and `_`. No dot, so a path can never climb with `..`. */
const WORD = /^[A-Za-z0-9_-]{1,512}$/;

/** A page of this app says so on every call that changes something. Another site cannot add a header to a form. */
export const CLIENT_HEADER = 'x-builtiz-client';
export const CLIENT_HEADER_VALUE = 'web';

/** How the browser made a call (`sec-fetch-mode`), passed on by the proxy in a header of its own (app/api route). */
export const FETCH_MODE_HEADER = 'x-builtiz-fetch-mode';

export type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

/**
 * What the proxy passes on from the browser's call: the signed-in person's cookie, where the call came from, the
 * browser's description of itself (for the devices list), and the account the call is meant for. The last one
 * matters: without it the API cannot refuse a call a stale tab sends under another person's cookie.
 */
export const PASSED_ON = ['cookie', 'origin', 'user-agent', 'x-builtiz-account'] as const;

export interface Call {
  method: string;
  /** The parts of the path after `/api/`. */
  path: string[];
  /** The calling site, when the browser names one. */
  origin: string | null;
  /** This app's own address, and the host the browser asked for. */
  ownOrigin: string;
  host: string | null;
  contentType: string | null;
  clientHeader: string | null;
  /** How the browser describes where the call came from: `same-origin`, `same-site`, `cross-site` or `none`. */
  fetchSite: string | null;
  /** Whether "Email me at launch" takes addresses; by default, whether the privacy page exists (lib/site-pages.ts). */
  emailList?: boolean;
}

export type Plan =
  | { kind: 'refuse'; status: number; message: string }
  | {
      kind: 'forward';
      path: string;
      hasBody: boolean;
      search: 'none' | 'approvals-list' | 'drafts-list' | 'posts-list' | 'deliveries' | 'connect-return' | 'link-preview' | 'assistant-request' | 'assistant-code' | 'all';
      /**
       * The answers that are not JSON, each a stored file (`isStoredImage`): an image or video for its owner's screen
       * (`image`), or a post's image for the network fetching it while the post is sent (`post-image`), which nobody keeps.
       */
      answers?: 'image' | 'post-image';
    };

/** The types Builtiz stores a file as (the worker converts every upload to one). Nothing else is passed back as a file: never SVG or a page. */
const STORED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'video/mp4']);
export function isStoredImage(contentType: string | null): boolean {
  return contentType !== null && STORED_IMAGE_TYPES.has(contentType.trim().toLowerCase());
}

/**
 * The parts of the address a list passes on. The drafts list takes search words and a page mark; the posts list
 * takes which posts to show, a page mark and search words, or the Calendar's two times (`from`, `to`).
 */
export const SEARCH_NAMES = {
  'approvals-list': ['order'],
  'drafts-list': ['q', 'after'],
  deliveries: ['from', 'to'],
  'posts-list': ['view', 'after', 'q', 'from', 'to'],
  // The return from a network's sign-in page: its code and state, or why the person did not finish.
  'connect-return': ['code', 'state', 'error'],
  // A link preview: the one address it is asked for.
  'link-preview': ['url'],
  // The permission screen: the assistant's signed request to connect, as one value.
  'assistant-request': ['request'],
  'assistant-code': ['userCode'],
} as const;

const NOT_FOUND: Plan = { kind: 'refuse', status: 404, message: "Builtiz couldn't find this address, so nothing was changed." };
/**
 * The API's own sentence for a missing draft (posts.ts, `scheduleRefusal`), with the outcome of a change asked for: a
 * read has none to say.
 */
const draftNotFound = (method: string): Plan => ({
  kind: 'refuse',
  status: 404,
  message: method === 'GET' || method === 'HEAD' ? "Builtiz couldn't find this draft. It may have been deleted." : "Builtiz couldn't find this draft. It may have been deleted. Nothing was changed.",
});
/** The API's own sentence for any miss at a post's image address (media/post-images.controller.ts). */
const POST_IMAGE_NOT_FOUND: Plan = { kind: 'refuse', status: 404, message: 'There is no image at this address.' };
const MEDIA_NOT_FOUND: Plan = { kind: 'refuse', status: 404, message: "Builtiz couldn't find this image. It may have been deleted." };
const POST_NOT_FOUND: Plan = { kind: 'refuse', status: 404, message: "Builtiz couldn't find this post. It may have been moved to drafts." };
const ASSISTANT_NOT_FOUND: Plan = { kind: 'refuse', status: 404, message: "Builtiz couldn't find this AI assistant. It may already be disconnected." };
const SAVED_CHOICE_NOT_FOUND: Plan = { kind: 'refuse', status: 404, message: "Builtiz couldn't find this saved choice. It may have been deleted." };
const SOCIAL_ACCOUNT_NOT_FOUND: Plan = { kind: 'refuse', status: 404, message: "Builtiz couldn't find this social account. Nothing was changed." };
/** The networks a social account can be connected on with a form here (an app password), from their rules. */
const CONNECT_NETWORKS = new Set(NETWORKS.filter((network) => RULES[network].signIn === 'app-password'));
/**
 * The networks that sign people in on their own page, from their rules (with the person's address first, or not):
 * a start, and the return the network sends the browser to.
 */
const SIGN_IN_PAGE_NETWORKS = new Set(NETWORKS.filter((network) => RULES[network].signIn === 'network-page' || RULES[network].signIn === 'network-page-by-address'));
/** What a draft can be asked to do, and the one method each takes. All have a body. */
const DRAFT_ACTIONS: Record<string, Method | undefined> = { restore: 'POST', schedule: 'POST', 'retry-reviewed': 'POST', 'schedule-reviewed': 'POST', 'recover-missed': 'POST', 'schedule-check': 'POST', cancel: 'POST', update: 'POST', 'update-reviewed': 'POST', 'update-and-move': 'POST', 'social-accounts': 'PUT' };
/** What a post can be asked to do, each by POST. */
const POST_ACTIONS = new Set(['update', 'cancel', 'restore', 'settle', 'post-as-planned']);
// The same sentence as the API's: the sign-in screens recognise exactly this refusal as "opened at another address".
const OTHER_SITE: Plan = { kind: 'refuse', status: 403, message: NOT_THROUGH_THE_APP };
const NOT_JSON: Plan = { kind: 'refuse', status: 415, message: 'Builtiz reads only JSON here, so nothing was changed. Send the body as a JSON object.' };

/** The sign-in library's own calls this app uses. Its other addresses are not passed on. */
const SIGN_IN_POSTS = new Set([
  'sign-in/email',
  'sign-up/email',
  'sign-up/start',
  'sign-up/peek',
  'sign-up/finish',
  'sign-in/social',
  'sign-out',
  'request-password-reset',
  'reset-password',
  'send-verification-email',
  'change-password',
  'revoke-sessions',
  'revoke-other-sessions',
  'link-social',
  'unlink-account',
]);
// Not passed on: the library's lists of signed-in devices. They answer each device's cookie value, which a page's
// scripts must never hold. The signed-in devices screen gets its own route, without those values.
// `oauth2/authorize` is where an AI assistant sends the person's browser to connect it (docs/architecture.md, "AI assistants").
const SIGN_IN_GETS = new Set(['list-accounts', 'verify-email', 'oauth2/authorize']);

/** Which API address a call may reach, if any. */
function route(method: string, path: string[], emailList: boolean): Plan {
  const [area, ...rest] = path;
  if (area === 'support' && method === 'POST' && rest.length === 0) return { kind: 'forward', path: '/api/support', hasBody: true, search: 'none' };
  if (area === 'plan') {
    if (method === 'GET' && rest.length === 0) return { kind: 'forward', path: '/api/plan', hasBody: false, search: 'none' };
    if (method === 'GET' && rest.length === 1 && rest[0] === 'usage') return { kind: 'forward', path: '/api/plan/usage', hasBody: false, search: 'none' };
    if (method === 'POST' && rest.length === 1 && rest[0] === 'checkout') return { kind: 'forward', path: '/api/plan/checkout', hasBody: true, search: 'none' };
    return NOT_FOUND;
  }
  // Approvals: the drafts AI assistants wrote, Approve all, and its Undo (docs/architecture.md, "AI assistants").
  if (area === 'approvals' && rest.length === 0) return method === 'GET' ? { kind: 'forward', path: '/api/approvals', hasBody: false, search: 'approvals-list' } : NOT_FOUND;
  if (area === 'approvals' && rest.length === 1 && rest[0] === 'count') return method === 'GET' ? { kind: 'forward', path: '/api/approvals/count', hasBody: false, search: 'none' } : NOT_FOUND;
  // The editor's lists: people found for the letters after @, and the person's own tags (docs/architecture.md, "Names and tags").
  if (area === 'name-suggestions' && rest.length === 0) return method === 'POST' ? { kind: 'forward', path: '/api/name-suggestions', hasBody: true, search: 'none' } : NOT_FOUND;
  if (area === 'tags' && rest.length === 0) return method === 'GET' ? { kind: 'forward', path: '/api/tags', hasBody: false, search: 'none' } : NOT_FOUND;
  if (area === 'drafts' && rest.length === 1 && rest[0] === 'with-targets') {
    return method === 'POST' ? { kind: 'forward', path: '/api/drafts/with-targets', hasBody: true, search: 'none' } : draftNotFound(method);
  }
  if (area === 'drafts' && rest.length === 1 && rest[0] === 'schedule-many') {
    return method === 'POST' ? { kind: 'forward', path: '/api/drafts/schedule-many', hasBody: true, search: 'none' } : draftNotFound(method);
  }
  // The Undo in the email for an AI assistant's post due within the hour, Post now included: open without sign-in;
  // the secret is in the body.
  if (area === 'undo-links' && rest.length === 1) {
    if (!UUID.test(rest[0]!)) return NOT_FOUND;
    return method === 'POST' ? { kind: 'forward', path: `/api/undo-links/${rest[0]!.toLowerCase()}`, hasBody: true, search: 'none' } : NOT_FOUND;
  }
  if (area === 'posts' && rest.length === 1 && rest[0] === 'cancel-many') {
    return method === 'POST' ? { kind: 'forward', path: '/api/posts/cancel-many', hasBody: true, search: 'none' } : POST_NOT_FOUND;
  }
  if (area === 'drafts') {
    const [id, action, ...more] = rest;
    // A whole post's calls, each by its one method: Schedule, Undo of a delete, Move to drafts, Update post, and
    // where it posts (the social accounts ticked).
    const named = action !== undefined && DRAFT_ACTIONS[action] === method;
    if (more.length > 0 || (action !== undefined && !named) || (id !== undefined && !UUID.test(id))) return draftNotFound(method);
    if (!id) {
      if (method === 'GET') return { kind: 'forward', path: '/api/drafts', hasBody: false, search: 'drafts-list' };
      if (method === 'POST') return { kind: 'forward', path: '/api/drafts', hasBody: true, search: 'none' };
      return draftNotFound(method);
    }
    if (named) return { kind: 'forward', path: `/api/drafts/${id}/${action}`, hasBody: true, search: 'none' };
    if (method === 'GET' || method === 'DELETE') return { kind: 'forward', path: `/api/drafts/${id}`, hasBody: false, search: 'none' };
    if (method === 'PATCH') return { kind: 'forward', path: `/api/drafts/${id}`, hasBody: true, search: 'none' };
    return draftNotFound(method);
  }
  // Images: the browser asks where to send a file, sends it straight to storage, then says it is done. The file
  // itself comes back only to its signed-in owner.
  if (area === 'media') {
    const [id, action, ...more] = rest;
    if (more.length > 0) return MEDIA_NOT_FOUND;
    if (id === undefined) return method === 'POST' ? { kind: 'forward', path: '/api/media', hasBody: true, search: 'none' } : MEDIA_NOT_FOUND;
    if (!UUID.test(id)) return MEDIA_NOT_FOUND;
    if (action === undefined) return method === 'GET' || method === 'DELETE' ? { kind: 'forward', path: `/api/media/${id}`, hasBody: false, search: 'none' } : MEDIA_NOT_FOUND;
    if (action === 'done' && method === 'POST') return { kind: 'forward', path: `/api/media/${id}/done`, hasBody: true, search: 'none' };
    if (action === 'file' && method === 'GET') return { kind: 'forward', path: `/api/media/${id}/file`, hasBody: false, search: 'none', answers: 'image' };
    // The file's small copy, for a tile or a preview.
    if (action === 'small' && method === 'GET') return { kind: 'forward', path: `/api/media/${id}/small`, hasBody: false, search: 'none', answers: 'image' };
    // A video upload that stopped: which of its parts are still to send.
    if (action === 'parts' && method === 'POST') return { kind: 'forward', path: `/api/media/${id}/parts`, hasBody: true, search: 'none' };
    return MEDIA_NOT_FOUND;
  }
  // A post's image, for the network that fetches it while the post is sent (Threads): no sign-in, the mark in the
  // address allows it (the API's media/post-images.ts). Read only, so a HEAD is answered too.
  if (area === 'post-images') {
    const [postId, mediaId, mark, ...more] = rest;
    if (more.length > 0 || !postId || !mediaId || !mark || !UUID.test(postId) || !UUID.test(mediaId) || !/^[A-Za-z0-9_-]{43}$/.test(mark)) return POST_IMAGE_NOT_FOUND;
    if (method !== 'GET' && method !== 'HEAD') return POST_IMAGE_NOT_FOUND;
    return { kind: 'forward', path: `/api/post-images/${postId.toLowerCase()}/${mediaId.toLowerCase()}/${mark}`, hasBody: false, search: 'none', answers: 'post-image' };
  }
  if (area === 'posts') {
    const [id, action, ...more] = rest;
    // How many posts each list holds: one light read, with no part of the address passed on.
    if (id === 'deliveries' && action === undefined && more.length === 0) {
      return method === 'GET' ? { kind: 'forward', path: '/api/posts/deliveries', hasBody: false, search: 'deliveries' } : POST_NOT_FOUND;
    }
    if (id === 'counts' && action === undefined) return method === 'GET' ? { kind: 'forward', path: '/api/posts/counts', hasBody: false, search: 'none' } : POST_NOT_FOUND;
    if (more.length > 0 || (id !== undefined && !UUID.test(id))) return POST_NOT_FOUND;
    // The list takes only which posts to show and where the last page ended, or the Calendar's range (`SEARCH_NAMES`).
    if (!id) return method === 'GET' ? { kind: 'forward', path: '/api/posts', hasBody: false, search: 'posts-list' } : POST_NOT_FOUND;
    if (action === undefined) {
      if (method === 'GET') return { kind: 'forward', path: `/api/posts/${id}`, hasBody: false, search: 'none' };
      if (method === 'PATCH') return { kind: 'forward', path: `/api/posts/${id}`, hasBody: true, search: 'none' };
      return POST_NOT_FOUND;
    }
    if (method === 'PATCH' && action === 'move-reviewed') return { kind: 'forward', path: `/api/posts/${id}/move-reviewed`, hasBody: true, search: 'none' };
    if (action === 'engagement' && method === 'GET') return { kind: 'forward', path: `/api/posts/${id}/engagement`, hasBody: false, search: 'none' };
    if (method === 'POST' && POST_ACTIONS.has(action)) return { kind: 'forward', path: `/api/posts/${id}/${action}`, hasBody: true, search: 'none' };
    return POST_NOT_FOUND;
  }
  if (area === 'publishing-preferences' && rest.length === 0 && (method === 'GET' || method === 'PUT')) {
    return { kind: 'forward', path: '/api/publishing-preferences', hasBody: method === 'PUT', search: 'none' };
  }
  if (area === 'post-templates') {
    const [id, ...more] = rest;
    if (more.length) return NOT_FOUND;
    if (!id && method === 'GET') return { kind: 'forward', path: '/api/post-templates', hasBody: false, search: 'none' };
    if (id && UUID.test(id) && (method === 'PUT' || method === 'DELETE')) {
      return { kind: 'forward', path: `/api/post-templates/${id}`, hasBody: method === 'PUT', search: 'none' };
    }
    return NOT_FOUND;
  }
  if (area === 'social-accounts') {
    const [first, action, step, ...more] = rest;
    if (more.length > 0) return SOCIAL_ACCOUNT_NOT_FOUND;
    // Account actions three parts deep require a row id and the exact action.
    if (step !== undefined) {
      if (UUID.test(first ?? '') && action === 'picture' && step === 'refresh' && method === 'POST') {
        return { kind: 'forward', path: `/api/social-accounts/${first}/picture/refresh`, hasBody: false, search: 'none' };
      }
      if (UUID.test(first ?? '') && action === 'profile' && step === 'check' && method === 'POST') {
        return { kind: 'forward', path: `/api/social-accounts/${first}/profile/check`, hasBody: false, search: 'none' };
      }
      const undoing = UUID.test(first ?? '') && action === 'test-network-posts' && step === 'undo' && method === 'POST';
      return undoing ? { kind: 'forward', path: `/api/social-accounts/${first}/test-network-posts/undo`, hasBody: true, search: 'none' } : SOCIAL_ACCOUNT_NOT_FOUND;
    }
    // The list: one read, with no part of the address passed on.
    if (first === undefined) return method === 'GET' ? { kind: 'forward', path: '/api/social-accounts', hasBody: false, search: 'none' } : SOCIAL_ACCOUNT_NOT_FOUND;
    // A picture that did not load here: read again from its network.
    if (first === 'picture') return method === 'POST' && action === undefined ? { kind: 'forward', path: '/api/social-accounts/picture', hasBody: true, search: 'none' } : SOCIAL_ACCOUNT_NOT_FOUND;
    // A network's own sign-in page: Connect starts there (a call of this app's pages), and the network sends the
    // browser back to the return, a page load from that network's site. The return changes nothing without the
    // one-time start this person made, so it is passed on as a load from another site, like the sign-in's own.
    if (SIGN_IN_PAGE_NETWORKS.has(first as Network)) {
      if (action === 'start' && method === 'POST') return { kind: 'forward', path: `/api/social-accounts/${first}/start`, hasBody: true, search: 'none' };
      if (action === 'return' && method === 'GET') return { kind: 'forward', path: `/api/social-accounts/${first}/return`, hasBody: false, search: 'connect-return' };
      return SOCIAL_ACCOUNT_NOT_FOUND;
    }
    // Connect and Reconnect, by the network's name. Only the networks this app has a form for.
    if (CONNECT_NETWORKS.has(first as Network)) {
      // Telegram's form also lists the channels and groups the person's bot was added to, before Connect.
      if (first === 'telegram' && action === 'chats') return method === 'POST' ? { kind: 'forward', path: '/api/social-accounts/telegram/chats', hasBody: true, search: 'none' } : SOCIAL_ACCOUNT_NOT_FOUND;
      return method === 'POST' && action === undefined ? { kind: 'forward', path: `/api/social-accounts/${first}`, hasBody: true, search: 'none' } : SOCIAL_ACCOUNT_NOT_FOUND;
    }
    if (!UUID.test(first)) return SOCIAL_ACCOUNT_NOT_FOUND;
    if (action === undefined) return method === 'DELETE' ? { kind: 'forward', path: `/api/social-accounts/${first}`, hasBody: false, search: 'none' } : SOCIAL_ACCOUNT_NOT_FOUND;
    if (action === 'test-network-posts' && method === 'POST') return { kind: 'forward', path: `/api/social-accounts/${first}/test-network-posts`, hasBody: true, search: 'none' };
    // The name the person gives a channel the network does not name (Discord).
    if (action === 'choices' && method === 'GET') return { kind: 'forward', path: `/api/social-accounts/${first}/choices`, hasBody: false, search: 'none' };
    if (action === 'name' && method === 'PUT') return { kind: 'forward', path: `/api/social-accounts/${first}/name`, hasBody: true, search: 'none' };
    return SOCIAL_ACCOUNT_NOT_FOUND;
  }
  if (area === 'assistants') {
    const [id, ...more] = rest;
    if (id === 'review' || id === 'confirm-review') {
      if (method !== 'POST' || more.length !== 0) return ASSISTANT_NOT_FOUND;
      return { kind: 'forward', path: `/api/assistants/${id}`, hasBody: true, search: 'none' };
    }
    // Reviewed consent must reach an API that checks the workspace, client and access shown on the screen.
    if (id === 'allow' && more.length === 1 && more[0] === 'drafts-reviewed' && method === 'POST') {
      return { kind: 'forward', path: '/api/assistants/allow/drafts-reviewed', hasBody: true, search: 'none' };
    }
    if ((id === 'allow' || id === 'code') && more.length === 1 && more[0] === 'reviewed' && method === 'POST') {
      return { kind: 'forward', path: `/api/assistants/${id}/reviewed`, hasBody: true, search: 'none' };
    }
    if ((id === 'allow' || id === 'code') && more.length === 0 && method === 'POST') {
      return { kind: 'refuse', status: 409, message: 'Nothing changed. Reload this page to review the current permissions and try again.' };
    }
    // A terminal's code (`builtiz login`): what it is, then Allow, or Not now.
    if (id === 'code') {
      if (more.length === 0 && method === 'GET') return { kind: 'forward', path: '/api/assistants/code', hasBody: false, search: 'assistant-code' };
      if (more.length === 1 && more[0] === 'deny' && method === 'POST') return { kind: 'forward', path: '/api/assistants/code/deny', hasBody: true, search: 'none' };
      return ASSISTANT_NOT_FOUND;
    }
    // Settings uses the guarded editor route, separate from older versions of the API.
    if (id && UUID.test(id) && more.length === 1 && more[0] === 'access' && method === 'PATCH') {
      return { kind: 'forward', path: `/api/assistants/${id}/access`, hasBody: true, search: 'none' };
    }
    if (more.length > 0) return ASSISTANT_NOT_FOUND;
    // Settings > AI assistants: list or disconnect an assistant.
    if (id === undefined) return method === 'GET' ? { kind: 'forward', path: '/api/assistants', hasBody: false, search: 'none' } : ASSISTANT_NOT_FOUND;
    // The permission screen: what is asking (with its signed request), then Allow or Not now.
    if (id === 'allow') {
      if (method === 'GET') return { kind: 'forward', path: '/api/assistants/allow', hasBody: false, search: 'assistant-request' };
      return ASSISTANT_NOT_FOUND;
    }
    if (id === 'deny') return method === 'POST' ? { kind: 'forward', path: '/api/assistants/deny', hasBody: true, search: 'none' } : ASSISTANT_NOT_FOUND;
    if (!UUID.test(id)) return ASSISTANT_NOT_FOUND;
    // An older tab can include grants that have since been revoked. Never send
    // that selection to a server which may not know about reviewed edits.
    if (method === 'PATCH') return { kind: 'refuse', status: 409, message: 'Nothing changed. Reload Settings to review the current permissions and try again.' };
    if (method === 'DELETE') return { kind: 'forward', path: `/api/assistants/${id}`, hasBody: false, search: 'none' };
    return ASSISTANT_NOT_FOUND;
  }
  if (area === 'saved-choices') {
    const [id, ...more] = rest;
    if (more.length > 0) return SAVED_CHOICE_NOT_FOUND;
    // The list, with no part of the address passed on; then one choice by its id: saved or replaced, or deleted.
    if (id === undefined) return method === 'GET' ? { kind: 'forward', path: '/api/saved-choices', hasBody: false, search: 'none' } : SAVED_CHOICE_NOT_FOUND;
    if (!UUID.test(id)) return SAVED_CHOICE_NOT_FOUND;
    if (method === 'PUT') return { kind: 'forward', path: `/api/saved-choices/${id}`, hasBody: true, search: 'none' };
    if (method === 'DELETE') return { kind: 'forward', path: `/api/saved-choices/${id}`, hasBody: false, search: 'none' };
    return SAVED_CHOICE_NOT_FOUND;
  }
  if (area === 'link-previews' && rest.length === 0) {
    return method === 'GET' ? { kind: 'forward', path: '/api/link-previews', hasBody: false, search: 'link-preview' } : NOT_FOUND;
  }
  // "Email me at launch", from the public pages: open to anyone, and still only from this app's own pages. Passed on
  // only once the privacy page exists, so no address is saved before people can read what is done with it.
  if (area === 'early-access' && rest.length === 0 && emailList) {
    return method === 'POST' ? { kind: 'forward', path: '/api/early-access', hasBody: true, search: 'none' } : NOT_FOUND;
  }
  // The public pages' free tool "Mastodon character limit by server": open to anyone, and only from this app's own
  // pages. The server typed goes in the JSON body, so it is never part of an address a log keeps.
  if (area === 'tools' && rest.length === 1 && rest[0] === 'mastodon-limit') {
    return method === 'POST' ? { kind: 'forward', path: '/api/tools/mastodon-limit', hasBody: true, search: 'none' } : NOT_FOUND;
  }
  // Settings > Privacy: "Share how I use Builtiz".
  if (area === 'analytics' && rest.length === 0) {
    if (method === 'GET') return { kind: 'forward', path: '/api/analytics', hasBody: false, search: 'none' };
    return method === 'PATCH' ? { kind: 'forward', path: '/api/analytics', hasBody: true, search: 'none' } : NOT_FOUND;
  }
  if (area === 'analytics' && rest.length === 1 && rest[0] === 'checkout') {
    return method === 'POST' ? { kind: 'forward', path: '/api/analytics/checkout', hasBody: true, search: 'none' } : NOT_FOUND;
  }
  if (area === 'account' && rest.length === 0) {
    return method === 'PATCH' ? { kind: 'forward', path: '/api/account', hasBody: true, search: 'none' } : NOT_FOUND;
  }
  if (rest.length === 0) {
    // The health check says which commit the API runs, so a merge can be checked live (9 Dec). Never `status`: it says
    // what is wrong with posting, for the uptime check alone, which calls the API directly.
    if ((area === 'me' || area === 'sign-in-options' || area === 'devices' || area === 'healthz') && method === 'GET') return { kind: 'forward', path: `/api/${area}`, hasBody: false, search: 'none' };
    if ((area === 'setup' || area === 'password') && method === 'POST') return { kind: 'forward', path: `/api/${area}`, hasBody: true, search: 'none' };
    return NOT_FOUND;
  }
  if (area === 'devices' && rest.length === 1 && UUID.test(rest[0]!) && method === 'DELETE') {
    return { kind: 'forward', path: `/api/devices/${rest[0]}`, hasBody: false, search: 'none' };
  }
  if (area === 'auth') {
    const name = rest.join('/');
    if (method === 'POST' && SIGN_IN_POSTS.has(name)) return { kind: 'forward', path: `/api/auth/${name}`, hasBody: true, search: 'none' };
    if (method === 'GET' && SIGN_IN_GETS.has(name)) return { kind: 'forward', path: `/api/auth/${name}`, hasBody: false, search: 'all' };
    // A network sends the person back here after they sign in there, and a reset link in an email opens here.
    const [first, second, ...more] = rest;
    if (method === 'GET' && more.length === 0 && second && WORD.test(second) && (first === 'callback' || first === 'reset-password')) {
      return { kind: 'forward', path: `/api/auth/${first}/${encodeURIComponent(second)}`, hasBody: false, search: 'all' };
    }
  }
  return NOT_FOUND;
}

export function planCall(call: Call): Plan {
  const plan = route(call.method, call.path, call.emailList ?? emailListOpen());
  if (plan.kind === 'refuse') return plan;
  // A page on another site may not use this proxy. A browser names the calling site in `origin`.
  if (call.origin && call.origin !== call.ownOrigin && call.origin.replace(/^https?:\/\//, '') !== call.host) return OTHER_SITE;
  if (call.method !== 'GET' && call.method !== 'HEAD') {
    // A call that changes something must come from this app's own pages: the browser must not call it
    // cross-site, and the page must add the header that a form on another site cannot.
    if (call.fetchSite === 'cross-site') return OTHER_SITE;
    if (call.clientHeader !== CLIENT_HEADER_VALUE) return OTHER_SITE;
  }
  // Only JSON is passed on. A form sent from another page never reaches the API.
  if (plan.hasBody && !/^application\/json\b/i.test(call.contentType ?? '')) return NOT_JSON;
  return plan;
}

/**
 * The `origin` passed on to the API, which takes a call that changes something only from the app's own address.
 * The site's own calls (lib/site-host.ts `siteApiPaths`) come from the site host's pages, which `planCall` has
 * already checked are this app's own: for those, and only from the site host, the proxy names the app's address.
 * Every other call passes on the browser's own word.
 */
/** The calls the site's own pages send that change something: "Email me at launch" and the Mastodon lookup. */
const SITE_CALLS = new Set(['/api/early-access', '/api/tools/mastodon-limit']);

export function originPassedOn(input: { path: string; origin: string | null; siteHost: string | null; appUrl: string | null }): string | null {
  const { path, origin, siteHost, appUrl } = input;
  if (!origin || !siteHost || !appUrl || !SITE_CALLS.has(path)) return origin;
  let host: string;
  try {
    host = new URL(origin).hostname.toLowerCase();
  } catch {
    return origin;
  }
  return host === siteHost ? appUrl : origin;
}

/**
 * The caller's address, for the API's limits on guessing. A caller can write
 * anything into `x-forwarded-for`, so nothing a caller wrote is believed: each
 * proxy in front of the web app adds the address it saw to the END of the
 * list, and `trustedHops` says how many such proxies there are. The address
 * taken is the one the outermost of them added. With 0 (nothing in front),
 * no address can be believed and none is passed on.
 */
export function clientAddress(forwardedFor: string | null, trustedHops: number): string | undefined {
  if (!Number.isInteger(trustedHops) || trustedHops < 1) return undefined;
  const listed = (forwardedFor ?? '').split(',').map((entry) => entry.trim()).filter(Boolean);
  const seen = listed[listed.length - trustedHops];
  return seen && /^[0-9a-fA-F.:]{3,45}$/.test(seen) ? seen : undefined;
}

/**
 * Whether to say so in the log when the web app starts (instrumentation.ts). With `PROXY_SECRET` set the API is reached
 * only through this proxy, so the only caller address it ever gets is the one passed on here. With `TRUSTED_PROXY_HOPS`
 * at 0, unset or not a whole number, none is passed on, and the API counts every sign-in guess against the web app's
 * own address: one shared allowance, so a few wrong guesses by anyone lock everyone out for a while (audit, 13 Dec).
 * A warning and not a refusal to start: a copy with nothing in front of the web app has no address it can believe,
 * and still works.
 */
export function callersCountedTogether(env: { PROXY_SECRET?: string | undefined; TRUSTED_PROXY_HOPS?: string | undefined }): boolean {
  if (!env.PROXY_SECRET) return false;
  const hops = Number(env.TRUSTED_PROXY_HOPS ?? 0);
  return !(Number.isInteger(hops) && hops >= 1);
}

/** Only JSON answers are passed back to the browser, so nothing the API or its libraries answer can run as a page on this site. */
export function isJson(contentType: string | null): boolean {
  return /^application\/json\b/i.test(contentType ?? '');
}

/**
 * The calls an AI assistant's own server makes (docs/architecture.md, "AI assistants"): the MCP server, the
 * descriptions it reads before signing in, and the sign-in's token, registration and hand-back. No browser makes
 * these, so none of the browser's rules apply (no `origin`, no page header, a form body for OAuth), and the proxy
 * passes on no cookie: a browser's sign-in never counts here. They are protected by the assistant's token, PKCE
 * and the token's audience instead.
 */
export type AssistantPlan =
  | { kind: 'refuse'; status: number; message: string }
  | {
      kind: 'assistant';
      path: string;
      hasBody: boolean;
      /** The caller's headers passed on, by name. */
      passOn: readonly string[];
      /** What may come back: JSON only, or for the MCP server also its event stream. */
      answers: 'json' | 'mcp';
      /** How long the forwarder waits for the API (ms). */
      waitMs: number;
    };

/** How long the forwarder waits for the API's answer to a tool call or a description, as the browser's proxy does. */
export const CALL_WAIT_MS = 15_000;
/**
 * How long it waits for the sign-in's token (failure audit, 9 Dec). A code is used once: a token call cut while the API
 * still works on it leaves the app with nothing, and the person must connect again. The API's own limits (a lock 5 s, a
 * statement 10 s, an app's description 5 s) end it well within this; the route may run a little longer
 * (`maxDuration`). Registering and the hand-back burn no code, so they keep `CALL_WAIT_MS`: a caller with no key holds
 * the host's functions no longer than any call (security review, 9 Dec).
 */
export const SIGN_IN_WAIT_MS = 55_000;

/** The MCP server's own headers (MCP 2026-07-28 and 2025), and the assistant's token. */
const MCP_HEADERS = ['authorization', 'accept', 'mcp-protocol-version', 'mcp-method', 'mcp-name', 'mcp-session-id', 'user-agent'] as const;
const OAUTH_HEADERS = ['authorization', 'accept', 'user-agent'] as const;
const DESCRIPTIONS = new Set([
  '/.well-known/oauth-protected-resource',
  '/.well-known/oauth-protected-resource/mcp',
  '/.well-known/oauth-authorization-server/api/auth',
  '/.well-known/openid-configuration/api/auth',
  // The public keys that sign assistants' tokens.
  '/api/auth/jwks',
]);
// A terminal asks for its code at `device/code` (`builtiz login`) and collects its key at the token address.
const OAUTH_SERVER_CALLS = new Set(['/api/auth/oauth2/token', '/api/auth/oauth2/register', '/api/auth/oauth2/revoke', '/api/auth/device/code']);

const READ_ONLY = (path: string): AssistantPlan => ({ kind: 'refuse', status: 405, message: `This address takes only ${path === '/mcp' ? 'POST' : 'GET'}. Nothing was changed.` });

/** Which assistant call a request is, if any. `null`: not one of them (the browser's rules apply). */
export function planAssistantCall(input: { method: string; pathname: string; contentType: string | null }): AssistantPlan | null {
  const { method, pathname, contentType } = input;
  if (pathname === '/mcp') {
    if (method !== 'POST') return READ_ONLY(pathname);
    if (!/^application\/json\b/i.test(contentType ?? '')) return NOT_JSON as AssistantPlan;
    return { kind: 'assistant', path: '/mcp', hasBody: true, passOn: MCP_HEADERS, answers: 'mcp', waitMs: CALL_WAIT_MS };
  }
  if (DESCRIPTIONS.has(pathname)) {
    if (method !== 'GET' && method !== 'HEAD') return READ_ONLY(pathname);
    return { kind: 'assistant', path: pathname, hasBody: false, passOn: ['accept'], answers: 'json', waitMs: CALL_WAIT_MS };
  }
  if (OAUTH_SERVER_CALLS.has(pathname)) {
    if (method !== 'POST') return { kind: 'refuse', status: 405, message: 'This address takes only POST. Nothing was changed.' };
    // OAuth sends a form; registering sends JSON.
    if (!/^(application\/x-www-form-urlencoded|application\/json)\b/i.test(contentType ?? '')) {
      return { kind: 'refuse', status: 415, message: 'Builtiz reads only a form or JSON here, so nothing was changed.' };
    }
    return { kind: 'assistant', path: pathname, hasBody: true, passOn: OAUTH_HEADERS, answers: 'json', waitMs: pathname === '/api/auth/oauth2/token' ? SIGN_IN_WAIT_MS : CALL_WAIT_MS };
  }
  return null;
}

/** Whether an assistant call's answer may be passed back: JSON, or the MCP server's event stream. */
export function isAssistantAnswer(contentType: string | null, answers: 'json' | 'mcp'): boolean {
  return isJson(contentType) || (answers === 'mcp' && /^text\/event-stream\b/i.test(contentType ?? ''));
}

/** The assistant's sign-in link: the browser opens it, and the API sends it on to the permission screen. */
const AUTHORIZE = '/api/auth/oauth2/authorize';

/**
 * Where a browser goes when it opened an assistant's sign-in link and the API did not answer it: not reached, too slow
 * (`status` null, which also stands for an answer this app cannot read, such as a host's error page during a deploy),
 * or its own trouble (5xx). The permission screen then says Builtiz did not answer, with Try again, which opens the
 * same link (`authorizeAgain`): a page, never the JSON a call gets (failure audit, 9 Dec). `null` for every other call,
 * for a call from the app's code, and for the library's own answers (a redirect, or a refusal of a link that cannot
 * be used).
 */
export function authorizeFallback(input: { path: string; pageLoad: boolean; status: number | null; search: string }): string | null {
  if (input.path !== AUTHORIZE || !input.pageLoad) return null;
  if (input.status !== null && input.status < 500) return null;
  return `/assistants/allow?authorize=${encodeURIComponent(input.search.replace(/^\?/, ''))}`;
}

/**
 * The sign-in link the permission screen opens again after `authorizeFallback`, from its own address; `null` when the
 * address holds none. Only ever the sign-in address of this site: what the address holds becomes its query alone.
 */
export function authorizeAgain(search: string): string | null {
  const query = new URLSearchParams(search).get('authorize');
  return query ? `${AUTHORIZE}?${query}` : null;
}

/**
 * What a proxy says when its call to the API failed: too slow (its own time limit, `AbortSignal.timeout`), or not
 * reached at all (the API is down or restarting). Each says to try again; neither can say what the API did.
 */
export function notReachedLine(error: unknown): string {
  const late = error instanceof DOMException && error.name === 'TimeoutError';
  return late ? 'Builtiz did not answer in time. Try again in 1 minute.' : 'Builtiz is not answering right now. Try again in 1 minute.';
}

/**
 * The most of a stored file one answer carries: inside the host's 4.5 MB for a function's answer, and well inside
 * its 60 seconds.
 */
export const RANGE_MAX_BYTES = 4 * 1024 * 1024;
/**
 * The range passed on for a stored file, or null for none. A player asks for `bytes=0-` and reads on as it plays;
 * answered whole, a long video would be cut at the host's time limit. So an open or large range is cut to
 * `RANGE_MAX_BYTES`, and the player asks for the next part itself (a 206 says where this one ends). A range from
 * the end (`bytes=-500`) and anything else that is not one plain range is not passed on.
 */
/** How long a browser keeps a stored file or its small copy: an hour, and only that browser (`private`), whatever the API said. */
export function keptFor(_upstream: string | null): string {
  return 'private, max-age=3600';
}

/** A file's mark (`ETag`, `If-None-Match`) as passed on: one plain mark, or nothing. */
export function plainMark(mark: string | null): string | null {
  return mark !== null && /^(W\/)?"[\x21\x23-\x7e]{1,200}"$/.test(mark) ? mark : null;
}

export function cappedRange(range: string | null): string | null {
  const asked = /^bytes=(\d+)-(\d*)$/.exec(range ?? '');
  if (!asked) return null;
  const start = Number(asked[1]);
  const last = start + RANGE_MAX_BYTES - 1;
  const end = asked[2] ? Math.min(Number(asked[2]), last) : last;
  return end < start ? null : `bytes=${start}-${end}`;
}
