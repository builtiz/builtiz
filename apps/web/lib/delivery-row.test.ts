import { describe, expect, it } from 'vitest';
import type { Post } from '@builtiz/contracts';
import { deliveryRowLine, sameDelivery } from './delivery-row';
import { postRows } from './post-rows';

const channelId = '1280000000000000022';
const channelUrl = `https://discord.com/channels/1270000000000000011/${channelId}`;
const discord = { id: 'discord-destination', network: 'discord', name: '#crew', handle: '', state: 'connected' } as const;
const connection = { ...discord, channelUrl, networkAccountId: channelId };

function post(change: Partial<Post> = {}): Post {
  return {
    id: 'post-one', draftId: 'draft-one', title: '', text: 'The photo walk is moving.',
    state: 'checking', problem: 'unclear', network: 'discord', socialAccount: discord,
    publishAt: '2026-12-23T23:40:00.000Z', postedAt: null, url: null, scheduledBy: null, changed: false,
    ...change,
  };
}

describe('delivery recovery in the composer', () => {
  it('names the Discord channel and never offers to resend an unanswered delivery', () => {
    const pending = post();
    const [row] = postRows([pending]);
    expect(row?.next?.kind).toBe('settle');
    const line = deliveryRowLine(pending, row!.line, [connection]);
    expect(line).toMatchObject({
      words: "Discord didn't confirm delivery. Check #crew in Discord before sending again.",
      link: { label: 'Open Discord channel', href: channelUrl },
      action: null,
    });
  });

  it('requires an exact destination and a validated URL from the current connection', () => {
    const pending = post();
    const [row] = postRows([pending]);
    for (const account of [
      { ...connection, id: 'other-account' },
      { ...connection, state: 'disconnected' } as const,
      { ...connection, networkAccountId: '1280000000000000044' },
      { ...connection, channelUrl: 'https://discord.gg/invite' },
    ]) {
      expect(deliveryRowLine(pending, row!.line, [account]).link).toBeNull();
    }
    expect(deliveryRowLine(pending, row!.line, []).link).toBeNull();
  });

  it('leaves automatic checks and completed destinations on their own paths', () => {
    const pending = post({ network: 'x', socialAccount: { ...discord, network: 'x', handle: 'x-example' }, problem: null });
    const done = post({ state: 'posted', problem: null, url: `${channelUrl}/1290000000000000033` });
    const held = post({ state: 'on_hold', problem: 'needs_reconnecting', socialAccount: { ...discord, state: 'needs_reconnecting' } });
    const rows = postRows([pending, done, held]);
    const [checking, posted, waiting] = rows;
    expect(checking?.next).toBeNull();
    expect(deliveryRowLine(pending, checking!.line, [connection]).words).toContain('We are checking with X.');
    expect(deliveryRowLine(done, posted!.line, [connection]).link?.href).toBe(done.url);
    expect(waiting?.next).toBeNull();
    expect(deliveryRowLine(held, waiting!.line, [connection]).action?.accountId).toBe(discord.id);
  });

  it('rejects stale retry actions after late success, state or account changes and a changed time', () => {
    const failed = post({ state: 'failed', problem: 'not_found_after_check' });
    expect(sameDelivery(failed, { ...failed })).toBe(true);
    for (const current of [
      undefined,
      { ...failed, id: 'post-two' },
      { ...failed, draftId: 'draft-two' },
      { ...failed, state: 'posted', problem: null },
      { ...failed, state: 'checking', problem: 'unclear' },
      { ...failed, socialAccount: { ...discord, id: 'other-user' } },
      { ...failed, socialAccount: { ...discord, state: 'needs_reconnecting' } },
      { ...failed, publishAt: '2026-12-24T08:40:00.000Z' },
    ] as const) {
      expect(sameDelivery(failed, current)).toBe(false);
    }
  });
});

it('renders mixed results in the composer with the exact recovery controls in each row', async () => {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { PostRowsPane } = await import('../components/post-rows-pane');
  const id = '123e4567-e89b-42d3-a456-426614174000';
  const pending = post({ id });
  const done = post({
    id: 'post-two', network: 'linkedin',
    socialAccount: { ...discord, id: 'linkedin-destination', name: 'Sam Lee', network: 'linkedin' },
    state: 'posted', problem: null, postedAt: '2026-12-23T23:55:00.000Z',
    url: 'https://www.linkedin.com/feed/update/urn:li:share:1234567890/',
  });
  const account = {
    ...connection, onHold: 0, avatarUrl: null, problem: null,
    connectedAt: '2026-12-23T21:00:00.000Z', signInEndsAt: null, textMax: null,
  };
  const html = renderToStaticMarkup(createElement(PostRowsPane, {
    posts: [done, pending], accounts: [account], zone: 'UTC', owner: null,
    addable: [], busy: null, onTryAgain: () => {}, onAdd: () => {},
  }));
  const [posted, waiting] = html.match(/<li[^>]*data-post-id[^>]*>[\s\S]*?<\/li>/g) ?? [];
  expect(posted).toContain('Sam Lee');
  expect(posted).toContain(done.url!);
  expect(posted).toContain(`Recorded <time dateTime="${done.postedAt}"`);
  expect(posted).not.toContain('Try again');
  expect(waiting).toContain('#crew');
  expect(waiting).toContain(channelUrl);
  expect(waiting).toContain('Needs a check');
  expect(waiting).toContain('Copy reference');
  expect(waiting).toContain(`/settings/support?topic=publishing&amp;ref=${id}`);
  expect(waiting).not.toContain('Try again');
});

it('labels a posted result without a receipt with the time it was recorded', async () => {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { PostRowsPane } = await import('../components/post-rows-pane');
  const result = post({ state: 'posted', problem: null, postedAt: '2026-12-23T23:55:00.000Z' });
  const html = renderToStaticMarkup(createElement(PostRowsPane, {
    posts: [result], accounts: [], zone: 'UTC', owner: null,
    addable: [], busy: null, onTryAgain: () => {}, onAdd: () => {},
  }));
  // An API row marked posted after a person's answer has no receipt. A provider can omit its receipt too.
  expect(html).toContain(`Recorded <time dateTime="${result.postedAt}"`);
  expect(html).not.toContain('View on Discord');
});
