import { NOT_THROUGH_THE_APP } from '@builtiz/contracts';
import { describe, expect, it } from 'vitest';
import { authorizeAgain, authorizeFallback, CALL_WAIT_MS, cappedRange, keptFor, plainMark, RANGE_MAX_BYTES, callersCountedTogether, clientAddress, isAssistantAnswer, isJson, isStoredImage, notReachedLine, originPassedOn, PASSED_ON, planAssistantCall, planCall, SEARCH_NAMES, SIGN_IN_WAIT_MS, type Call } from './proxy-rules';

const ID = '11111111-2222-4333-8444-555555555555';
const own = 'https://app.builtiz.test';
const call = (method: string, path: string, more: Partial<Call> = {}): Call => ({
  method,
  path: path.split('/').filter(Boolean),
  origin: own,
  ownOrigin: own,
  host: 'app.builtiz.test',
  contentType: method === 'GET' || method === 'DELETE' ? null : 'application/json',
  clientHeader: 'web',
  fetchSite: 'same-origin',
  ...more,
});
const forwarded = (method: string, path: string, more: Partial<Call> = {}) => {
  const plan = planCall(call(method, path, more));
  return plan.kind === 'forward' ? plan.path : `refused ${plan.status}`;
};

describe('what the proxy passes on', () => {
  it('only reads the current plan and starts a same-origin checkout through the app', () => {
    expect(planCall(call('GET', 'plan'))).toEqual({ kind: 'forward', path: '/api/plan', hasBody: false, search: 'none' });
    expect(planCall(call('POST', 'plan/checkout'))).toEqual({ kind: 'forward', path: '/api/plan/checkout', hasBody: true, search: 'none' });
    expect(planCall(call('GET', 'plan/usage'))).toEqual({ kind: 'forward', path: '/api/plan/usage', hasBody: false, search: 'none' });
    expect(forwarded('POST', 'plan/usage')).toBe('refused 404');
    expect(forwarded('POST', 'plan')).toBe('refused 404');
    expect(forwarded('GET', 'plan/checkout')).toBe('refused 404');
    expect(forwarded('POST', 'plan/checkout/other')).toBe('refused 404');
    expect(forwarded('POST', 'plan/checkout', { origin: 'https://other.test' })).toBe('refused 403');
    expect(forwarded('POST', 'plan/checkout', { clientHeader: null })).toBe('refused 403');
    expect(forwarded('POST', 'plan/checkout', { contentType: 'text/plain' })).toBe('refused 415');
  });

  it('forwards only reads and replacements of the current account’s publishing preferences', () => {
    expect(forwarded('GET', 'publishing-preferences')).toBe('/api/publishing-preferences');
    expect(forwarded('PUT', 'publishing-preferences')).toBe('/api/publishing-preferences');
    expect(forwarded('POST', 'publishing-preferences')).toBe('refused 404');
    expect(forwarded('GET', 'publishing-preferences/other')).toBe('refused 404');
  });

  it('passes only the named post template calls', () => {
    expect(forwarded('GET', 'post-templates')).toBe('/api/post-templates');
    expect(forwarded('PUT', `post-templates/${ID}`)).toBe(`/api/post-templates/${ID}`);
    expect(forwarded('DELETE', `post-templates/${ID}`)).toBe(`/api/post-templates/${ID}`);
    expect(forwarded('POST', 'post-templates')).toBe('refused 404');
    expect(forwarded('GET', `post-templates/${ID}`)).toBe('refused 404');
    expect(forwarded('PUT', 'post-templates/not-an-id')).toBe('refused 404');
    expect(forwarded('DELETE', `post-templates/${ID}/anything`)).toBe('refused 404');
  });

  it('passes on the drafts calls, and nothing else under drafts', () => {
    expect(forwarded('GET', 'drafts')).toBe('/api/drafts');
    expect(forwarded('POST', 'drafts')).toBe('/api/drafts');
    expect(planCall(call('POST', 'drafts/with-targets'))).toEqual({ kind: 'forward', path: '/api/drafts/with-targets', hasBody: true, search: 'none' });
    expect(forwarded('GET', 'drafts/with-targets')).toBe('refused 404');
    expect(forwarded('POST', 'drafts/with-targets/extra')).toBe('refused 404');
    expect(forwarded('GET', `drafts/${ID}`)).toBe(`/api/drafts/${ID}`);
    expect(forwarded('PATCH', `drafts/${ID}`)).toBe(`/api/drafts/${ID}`);
    expect(forwarded('DELETE', `drafts/${ID}`)).toBe(`/api/drafts/${ID}`);
    expect(forwarded('POST', `drafts/${ID}/restore`)).toBe(`/api/drafts/${ID}/restore`);
    expect(forwarded('GET', 'drafts/not-an-id')).toBe('refused 404');
    expect(forwarded('GET', `drafts/${ID}/restore`)).toBe('refused 404');
    expect(forwarded('POST', `drafts/${ID}/anything`)).toBe('refused 404');
    expect(forwarded('DELETE', 'drafts')).toBe('refused 404');
    expect(forwarded('POST', `drafts/${ID}/schedule`)).toBe(`/api/drafts/${ID}/schedule`);
    expect(forwarded('GET', `drafts/${ID}/schedule`)).toBe('refused 404');
    expect(forwarded('POST', `drafts/${ID}/schedule/more`)).toBe('refused 404');
  });

  it.each(['recover-missed', 'retry-reviewed', 'schedule-reviewed'])('only forwards %s for a same-site JSON post to a draft', action => {
    const path = `drafts/${ID}/${action}`;
    expect(planCall(call('POST', path))).toEqual({ kind: 'forward', path: `/api/${path}`, hasBody: true, search: 'none' });
    expect(forwarded('GET', path)).toBe('refused 404');
    expect(forwarded('PATCH', path)).toBe('refused 404');
    expect(forwarded('POST', `${path}/more`)).toBe('refused 404');
    expect(forwarded('POST', `drafts/unknown/${action}`)).toBe('refused 404');
    expect(forwarded('POST', path, { contentType: 'text/plain' })).toBe('refused 415');
    expect(forwarded('POST', path, { clientHeader: null })).toBe('refused 403');
    expect(forwarded('POST', path, { fetchSite: 'cross-site' })).toBe('refused 403');
  });

  it('passes on the image calls: start an upload, say it is done, read it, its file, and delete it', () => {
    expect(planCall(call('POST', 'media'))).toEqual({ kind: 'forward', path: '/api/media', hasBody: true, search: 'none' });
    expect(planCall(call('POST', `media/${ID}/done`))).toEqual({ kind: 'forward', path: `/api/media/${ID}/done`, hasBody: true, search: 'none' });
    expect(planCall(call('GET', `media/${ID}`))).toEqual({ kind: 'forward', path: `/api/media/${ID}`, hasBody: false, search: 'none' });
    // The file is the one answer that is not JSON: an image, passed back only as an image.
    expect(planCall(call('GET', `media/${ID}/file`))).toEqual({ kind: 'forward', path: `/api/media/${ID}/file`, hasBody: false, search: 'none', answers: 'image' });
    // The small copy for a tile or a preview, and which parts of a video are still to send.
    expect(planCall(call('GET', `media/${ID}/small`))).toEqual({ kind: 'forward', path: `/api/media/${ID}/small`, hasBody: false, search: 'none', answers: 'image' });
    expect(planCall(call('POST', `media/${ID}/parts`))).toEqual({ kind: 'forward', path: `/api/media/${ID}/parts`, hasBody: true, search: 'none' });
    expect(forwarded('POST', `media/${ID}/small`)).toBe('refused 404');
    expect(forwarded('GET', `media/${ID}/parts`)).toBe('refused 404');
    expect(planCall(call('DELETE', `media/${ID}`))).toEqual({ kind: 'forward', path: `/api/media/${ID}`, hasBody: false, search: 'none' });
    expect(forwarded('GET', 'media')).toBe('refused 404');
    expect(forwarded('GET', 'media/not-an-id')).toBe('refused 404');
    expect(forwarded('POST', `media/${ID}/file`)).toBe('refused 404');
    expect(forwarded('GET', `media/${ID}/done`)).toBe('refused 404');
    expect(forwarded('GET', `media/${ID}/file/more`)).toBe('refused 404');
    expect(forwarded('PATCH', `media/${ID}`)).toBe('refused 404');
    // A change: refused from another site or without the page header.
    expect(forwarded('POST', 'media', { clientHeader: null })).toBe('refused 403');
    expect(forwarded('DELETE', `media/${ID}`, { fetchSite: 'cross-site' })).toBe('refused 403');
  });

  it('cuts a player\'s open or large range to a part that passes in time, and passes no other kind', () => {
    const last = RANGE_MAX_BYTES - 1;
    expect(cappedRange('bytes=0-')).toBe(`bytes=0-${last}`);
    expect(cappedRange('bytes=100-')).toBe(`bytes=100-${100 + last}`);
    expect(cappedRange('bytes=0-1')).toBe('bytes=0-1');
    expect(cappedRange(`bytes=5-${RANGE_MAX_BYTES * 3}`)).toBe(`bytes=5-${5 + last}`);
    expect([null, '', 'bytes=-500', 'bytes=9-3', 'bytes=0-1,5-9', 'items=0-1'].map(cappedRange)).toEqual([null, null, null, null, null, null]);
  });

  it("passes on a post's image to a network that fetches it, with no sign-in and no page header, and nothing near it", () => {
    const mark = 'A'.repeat(42) + 'b';
    const path = `post-images/${ID}/${ID}/${mark}`;
    // A network's fetcher: no cookie, no origin, no page header, no `sec-fetch-site`.
    const fetcher = { origin: null, clientHeader: null, fetchSite: null };
    expect(planCall(call('GET', path, fetcher))).toEqual({ kind: 'forward', path: `/api/${path}`, hasBody: false, search: 'none', answers: 'post-image' });
    expect(forwarded('HEAD', path, fetcher)).toBe(`/api/${path}`);
    expect(forwarded('GET', `post-images/${ID.toUpperCase()}/${ID}/${mark}`, fetcher)).toBe(`/api/${path}`);
    for (const wrong of [`post-images/${ID}/${ID}`, `post-images/${ID}/${ID}/${mark}/more`, `post-images/${ID}/x/${mark}`, `post-images/${ID}/${ID}/short`, `post-images/${ID}/${ID}/${mark.slice(0, 42)}!`]) {
      expect(forwarded('GET', wrong, fetcher)).toBe('refused 404');
    }
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) expect(forwarded(method, path)).toBe('refused 404');
    // Another site's page may not use it from a browser, like any call.
    expect(forwarded('GET', path, { origin: 'https://elsewhere.test', host: 'app.builtiz.test' })).toBe('refused 403');
  });

  it('passes back as an image only what is one Builtiz stores', () => {
    expect(['image/jpeg', 'image/png', 'image/gif', 'IMAGE/JPEG', 'video/mp4'].map(isStoredImage)).toEqual([true, true, true, true, true]);
    expect(['image/svg+xml', 'text/html', 'application/json', 'image/jpeg; charset=x', 'video/webm', 'video/quicktime', null].map(isStoredImage)).toEqual([false, false, false, false, false, false, false]);
  });

  it("passes on a whole post's calls: where it posts, Move to drafts and Update post, with their bodies", () => {
    expect(planCall(call('PUT', `drafts/${ID}/social-accounts`))).toEqual({ kind: 'forward', path: `/api/drafts/${ID}/social-accounts`, hasBody: true, search: 'none' });
    expect(planCall(call('POST', `drafts/${ID}/cancel`))).toEqual({ kind: 'forward', path: `/api/drafts/${ID}/cancel`, hasBody: true, search: 'none' });
    expect(planCall(call('POST', `drafts/${ID}/update`))).toEqual({ kind: 'forward', path: `/api/drafts/${ID}/update`, hasBody: true, search: 'none' });
    expect(forwarded('POST', `drafts/${ID}/social-accounts`)).toBe('refused 404');
    expect(forwarded('GET', `drafts/${ID}/social-accounts`)).toBe('refused 404');
    expect(forwarded('PUT', `drafts/${ID}/cancel`)).toBe('refused 404');
    expect(forwarded('GET', `drafts/${ID}/update`)).toBe('refused 404');
    expect(planCall(call('POST', `drafts/${ID}/update-and-move`))).toEqual({ kind: 'forward', path: `/api/drafts/${ID}/update-and-move`, hasBody: true, search: 'none' });
    expect(forwarded('GET', `drafts/${ID}/update-and-move`)).toBe('refused 404');
    expect(forwarded('PUT', `drafts/${ID}`)).toBe('refused 404');
    expect(forwarded('PUT', 'drafts')).toBe('refused 404');
    expect(forwarded('PUT', `posts/${ID}`)).toBe('refused 404');
    expect(forwarded('PUT', `drafts/not-an-id/social-accounts`)).toBe('refused 404');
    // A change: refused from another site, without the page header, or as a form.
    expect(forwarded('PUT', `drafts/${ID}/social-accounts`, { clientHeader: null })).toBe('refused 403');
    expect(forwarded('POST', `drafts/${ID}/cancel`, { fetchSite: 'cross-site' })).toBe('refused 403');
    expect(forwarded('POST', `drafts/${ID}/update`, { contentType: 'application/x-www-form-urlencoded' })).toBe('refused 415');
  });

  it.each([
    ['POST', `drafts/${ID}/update-reviewed`],
    ['PATCH', `posts/${ID}/move-reviewed`],
  ] as const)('forwards the guarded %s route only with the exact method and a valid ID', (method, path) => {
    expect(planCall(call(method, path))).toEqual({ kind: 'forward', path: `/api/${path}`, hasBody: true, search: 'none' });
    expect(forwarded('GET', path)).toBe('refused 404');
    expect(forwarded(method === 'POST' ? 'PATCH' : 'POST', path)).toBe('refused 404');
    expect(forwarded(method, path.replace(ID, 'not-an-id'))).toBe('refused 404');
    expect(forwarded(method, `${path}/more`)).toBe('refused 404');
    expect(forwarded(method, path, { clientHeader: null })).toBe('refused 403');
  });

  it('passes on the posts calls by name, and nothing else under posts', () => {
    expect(planCall(call('GET', 'posts'))).toEqual({ kind: 'forward', path: '/api/posts', hasBody: false, search: 'posts-list' });
    expect(planCall(call('GET', `posts/${ID}/engagement`))).toEqual({ kind: 'forward', path: `/api/posts/${ID}/engagement`, hasBody: false, search: 'none' });
    expect(forwarded('POST', `posts/${ID}/engagement`)).toBe('refused 404');
    expect(forwarded('GET', `posts/${ID}/engagement/more`)).toBe('refused 404');
    expect(forwarded('GET', 'posts/bad/engagement')).toBe('refused 404');
    expect(forwarded('GET', `posts/${ID}`)).toBe(`/api/posts/${ID}`);
    expect(planCall(call('GET', 'posts/deliveries'))).toEqual({ kind: 'forward', path: '/api/posts/deliveries', hasBody: false, search: 'deliveries' });
    expect(forwarded('POST', 'posts/deliveries')).toBe('refused 404');
    expect(forwarded('GET', 'posts/deliveries/more')).toBe('refused 404');
    expect(planCall(call('GET', 'posts/counts'))).toEqual({ kind: 'forward', path: '/api/posts/counts', hasBody: false, search: 'none' });
    expect(forwarded('POST', 'posts/counts')).toBe('refused 404');
    expect(forwarded('GET', 'posts/counts/more')).toBe('refused 404');
    expect(forwarded('PATCH', `posts/${ID}`)).toBe(`/api/posts/${ID}`);
    expect(forwarded('POST', `posts/${ID}/update`)).toBe(`/api/posts/${ID}/update`);
    expect(forwarded('POST', `posts/${ID}/cancel`)).toBe(`/api/posts/${ID}/cancel`);
    expect(forwarded('POST', `posts/${ID}/restore`)).toBe(`/api/posts/${ID}/restore`);
    for (const [method, path] of [
      ['POST', 'posts'],
      ['DELETE', `posts/${ID}`],
      ['GET', `posts/${ID}/cancel`],
      ['POST', `posts/${ID}/publish`],
      ['POST', `posts/${ID}/cancel/more`],
      ['GET', 'posts/not-an-id'],
    ] as const) {
      expect([method, path, forwarded(method, path)]).toEqual([method, path, 'refused 404']);
    }
  });

  it('forwards only the exact same-origin bodyless photo refresh POST', () => {
    const path = `social-accounts/${ID}/picture/refresh`;
    expect(planCall(call('POST', path, { contentType: null }))).toEqual({ kind: 'forward', path: `/api/${path}`, hasBody: false, search: 'none' });
    expect(forwarded('GET', path)).toBe('refused 404');
    expect(forwarded('POST', `${path}/extra`)).toBe('refused 404');
    expect(forwarded('POST', 'social-accounts/not-an-id/picture/refresh')).toBe('refused 404');
    expect(forwarded('POST', path, { clientHeader: null })).toBe('refused 403');
    expect(forwarded('POST', path, { fetchSite: 'cross-site' })).toBe('refused 403');
  });

  it('forwards only the exact same-origin bodyless profile check POST', () => {
    const path = `social-accounts/${ID}/profile/check`;
    expect(planCall(call('POST', path, { contentType: null }))).toEqual({ kind: 'forward', path: `/api/${path}`, hasBody: false, search: 'none' });
    expect(forwarded('GET', path)).toBe('refused 404');
    expect(forwarded('POST', `${path}/extra`)).toBe('refused 404');
    expect(forwarded('POST', 'social-accounts/not-an-id/profile/check')).toBe('refused 404');
    expect(forwarded('POST', path, { clientHeader: null })).toBe('refused 403');
    expect(forwarded('POST', path, { fetchSite: 'cross-site' })).toBe('refused 403');
  });

  it('passes on the social accounts calls by name, and nothing else under social accounts', () => {
    expect(planCall(call('GET', 'social-accounts'))).toEqual({ kind: 'forward', path: '/api/social-accounts', hasBody: false, search: 'none' });
    expect(planCall(call('POST', 'social-accounts/bluesky'))).toEqual({ kind: 'forward', path: '/api/social-accounts/bluesky', hasBody: true, search: 'none' });
    expect(planCall(call('POST', 'social-accounts/telegram'))).toEqual({ kind: 'forward', path: '/api/social-accounts/telegram', hasBody: true, search: 'none' });
    // Telegram's form lists the chats its bot was added to; no other network has this address.
    expect(planCall(call('POST', 'social-accounts/telegram/chats'))).toEqual({ kind: 'forward', path: '/api/social-accounts/telegram/chats', hasBody: true, search: 'none' });
    // A picture that did not load: read again from its network.
    expect(planCall(call('POST', 'social-accounts/picture'))).toEqual({ kind: 'forward', path: '/api/social-accounts/picture', hasBody: true, search: 'none' });
    expect(planCall(call('DELETE', `social-accounts/${ID}`))).toEqual({ kind: 'forward', path: `/api/social-accounts/${ID}`, hasBody: false, search: 'none' });
    expect(planCall(call('POST', `social-accounts/${ID}/test-network-posts`))).toEqual({ kind: 'forward', path: `/api/social-accounts/${ID}/test-network-posts`, hasBody: true, search: 'none' });
    // TikTok's tab reads the account's choices; nothing else goes there.
    expect(planCall(call('GET', `social-accounts/${ID}/choices`))).toEqual({ kind: 'forward', path: `/api/social-accounts/${ID}/choices`, hasBody: false, search: 'none' });
    expect(planCall(call('POST', `social-accounts/${ID}/choices`)).kind).toBe('refuse');
    for (const [method, path] of [
      ['POST', 'social-accounts'],
      ['DELETE', 'social-accounts'],
      ['GET', 'social-accounts/bluesky'],
      ['DELETE', 'social-accounts/bluesky'],
      ['POST', 'social-accounts/bluesky/more'],
      ['GET', 'social-accounts/telegram/chats'],
      ['GET', 'social-accounts/picture'],
      ['POST', 'social-accounts/picture/again'],
      ['POST', 'social-accounts/bluesky/chats'],
      ['POST', 'social-accounts/telegram/more'],
      ['POST', 'social-accounts/x'],
      ['POST', 'social-accounts/..'],
      ['GET', `social-accounts/${ID}`],
      ['PATCH', `social-accounts/${ID}`],
      ['POST', `social-accounts/${ID}`],
      ['DELETE', 'social-accounts/not-an-id'],
      ['GET', `social-accounts/${ID}/test-network-posts`],
      ['POST', `social-accounts/${ID}/secrets`],
      ['POST', `social-accounts/${ID}/test-network-posts/more`],
      ['GET', `social-accounts/${ID}/test-network-posts/undo`],
      ['DELETE', `social-accounts/${ID}/test-network-posts/undo`],
      ['PATCH', `social-accounts/${ID}/test-network-posts/undo`],
      ['POST', `social-accounts/${ID}/test-network-posts/undo/more`],
      ['POST', `social-accounts/${ID}/other/undo`],
      ['POST', 'social-accounts/not-an-id/test-network-posts/undo'],
      ['POST', 'social-accounts/bluesky/test-network-posts/undo'],
      ['POST', 'social-accounts/../test-network-posts/undo'],
    ] as const) {
      expect([method, path, forwarded(method, path)]).toEqual([method, path, 'refused 404']);
    }
  });

  it('refuses a connect, a disconnect or a change of posts from another site, without the page header, or as a form', () => {
    expect(forwarded('POST', 'social-accounts/bluesky', { clientHeader: null })).toBe('refused 403');
    expect(forwarded('POST', 'social-accounts/bluesky', { fetchSite: 'cross-site' })).toBe('refused 403');
    expect(forwarded('POST', 'social-accounts/bluesky', { origin: 'https://evil.example' })).toBe('refused 403');
    expect(forwarded('POST', 'social-accounts/bluesky', { contentType: 'application/x-www-form-urlencoded' })).toBe('refused 415');
    expect(forwarded('DELETE', `social-accounts/${ID}`, { clientHeader: null })).toBe('refused 403');
    expect(forwarded('POST', `social-accounts/${ID}/test-network-posts`, { clientHeader: null })).toBe('refused 403');
    expect(forwarded('POST', `social-accounts/${ID}/test-network-posts`, { contentType: 'text/plain' })).toBe('refused 415');
  });

  it('a list passes on only its named parts of the address, the Calendar range among them', () => {
    expect(SEARCH_NAMES['posts-list']).toEqual(['view', 'after', 'q', 'from', 'to']);
    expect(SEARCH_NAMES['drafts-list']).toEqual(['q', 'after']);
  });

  it('passes on the saved choices calls by name, and nothing else under saved choices', () => {
    expect(forwarded('GET', 'saved-choices')).toBe('/api/saved-choices');
    expect(forwarded('PUT', `saved-choices/${ID}`)).toBe(`/api/saved-choices/${ID}`);
    expect(forwarded('DELETE', `saved-choices/${ID}`)).toBe(`/api/saved-choices/${ID}`);
    expect(planCall(call('PUT', `saved-choices/${ID}`))).toMatchObject({ hasBody: true, search: 'none' });
    expect(forwarded('POST', 'saved-choices')).toBe('refused 404');
    expect(forwarded('GET', `saved-choices/${ID}`)).toBe('refused 404');
    expect(forwarded('PUT', 'saved-choices/not-an-id')).toBe('refused 404');
    expect(forwarded('PUT', `saved-choices/${ID}/more`)).toBe('refused 404');
    // A change needs this app's own page and a JSON body.
    expect(forwarded('PUT', `saved-choices/${ID}`, { clientHeader: null })).toBe('refused 403');
    expect(forwarded('DELETE', `saved-choices/${ID}`, { fetchSite: 'cross-site' })).toBe('refused 403');
    expect(forwarded('PUT', `saved-choices/${ID}`, { contentType: 'application/x-www-form-urlencoded' })).toBe('refused 415');
  });

  it('passes on "Email me at launch" as a POST with a JSON body, from this app\'s own pages only, once the list is open', () => {
    const open = { emailList: true };
    expect(planCall(call('POST', 'early-access', open))).toEqual({ kind: 'forward', path: '/api/early-access', hasBody: true, search: 'none' });
    expect(forwarded('GET', 'early-access', open)).toBe('refused 404');
    expect(forwarded('POST', 'early-access/more', open)).toBe('refused 404');
    expect(forwarded('POST', 'early-access', { ...open, clientHeader: null })).toBe('refused 403');
    expect(forwarded('POST', 'early-access', { ...open, fetchSite: 'cross-site' })).toBe('refused 403');
    expect(forwarded('POST', 'early-access', { ...open, contentType: 'application/x-www-form-urlencoded' })).toBe('refused 415');
  });

  it('passes on the Mastodon lookup as a POST with a JSON body, from this app\'s own pages only', () => {
    expect(planCall(call('POST', 'tools/mastodon-limit'))).toEqual({ kind: 'forward', path: '/api/tools/mastodon-limit', hasBody: true, search: 'none' });
    expect(forwarded('GET', 'tools/mastodon-limit')).toBe('refused 404');
    // The list of servers is read by the page's server, never through the proxy.
    expect(forwarded('GET', 'tools/mastodon-limits')).toBe('refused 404');
    expect(forwarded('POST', 'tools/mastodon-limit/more')).toBe('refused 404');
    expect(forwarded('POST', 'tools')).toBe('refused 404');
    expect(forwarded('POST', 'tools/mastodon-limit', { clientHeader: null })).toBe('refused 403');
    expect(forwarded('POST', 'tools/mastodon-limit', { fetchSite: 'cross-site' })).toBe('refused 403');
    expect(forwarded('POST', 'tools/mastodon-limit', { contentType: 'application/x-www-form-urlencoded' })).toBe('refused 415');
  });

  it('passes on no "Email me at launch" while the list is closed (no privacy page), on either host', () => {
    expect(forwarded('POST', 'early-access', { emailList: false })).toBe('refused 404');
    expect(forwarded('POST', 'early-access', { emailList: false, host: 'builtiz.com', origin: 'https://builtiz.com' })).toBe('refused 404');
    // The privacy page exists (26 Nov 2026), so the list is open by default.
    expect(forwarded('POST', 'early-access', { host: 'builtiz.com', origin: 'https://builtiz.com' })).not.toMatch(/^refused/);
  });

  it('names the app as the origin of the site\'s own calls sent from the site host, and of nothing else', () => {
    const site = { siteHost: 'builtiz.com', appUrl: 'https://app.builtiz.com' };
    expect(originPassedOn({ path: '/api/early-access', origin: 'https://builtiz.com', ...site })).toBe('https://app.builtiz.com');
    expect(originPassedOn({ path: '/api/early-access', origin: 'http://builtiz.com:3570', ...site })).toBe('https://app.builtiz.com');
    expect(originPassedOn({ path: '/api/early-access', origin: 'https://app.builtiz.com', ...site })).toBe('https://app.builtiz.com');
    expect(originPassedOn({ path: '/api/early-access', origin: 'https://evil.test', ...site })).toBe('https://evil.test');
    expect(originPassedOn({ path: '/api/early-access', origin: 'https://builtiz.com.evil.test', ...site })).toBe('https://builtiz.com.evil.test');
    expect(originPassedOn({ path: '/api/drafts', origin: 'https://builtiz.com', ...site })).toBe('https://builtiz.com');
    expect(originPassedOn({ path: '/api/tools/mastodon-limit', origin: 'https://builtiz.com', ...site })).toBe('https://app.builtiz.com');
    expect(originPassedOn({ path: '/api/tools/mastodon-limit', origin: 'https://evil.test', ...site })).toBe('https://evil.test');
    expect(originPassedOn({ path: '/api/early-access', origin: null, ...site })).toBeNull();
    expect(originPassedOn({ path: '/api/early-access', origin: 'https://builtiz.com', siteHost: null, appUrl: null })).toBe('https://builtiz.com');
    expect(originPassedOn({ path: '/api/early-access', origin: 'not a url', ...site })).toBe('not a url');
  });

  it('passes on a link preview as a GET with only its address', () => {
    expect(planCall(call('GET', 'link-previews'))).toEqual({ kind: 'forward', path: '/api/link-previews', hasBody: false, search: 'link-preview' });
    expect(SEARCH_NAMES['link-preview']).toEqual(['url']);
    expect(forwarded('POST', 'link-previews')).toBe('refused 404');
    expect(forwarded('GET', 'link-previews/more')).toBe('refused 404');
    expect(forwarded('GET', 'link-previews', { origin: 'https://evil.test' })).toBe('refused 403');
  });

  it('passes on a change to the account only as PATCH', () => {
    expect(forwarded('PATCH', 'account')).toBe('/api/account');
    expect(forwarded('GET', 'account')).toBe('refused 404');
    expect(forwarded('PATCH', 'account/other')).toBe('refused 404');
  });

  it('passes on Settings > Privacy as GET and PATCH only', () => {
    expect(forwarded('GET', 'analytics')).toBe('/api/analytics');
    expect(forwarded('PATCH', 'analytics')).toBe('/api/analytics');
    expect(forwarded('POST', 'analytics')).toBe('refused 404');
    expect(forwarded('PATCH', 'analytics/other')).toBe('refused 404');
    expect(forwarded('PATCH', 'analytics', { clientHeader: null })).toBe('refused 403');
  });

  it('forwards only the same-origin checkout stage POST with the client header and JSON', () => {
    const path = 'analytics/checkout';
    expect(planCall(call('POST', path))).toEqual({ kind: 'forward', path: '/api/analytics/checkout', hasBody: true, search: 'none' });
    expect(forwarded('GET', path)).toBe('refused 404');
    expect(forwarded('PATCH', path)).toBe('refused 404');
    expect(forwarded('POST', path + '/other')).toBe('refused 404');
    expect(forwarded('POST', path, { origin: 'https://other.test' })).toBe('refused 403');
    expect(forwarded('POST', path, { fetchSite: 'cross-site' })).toBe('refused 403');
    expect(forwarded('POST', path, { clientHeader: null })).toBe('refused 403');
    expect(forwarded('POST', path, { contentType: 'text/plain' })).toBe('refused 415');
  });

  it('refuses a change to posts or the account without the page header or as a form', () => {
    expect(forwarded('POST', `posts/${ID}/cancel`, { clientHeader: null })).toBe('refused 403');
    expect(forwarded('PATCH', 'account', { clientHeader: null })).toBe('refused 403');
    expect(forwarded('POST', `drafts/${ID}/schedule`, { contentType: 'application/x-www-form-urlencoded' })).toBe('refused 415');
  });

  it('passes on the sign-in calls this app uses, by name', () => {
    expect(forwarded('POST', 'auth/sign-in/email')).toBe('/api/auth/sign-in/email');
    expect(forwarded('POST', 'auth/sign-out')).toBe('/api/auth/sign-out');
    expect(forwarded('GET', 'auth/list-accounts')).toBe('/api/auth/list-accounts');
    expect(forwarded('GET', 'auth/callback/google')).toBe('/api/auth/callback/google');
    expect(forwarded('GET', 'auth/reset-password/some-token_1')).toBe('/api/auth/reset-password/some-token_1');
    expect(forwarded('GET', 'me')).toBe('/api/me');
    expect(forwarded('GET', 'devices')).toBe('/api/devices');
    expect(forwarded('DELETE', `devices/${ID}`)).toBe(`/api/devices/${ID}`);
    expect(forwarded('DELETE', 'devices/not-an-id')).toBe('refused 404');
    expect(forwarded('GET', 'sign-in-options')).toBe('/api/sign-in-options');
    expect(forwarded('POST', 'setup')).toBe('/api/setup');
    expect(forwarded('POST', 'password')).toBe('/api/password');
  });

  it("does not pass on the sign-in library's other addresses, or any other API address", () => {
    for (const path of ['auth/list-sessions', 'auth/get-session', 'auth/revoke-session', 'auth/update-user', 'auth/delete-user', 'auth/change-email', 'auth/get-access-token', 'auth/admin/list-users', 'auth/error', 'auth/callback/google/extra', 'auth/callback/..%2Fme', 'auth/callback/..', 'auth/reset-password/.', 'auth/callback/a.b']) {
      expect([path, forwarded('POST', path)]).toEqual([path, 'refused 404']);
      expect([path, forwarded('GET', path)]).toEqual([path, 'refused 404']);
    }
    for (const path of ['status', 'readyz', 'healthz/extra', 'me/extra', 'auth', '']) {
      expect([path, forwarded('GET', path)]).toEqual([path, 'refused 404']);
    }
    expect(forwarded('GET', 'auth/sign-in/email')).toBe('refused 404');
    expect(forwarded('POST', 'me')).toBe('refused 404');
  });

  it('passes on the health check, which says which commit runs, and never the posting status (9 Dec)', () => {
    expect(planCall(call('GET', 'healthz', { origin: null, fetchSite: null }))).toEqual({ kind: 'forward', path: '/api/healthz', hasBody: false, search: 'none' });
    expect(forwarded('POST', 'healthz')).toBe('refused 404');
    expect(forwarded('GET', 'status', { origin: null, fetchSite: null })).toBe('refused 404');
    expect(forwarded('GET', 'healthz', { origin: 'https://evil.example' })).toBe('refused 403');
  });
});

