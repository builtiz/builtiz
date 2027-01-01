import type { AttachedMedia, Draft, DraftSummary, PostSummary } from '@builtiz/contracts';
import { describe, expect, it } from 'vitest';
import { mediaSourceLabel, recentMediaSources, reusableMedia } from './media-reuse';

const draft = (id: string, title = ''): DraftSummary => ({ id, title, excerpt: '', updatedAt: '2026-12-30T17:00:00Z' });
const post = (draftId: string, title = ''): PostSummary => ({ draftId, title, excerpt: '', state: 'scheduled', publishAt: '2026-12-31T16:00:00Z', postedAt: '2026-12-28T16:00:00Z' } as PostSummary);
const media = (id: string, kind: AttachedMedia['kind'] = 'image'): AttachedMedia => ({
  id, kind, url: '/api/media/' + id + '/file', description: id, contentType: kind === 'video' ? 'video/mp4' : 'image/png', width: 50, height: 50, bytes: 50,
});

describe('recent media reuse', () => {
  it('excludes the open draft and presents sources once across all their deliveries', () => {
    expect(recentMediaSources('open', [draft('open'), draft('draft', 'Launch')], [post('draft'), post('waiting', 'Reminder')], [post('waiting'), post('posted', 'Update'), post('posted')])).toEqual([
      { id: 'draft', title: 'Launch', place: 'Draft', at: '2026-12-30T17:00:00Z' },
      { id: 'waiting', title: 'Reminder', place: 'Scheduled post', at: '2026-12-31T16:00:00Z' },
      { id: 'posted', title: 'Update', place: 'Posted', at: '2026-12-28T16:00:00Z' },
    ]);
  });

  it('identifies drafts with the same title by their edit time and posts by their posting time', () => {
    const zone = 'America/Los_Angeles';
    expect(mediaSourceLabel({ id: 'a', title: 'Update', place: 'Draft', at: '2026-12-30T17:00:00Z' }, zone)).toBe('Draft · Edited Dec 30, 2026, 9:00:00 AM PST · Update');
    expect(mediaSourceLabel({ id: 'b', title: 'Update', place: 'Scheduled post', at: '2026-12-31T16:00:00Z' }, zone)).toBe('Scheduled post · Dec 31, 2026, 8:00:00 AM PST · Update');
    expect(mediaSourceLabel({ id: 'a', title: 'Update', place: 'Draft', at: '2026-11-01T08:30:00Z' }, zone)).toContain('1:30:00 AM PDT');
    expect(mediaSourceLabel({ id: 'b', title: 'Update', place: 'Draft', at: '2026-11-01T09:30:00Z' }, zone)).toContain('1:30:00 AM PST');
    const failed = recentMediaSources(null, [], [{ ...post('failed', 'Update'), state: 'failed' }], []);
    expect(mediaSourceLabel(failed[0]!, zone)).toBe('Failed · Planned Dec 31, 2026, 8:00:00 AM PST · Update');
    expect(mediaSourceLabel({ id: 'c', title: 'Update', place: 'Posted', at: null }, zone)).toBe('Posted · Update');
  });

  it('includes retained post-only files, keeps current descriptions first, and deduplicates by id', () => {
    const cover = media('cover');
    const previous = media('previous');
    const movie = media('movie', 'video');
    const source: Pick<Draft, 'media' | 'posts'> = {
      media: [cover],
      posts: [{ media: [{ ...cover, description: 'old' }, previous, movie] }, { media: [previous] }] as Draft['posts'],
    };
    expect(reusableMedia(source, false)).toEqual([cover, previous]);
    expect(reusableMedia(source, true)).toEqual([cover, previous, movie]);
    expect(reusableMedia({ posts: [] }, true)).toEqual([]);
  });
});
