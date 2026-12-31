import type { AttachedMedia, Draft, DraftSummary, PostSummary } from '@builtiz/contracts';
import { describe, expect, it } from 'vitest';
import { recentMediaSources, reusableMedia } from './media-reuse';

const draft = (id: string, title = ''): DraftSummary => ({ id, title, excerpt: '', updatedAt: '' });
const post = (draftId: string, title = ''): PostSummary => ({ draftId, title, excerpt: '' } as PostSummary);
const media = (id: string, kind: AttachedMedia['kind'] = 'image'): AttachedMedia => ({
  id, kind, url: '/api/media/' + id + '/file', description: id, contentType: kind === 'video' ? 'video/mp4' : 'image/png', width: 50, height: 50, bytes: 50,
});

describe('recent media reuse', () => {
  it('excludes the open draft and presents sources once across all their deliveries', () => {
    expect(recentMediaSources('open', [draft('open'), draft('draft', 'Launch')], [post('draft'), post('waiting', 'Reminder')], [post('waiting'), post('posted', 'Update'), post('posted')])).toEqual([
      { id: 'draft', title: 'Launch', place: 'Draft' },
      { id: 'waiting', title: 'Reminder', place: 'Scheduled post' },
      { id: 'posted', title: 'Update', place: 'Posted' },
    ]);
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