describe('Approvals', () => {
  it('passes on the list, Approve all and its Undo, each by its one method', () => {
    expect(planCall(call('GET', 'approvals'))).toEqual({ kind: 'forward', path: '/api/approvals', hasBody: false, search: 'approvals-list' });
    expect(SEARCH_NAMES['approvals-list']).toEqual(['order']);
    expect(planCall(call('POST', 'drafts/schedule-many'))).toEqual({ kind: 'forward', path: '/api/drafts/schedule-many', hasBody: true, search: 'none' });
    expect(planCall(call('POST', 'posts/cancel-many'))).toEqual({ kind: 'forward', path: '/api/posts/cancel-many', hasBody: true, search: 'none' });
    expect(planCall(call('GET', 'approvals/count'))).toEqual({ kind: 'forward', path: '/api/approvals/count', hasBody: false, search: 'none' });
    expect(forwarded('POST', 'approvals/count')).toBe('refused 404');
    expect(forwarded('GET', 'approvals/count/more')).toBe('refused 404');
    expect(forwarded('POST', 'approvals')).toBe('refused 404');
    expect(forwarded('GET', 'approvals/more')).toBe('refused 404');
    expect(forwarded('GET', 'drafts/schedule-many')).toBe('refused 404');
    expect(forwarded('GET', 'posts/cancel-many')).toBe('refused 404');
    expect(forwarded('POST', 'drafts/schedule-many/more')).toBe('refused 404');
  });

  it('has the same checks as every other call that changes something', () => {
    for (const path of ['drafts/schedule-many', 'posts/cancel-many']) {
      expect(forwarded('POST', path, { clientHeader: null })).toBe('refused 403');
      expect(forwarded('POST', path, { fetchSite: 'cross-site' })).toBe('refused 403');
      expect(forwarded('POST', path, { origin: 'https://evil.example' })).toBe('refused 403');
      expect(forwarded('POST', path, { contentType: 'text/plain' })).toBe('refused 415');
    }
  });
});

