import type { AttachedMedia, Draft, Post, SocialAccount } from '@builtiz/contracts';
import { describe, expect, it } from 'vitest';
import { followUpMedia, followUpSource } from './follow-up';

const account = (id: string, network: SocialAccount['network'], state: SocialAccount['state'] = 'connected'): SocialAccount => ({
  id, network, state, handle: id, name: id, avatarUrl: null, problem: null, connectedAt: '', signInEndsAt: null,
} as SocialAccount);

const picture = (id: string, kind: AttachedMedia['kind'] = 'image'): AttachedMedia => ({
  id, kind, url: '/api/media/' + id, description: 'Photo ' + id,
  contentType: kind === 'video' ? 'video/mp4' : 'image/png', width: 50, height: 50, bytes: 70,
});

const delivery = (id: string, destination: SocialAccount, text: string, postedAt: string, media: AttachedMedia[] = []): Post => ({
  id, network: destination.network, socialAccount: destination, title: 'Release',
  text, postedAt, state: 'posted', media, publishAt: postedAt,
  draftId: 'release', url: null, problem: null, changed: false, scheduledBy: null,
});
const source = (posts: Post[]): Draft => ({ title: 'Unsaved edit', text: 'Different words', posts } as Draft);

describe('follow-up from confirmed posts', () => {
  it('uses sent words and only connected confirmed destinations, excluding failed and scheduled deliveries', () => {
    const blue = account('blue', 'bluesky');
    const linked = account('linked', 'linkedin', 'disconnected');
    const pending = account('pending', 'discord');
    const failed = account('failed', 'mastodon');
    const made = followUpSource(source([
      delivery('a', blue, 'Short release', '2026-12-09T12:00:00Z'),
      delivery('b', linked, 'Long release', '2026-12-09T12:01:00Z'),
      { ...delivery('c', pending, 'waiting', '2026-12-10T12:00:00Z'), state: 'scheduled', postedAt: null },
      { ...delivery('d', failed, 'failed', '2026-12-11T12:00:00Z'), state: 'failed', postedAt: null },
    ]), [blue, linked, pending, failed], true, true)!;
    expect(made.title).toBe('Follow-up: Release');
    expect(made.text).toBe('Long release');
    expect(made.versions).toEqual({ bluesky: 'Short release' });
    expect(made.destinations).toEqual([blue]);
    expect(made.unavailableAccounts).toBe(1);
    expect(made).not.toHaveProperty('publishAt');
    expect(made).not.toHaveProperty('posts');
    expect(followUpSource(source([]), [blue], true, true)).toBeNull();
  });

  it('takes the latest version per network and keeps explicit formatting', () => {
    const first = account('one', 'discord');
    const second = account('two', 'discord');
    const blue = account('blue', 'bluesky');
    const made = followUpSource(source([
      delivery('a', first, 'Older words', '2026-12-09T12:00:00Z'),
      { ...delivery('b', second, '**Release**', '2026-12-09T12:01:00Z'), formatted: true },
      delivery('c', blue, 'Latest', '2026-12-09T12:02:00Z'),
    ]), [first, second, blue], false, false)!;
    expect(made.versions).toEqual({ discord: '**Release**' });
    expect(made.formattedVersions).toEqual(['discord']);
    expect(made.differingVersions).toBe(true);
  });

  it('deduplicates sent media, excludes unsupported kinds and clears picks when a file no longer exists', () => {
    const blue = account('blue', 'bluesky');
    const linked = account('linked', 'linkedin');
    const tel = account('tel', 'telegram');
    const made = followUpSource(source([
      delivery('a', blue, 'Release', '2026-12-09T12:00:00Z', [picture('cover')]),
      delivery('b', linked, 'Release', '2026-12-09T12:01:00Z', [picture('cover'), picture('other')]),
      delivery('c', tel, 'Release', '2026-12-09T12:02:00Z', [picture('movie', 'video')]),
    ]), [blue, linked, tel], true, false)!;
    expect(made.media.map(file => file.id)).toEqual(['cover', 'other']);
    expect(followUpMedia(made, ['other'])).toEqual({
      media: [{ id: 'other', description: 'Photo other' }],
      mediaChoices: { bluesky: { mode: 'none' }, linkedin: { mode: 'chosen', mediaIds: ['other'] }, telegram: { mode: 'none' } },
    });
  });
});