describe('the Undo link from an assistant post email', () => {
  it('passes on only a POST to one link, by its id, with the same checks as every change', () => {
    expect(planCall(call('POST', `undo-links/${ID}`))).toEqual({ kind: 'forward', path: `/api/undo-links/${ID}`, hasBody: true, search: 'none' });
    expect(forwarded('GET', `undo-links/${ID}`)).toBe('refused 404');
    expect(forwarded('POST', 'undo-links/not-an-id')).toBe('refused 404');
    expect(forwarded('POST', 'undo-links')).toBe('refused 404');
    expect(forwarded('POST', `undo-links/${ID}/more`)).toBe('refused 404');
    expect(forwarded('POST', `undo-links/${ID}`, { clientHeader: null })).toBe('refused 403');
    expect(forwarded('POST', `undo-links/${ID}`, { origin: 'https://evil.example' })).toBe('refused 403');
  });
});

describe('the Undo of a move of posts to a social account', () => {
  const path = `social-accounts/${ID}/test-network-posts/undo`;

  it('is passed on as a POST with a JSON body, to exactly its own address', () => {
    expect(planCall(call('POST', path))).toEqual({ kind: 'forward', path: `/api/social-accounts/${ID}/test-network-posts/undo`, hasBody: true, search: 'none' });
  });

  it('has the same checks as every other call that changes something', () => {
    expect(forwarded('POST', path, { clientHeader: null })).toBe('refused 403');
    expect(forwarded('POST', path, { fetchSite: 'cross-site' })).toBe('refused 403');
    expect(forwarded('POST', path, { origin: 'https://evil.example' })).toBe('refused 403');
    expect(forwarded('POST', path, { contentType: 'application/x-www-form-urlencoded' })).toBe('refused 415');
    expect(forwarded('POST', path, { contentType: 'text/plain' })).toBe('refused 415');
    expect(forwarded('POST', path, { contentType: null })).toBe('refused 415');
  });
});

describe('a call from another site', () => {
  it('is refused when the browser names another site', () => {
    expect(forwarded('POST', 'drafts', { origin: 'https://evil.example' })).toBe('refused 403');
    expect(forwarded('GET', 'drafts', { origin: 'https://evil.example' })).toBe('refused 403');
    expect(forwarded('POST', 'auth/sign-out', { origin: 'https://evil.example' })).toBe('refused 403');
  });

  it('is refused for a change when the browser calls it cross-site, or the page did not add its header', () => {
    expect(forwarded('POST', 'auth/sign-out', { origin: null, fetchSite: 'cross-site' })).toBe('refused 403');
    expect(forwarded('POST', 'drafts', { clientHeader: null })).toBe('refused 403');
    expect(forwarded('DELETE', `drafts/${ID}`, { clientHeader: null })).toBe('refused 403');
    expect(forwarded('POST', 'auth/sign-in/email', { clientHeader: 'something-else' })).toBe('refused 403');
  });

  it('says it in the API\'s own sentence, which the sign-in screens recognise as "opened at another address"', () => {
    expect(planCall(call('POST', 'auth/sign-in/email', { origin: null, fetchSite: 'cross-site' }))).toMatchObject({ kind: 'refuse', status: 403, message: NOT_THROUGH_THE_APP });
  });

  it('lets a network send the person back, which is a cross-site visit that changes nothing here by itself', () => {
    expect(forwarded('GET', 'auth/callback/github', { origin: null, fetchSite: 'cross-site', clientHeader: null })).toBe('/api/auth/callback/github');
    expect(forwarded('GET', 'auth/verify-email', { origin: null, fetchSite: 'none', clientHeader: null })).toBe('/api/auth/verify-email');
  });

  it('passes on only JSON bodies', () => {
    expect(forwarded('POST', 'drafts', { contentType: 'application/x-www-form-urlencoded' })).toBe('refused 415');
    expect(forwarded('POST', 'auth/sign-in/email', { contentType: 'text/plain' })).toBe('refused 415');
    expect(forwarded('POST', 'drafts', { contentType: 'application/json; charset=utf-8' })).toBe('/api/drafts');
  });
});

describe("the caller's address", () => {
  it('is the one the outermost trusted proxy saw, never one the caller wrote', () => {
    // One proxy in front (the default): it adds what it saw at the end. Anything before that, the caller wrote.
    expect(clientAddress('203.0.113.9', 1)).toBe('203.0.113.9');
    expect(clientAddress('1.2.3.4, 203.0.113.9', 1)).toBe('203.0.113.9');
    // Two proxies in front: the last entry is the first proxy, the one before it is the caller.
    expect(clientAddress('1.2.3.4, 203.0.113.9, 10.0.0.1', 2)).toBe('203.0.113.9');
    expect(clientAddress('2001:db8::1', 1)).toBe('2001:db8::1');
  });

  it('is nothing when no proxy is in front, when the list is too short, or when it is not an address', () => {
    expect(clientAddress('203.0.113.9', 0)).toBeUndefined();
    expect(clientAddress('203.0.113.9', 2)).toBeUndefined();
    expect(clientAddress(null, 1)).toBeUndefined();
    expect(clientAddress('not an address; drop table', 1)).toBeUndefined();
    expect(clientAddress('203.0.113.9', Number.NaN)).toBeUndefined();
  });
});

describe('the warning at start', () => {
  it('says so when the API is behind this proxy and no caller address can be passed on (audit, 13 Dec)', () => {
    // Every sign-in guess would then count as one caller, so a few wrong guesses lock everyone out.
    expect(callersCountedTogether({ PROXY_SECRET: 'x'.repeat(40) })).toBe(true);
    expect(callersCountedTogether({ PROXY_SECRET: 'x'.repeat(40), TRUSTED_PROXY_HOPS: '0' })).toBe(true);
    expect(callersCountedTogether({ PROXY_SECRET: 'x'.repeat(40), TRUSTED_PROXY_HOPS: 'one' })).toBe(true);
    expect(callersCountedTogether({ PROXY_SECRET: 'x'.repeat(40), TRUSTED_PROXY_HOPS: '1.5' })).toBe(true);
  });

  it('says nothing when a proxy in front is counted, or when the API is not behind this proxy (a copy on one machine)', () => {
    expect(callersCountedTogether({ PROXY_SECRET: 'x'.repeat(40), TRUSTED_PROXY_HOPS: '1' })).toBe(false);
    expect(callersCountedTogether({ PROXY_SECRET: 'x'.repeat(40), TRUSTED_PROXY_HOPS: '2' })).toBe(false);
    expect(callersCountedTogether({})).toBe(false);
    expect(callersCountedTogether({ PROXY_SECRET: '', TRUSTED_PROXY_HOPS: '0' })).toBe(false);
  });
});

describe('what is passed on with a call', () => {
  it('includes the cookie and the account the call is meant for, which the API checks against each other', () => {
    expect([...PASSED_ON].sort()).toEqual(['cookie', 'origin', 'user-agent', 'x-builtiz-account']);
  });
});

describe('answers passed back', () => {
  it('are JSON only', () => {
    expect(isJson('application/json; charset=utf-8')).toBe(true);
    expect(isJson('text/html')).toBe(false);
    expect(isJson(null)).toBe(false);
  });
});

describe('the LinkedIn sign-in round trip', () => {
  it('passes on the start from this app, and the return LinkedIn sends the browser to', () => {
    expect(forwarded('POST', 'social-accounts/linkedin/start')).toBe('/api/social-accounts/linkedin/start');
    // The return is a page load from LinkedIn's site: no header of this app, no origin, cross-site.
    const back = planCall(call('GET', 'social-accounts/linkedin/return', { origin: null, clientHeader: null, fetchSite: 'cross-site' }));
    expect(back).toEqual({ kind: 'forward', path: '/api/social-accounts/linkedin/return', hasBody: false, search: 'connect-return' });
    expect(SEARCH_NAMES['connect-return']).toEqual(['code', 'state', 'error']);
  });

  it('refuses a start from another site, and everything else under the network', () => {
    expect(forwarded('POST', 'social-accounts/linkedin/start', { fetchSite: 'cross-site' })).toBe('refused 403');
    expect(forwarded('POST', 'social-accounts/linkedin/start', { clientHeader: null })).toBe('refused 403');
    expect(forwarded('POST', 'social-accounts/linkedin/return')).toBe('refused 404');
    expect(forwarded('GET', 'social-accounts/linkedin/start')).toBe('refused 404');
    expect(forwarded('POST', 'social-accounts/linkedin')).toBe('refused 404');
    expect(forwarded('GET', 'social-accounts/bluesky/return')).toBe('refused 404');
  });

  it('passes on the same round trip for X and Threads, and for Mastodon after its address, from their rules', () => {
    for (const network of ['x', 'threads', 'mastodon']) {
      expect(forwarded('POST', `social-accounts/${network}/start`)).toBe(`/api/social-accounts/${network}/start`);
      const back = planCall(call('GET', `social-accounts/${network}/return`, { origin: null, clientHeader: null, fetchSite: 'cross-site' }));
      expect(back).toMatchObject({ kind: 'forward', path: `/api/social-accounts/${network}/return` });
      // None of them takes an app password here.
      expect(forwarded('POST', `social-accounts/${network}`)).toBe('refused 404');
    }
  });

  it('passes on the check before Schedule', () => {
    expect(forwarded('POST', `drafts/${ID}/schedule-check`)).toBe(`/api/drafts/${ID}/schedule-check`);
  });

  it('passes on the answer to "did it reach the network?"', () => {
    expect(forwarded('POST', `posts/${ID}/settle`)).toBe(`/api/posts/${ID}/settle`);
    expect(forwarded('GET', `posts/${ID}/settle`)).toBe('refused 404');
    expect(forwarded('POST', `posts/${ID}/post-as-planned`)).toBe(`/api/posts/${ID}/post-as-planned`);
  });
});

describe('an AI assistant\'s server calls', () => {
  const plan = (method: string, pathname: string, contentType: string | null = null) => planAssistantCall({ method, pathname, contentType });

  it('passes on the MCP server by POST with JSON, with the token and the MCP headers, and never a cookie', () => {
    const mcp = plan('POST', '/mcp', 'application/json');
    expect(mcp).toEqual(expect.objectContaining({ kind: 'assistant', path: '/mcp', hasBody: true, answers: 'mcp' }));
    if (mcp?.kind !== 'assistant') throw new Error('not passed on');
    expect(mcp.passOn).toContain('authorization');
    expect(mcp.passOn).toContain('mcp-protocol-version');
    expect(mcp.passOn).not.toContain('cookie');
    expect(mcp.passOn).not.toContain('origin');
    expect(plan('GET', '/mcp')).toEqual(expect.objectContaining({ kind: 'refuse', status: 405 }));
    expect(plan('POST', '/mcp', 'text/plain')).toEqual(expect.objectContaining({ kind: 'refuse', status: 415 }));
  });

  it('passes on the descriptions by GET, and nothing else under .well-known', () => {
    for (const path of ['/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-protected-resource', '/.well-known/oauth-authorization-server/api/auth', '/.well-known/openid-configuration/api/auth']) {
      expect(plan('GET', path)).toEqual(expect.objectContaining({ kind: 'assistant', path, hasBody: false }));
    }
    expect(plan('POST', '/.well-known/oauth-protected-resource/mcp')).toEqual(expect.objectContaining({ kind: 'refuse', status: 405 }));
    expect(plan('GET', '/.well-known/anything-else')).toBeNull();
    expect(plan('GET', '/api/auth/jwks')).toEqual(expect.objectContaining({ kind: 'assistant', path: '/api/auth/jwks', hasBody: false }));
  });

  it('passes on the token, registering and hand-back as a form or JSON, with no browser rules', () => {
    expect(plan('POST', '/api/auth/oauth2/token', 'application/x-www-form-urlencoded')).toEqual(expect.objectContaining({ kind: 'assistant', path: '/api/auth/oauth2/token' }));
    expect(plan('POST', '/api/auth/oauth2/register', 'application/json')).toEqual(expect.objectContaining({ kind: 'assistant', path: '/api/auth/oauth2/register' }));
    expect(plan('POST', '/api/auth/oauth2/revoke', 'application/x-www-form-urlencoded; charset=utf-8')).toEqual(expect.objectContaining({ kind: 'assistant' }));
    expect(plan('POST', '/api/auth/oauth2/token', 'multipart/form-data')).toEqual(expect.objectContaining({ kind: 'refuse', status: 415 }));
    expect(plan('GET', '/api/auth/oauth2/token')).toEqual(expect.objectContaining({ kind: 'refuse', status: 405 }));
    // A terminal's first call (builtiz login): it asks for a code with a form, as OAuth sends it.
    expect(plan('POST', '/api/auth/device/code', 'application/x-www-form-urlencoded')).toEqual(expect.objectContaining({ kind: 'assistant', path: '/api/auth/device/code', waitMs: CALL_WAIT_MS }));
    // The library's own screens for a code are closed, and are not assistant calls.
    for (const path of ['/api/auth/device', '/api/auth/device/approve', '/api/auth/device/deny', '/api/auth/device/token']) expect(plan('POST', path, 'application/json')).toBeNull();
    expect(forwarded('POST', 'auth/device/approve')).toBe('refused 404');
    expect(forwarded('GET', 'auth/device')).toBe('refused 404');
    // The library's other OAuth addresses are not assistant calls, and the browser's rules do not pass them either.
    expect(plan('POST', '/api/auth/oauth2/consent', 'application/json')).toBeNull();
    expect(forwarded('POST', 'auth/oauth2/consent')).toBe('refused 404');
    expect(forwarded('POST', 'auth/oauth2/introspect')).toBe('refused 404');
  });

  it('waits longer for the sign-in\'s token than for any other call (failure audit and security review, 9 Dec)', () => {
    // A code is used once: a token call cut while the API still works on it leaves the app with nothing, and the person
    // must connect again. The API's own limits end such a call well within this.
    expect(plan('POST', '/api/auth/oauth2/token', 'application/x-www-form-urlencoded')).toEqual(expect.objectContaining({ kind: 'assistant', waitMs: SIGN_IN_WAIT_MS }));
    expect(SIGN_IN_WAIT_MS).toBeGreaterThan(CALL_WAIT_MS);
    // Registering and the hand-back burn no code: a caller with no key holds the host no longer than any call.
    for (const path of ['/api/auth/oauth2/register', '/api/auth/oauth2/revoke']) {
      expect(plan('POST', path, 'application/json')).toEqual(expect.objectContaining({ kind: 'assistant', waitMs: CALL_WAIT_MS }));
    }
    expect(plan('POST', '/mcp', 'application/json')).toEqual(expect.objectContaining({ waitMs: CALL_WAIT_MS }));
    expect(plan('GET', '/.well-known/oauth-protected-resource/mcp')).toEqual(expect.objectContaining({ waitMs: CALL_WAIT_MS }));
  });

  it('passes the event stream back only from the MCP server', () => {
    expect(isAssistantAnswer('text/event-stream', 'mcp')).toBe(true);
    expect(isAssistantAnswer('text/event-stream', 'json')).toBe(false);
    expect(isAssistantAnswer('text/html', 'mcp')).toBe(false);
  });

  it('passes on the sign-in link a browser opens, with its whole address', () => {
    expect(planCall(call('GET', 'auth/oauth2/authorize'))).toEqual({ kind: 'forward', path: '/api/auth/oauth2/authorize', hasBody: false, search: 'all' });
  });

  describe('when the API did not answer that link (failure audit, 9 Dec)', () => {
    const link = '?response_type=code&client_id=https%3A%2F%2Fclaude.ai%2Foauth&state=a%26b&scope=drafts+posts';
    const fallback = (status: number | null, pageLoad = true, path = '/api/auth/oauth2/authorize') => authorizeFallback({ path, pageLoad, status, search: link });

    it('sends the browser to the permission screen, which says so and opens the same link again', () => {
      // Not reached, too slow, or an answer this app cannot read (a host's error page during a deploy).
      const to = fallback(null);
      expect(to).toBe(`/assistants/allow?authorize=${encodeURIComponent(link.slice(1))}`);
      // The API's own trouble too.
      expect(fallback(500)).toBe(to);
      expect(fallback(503)).toBe(to);
      // The screen opens the very same link, on this site only.
      expect(authorizeAgain(new URL(to!, 'https://app.builtiz.test').search.slice(1))).toBe(`/api/auth/oauth2/authorize${link}`);
    });

    it('leaves every other answer and call as it is', () => {
      // The library's own answers: a redirect, or a refusal of a link that cannot be used.
      expect(fallback(302)).toBeNull();
      expect(fallback(400)).toBeNull();
      // A call from the app's code, not a page the browser opened, keeps its JSON.
      expect(fallback(null, false)).toBeNull();
      expect(fallback(null, true, '/api/auth/list-accounts')).toBeNull();
    });

    it('opens only the sign-in link again, whatever the address holds', () => {
      expect(authorizeAgain('request=abc&sig=x')).toBeNull();
      expect(authorizeAgain('')).toBeNull();
      expect(authorizeAgain('authorize=')).toBeNull();
      // A link that tries to leave the sign-in address stays on it: what follows `?` is only ever its query.
      expect(authorizeAgain(`authorize=${encodeURIComponent('/../../evil?x=1')}`)).toBe(`/api/auth/oauth2/authorize?${'/../../evil?x=1'}`);
      expect(authorizeAgain(`authorize=${encodeURIComponent('https://evil.test/')}`)).toMatch(/^\/api\/auth\/oauth2\/authorize\?/);
    });
  });

  it('passes on Settings > AI assistants and the permission screen, as a signed-in browser\'s calls', () => {
    expect(planCall(call('GET', 'assistants'))).toEqual({ kind: 'forward', path: '/api/assistants', hasBody: false, search: 'none' });
    expect(planCall(call('GET', 'assistants/allow'))).toEqual({ kind: 'forward', path: '/api/assistants/allow', hasBody: false, search: 'assistant-request' });
    for (const action of ['review', 'confirm-review']) {
      expect(forwarded('POST', `assistants/${action}`)).toBe(`/api/assistants/${action}`);
      expect(planCall(call('GET', `assistants/${action}`)).kind).not.toBe('forward');
      expect(planCall(call('POST', `assistants/${action}/extra`)).kind).not.toBe('forward');
    }
    expect(forwarded('POST', 'assistants/allow')).toBe('refused 409');
    expect(forwarded('POST', 'assistants/allow/reviewed')).toBe('/api/assistants/allow/reviewed');
    expect(forwarded('POST', 'assistants/allow/drafts-reviewed')).toBe('/api/assistants/allow/drafts-reviewed');
    expect(forwarded('GET', 'assistants/allow/drafts-reviewed')).toBe('refused 404');
    expect(forwarded('POST', 'assistants/allow/drafts-reviewed/extra')).toBe('refused 404');
    expect(forwarded('POST', 'assistants/allow/drafts-reviewed', { clientHeader: null })).toBe('refused 403');
    expect(forwarded('GET', 'assistants/allow/reviewed')).toBe('refused 404');
    expect(forwarded('POST', 'assistants/allow/reviewed/extra')).toBe('refused 404');
    expect(forwarded('POST', 'assistants/deny')).toBe('/api/assistants/deny');
    expect(planCall(call('PATCH', `assistants/${ID}/access`))).toEqual({
      kind: 'forward', path: `/api/assistants/${ID}/access`, hasBody: true, search: 'none',
    });
    expect(planCall(call('PATCH', `assistants/${ID}`))).toEqual({
      kind: 'refuse', status: 409, message: 'Nothing changed. Reload Settings to review the current permissions and try again.',
    });
    expect(forwarded('PATCH', 'assistants/not-an-id/access')).toBe('refused 404');
    expect(forwarded('PATCH', `assistants/${ID}/access/extra`)).toBe('refused 404');
    expect(forwarded('GET', `assistants/${ID}/access`)).toBe('refused 404');
    expect(forwarded('PATCH', `assistants/${ID}/access`, { clientHeader: null })).toBe('refused 403');
    expect(forwarded('DELETE', `assistants/${ID}`)).toBe(`/api/assistants/${ID}`);
    expect(forwarded('DELETE', 'assistants/not-an-id')).toBe('refused 404');
    expect(forwarded('POST', 'assistants')).toBe('refused 404');
    expect(forwarded('GET', 'assistants/deny')).toBe('refused 404');
    expect(forwarded('POST', 'assistants/allow/reviewed', { clientHeader: null })).toBe('refused 403');
    expect(SEARCH_NAMES['assistant-request']).toEqual(['request']);
  });

  it("passes on the screen for a terminal's code (builtiz login): what it is, then Allow or Not now", () => {
    expect(planCall(call('GET', 'assistants/code'))).toEqual({ kind: 'forward', path: '/api/assistants/code', hasBody: false, search: 'assistant-code' });
    expect(forwarded('POST', 'assistants/code')).toBe('refused 409');
    expect(forwarded('POST', 'assistants/code/reviewed')).toBe('/api/assistants/code/reviewed');
    expect(forwarded('GET', 'assistants/code/reviewed')).toBe('refused 404');
    expect(forwarded('POST', 'assistants/code/reviewed/extra')).toBe('refused 404');
    expect(forwarded('POST', 'assistants/code/deny')).toBe('/api/assistants/code/deny');
    expect(forwarded('GET', 'assistants/code/deny')).toBe('refused 404');
    expect(forwarded('DELETE', 'assistants/code')).toBe('refused 404');
    expect(forwarded('POST', 'assistants/code/other')).toBe('refused 404');
    expect(forwarded('POST', 'assistants/code/reviewed', { clientHeader: null })).toBe('refused 403');
    expect(SEARCH_NAMES['assistant-code']).toEqual(['userCode']);
  });
});

describe('what a proxy says when the API did not answer', () => {
  it('says too slow only for its own time limit, and not reached for anything else', () => {
    expect(notReachedLine(new DOMException('The operation timed out.', 'TimeoutError'))).toBe('Builtiz did not answer in time. Try again in 1 minute.');
    expect(notReachedLine(new TypeError('fetch failed'))).toBe('Builtiz is not answering right now. Try again in 1 minute.');
    expect(notReachedLine(new DOMException('aborted', 'AbortError'))).toBe('Builtiz is not answering right now. Try again in 1 minute.');
  });
});

describe('Names and tags for the editor', () => {
  it('passes on the name search and the tag list, each by its one method', () => {
    expect(planCall(call('POST', 'name-suggestions'))).toEqual({ kind: 'forward', path: '/api/name-suggestions', hasBody: true, search: 'none' });
    expect(planCall(call('GET', 'tags'))).toEqual({ kind: 'forward', path: '/api/tags', hasBody: false, search: 'none' });
    expect(forwarded('GET', 'name-suggestions')).toBe('refused 404');
    expect(forwarded('POST', 'tags')).toBe('refused 404');
    expect(forwarded('GET', 'tags/more')).toBe('refused 404');
    expect(forwarded('POST', 'name-suggestions/more')).toBe('refused 404');
  });

  it('checks the name search like every call that sends a body', () => {
    expect(forwarded('POST', 'name-suggestions', { clientHeader: null })).toBe('refused 403');
    expect(forwarded('POST', 'name-suggestions', { origin: 'https://evil.example' })).toBe('refused 403');
  });
});

describe('how long a browser keeps a stored file', () => {
  it('is an hour, in that browser only, whatever the API said', () => {
    expect(keptFor('private, max-age=31536000, immutable')).toBe('private, max-age=3600');
    expect(keptFor('private, max-age=3600')).toBe('private, max-age=3600');
    expect(keptFor('public, max-age=31536000')).toBe('private, max-age=3600');
    expect(keptFor(null)).toBe('private, max-age=3600');
  });

  it('passes on a mark only when it is one plain mark', () => {
    expect(plainMark('"abc123-2"')).toBe('"abc123-2"');
    expect(plainMark('W/"abc"')).toBe('W/"abc"');
    expect(plainMark('"a", "b"')).toBeNull();
    expect(plainMark('"a\r\nx: y"')).toBeNull();
    expect(plainMark(null)).toBeNull();
  });
});
