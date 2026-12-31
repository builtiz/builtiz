import type { AttachedMedia, Draft, DraftSummary, PostSummary } from '@builtiz/contracts';

export interface MediaSource {
  id: string;
  title: string;
  place: 'Draft' | 'Scheduled post' | 'Posted';
}

/** A recent source may have several deliveries. Show its draft once. */
export function recentMediaSources(currentId: string | null, drafts: readonly DraftSummary[], scheduled: readonly PostSummary[], posted: readonly PostSummary[]): MediaSource[] {
  const seen = new Set<string>(currentId ? [currentId] : []);
  const sources: MediaSource[] = [];
  const add = (id: string, title: string, place: MediaSource['place']) => {
    if (seen.has(id)) return;
    seen.add(id);
    sources.push({ id, title: title || 'Untitled draft', place });
  };
  for (const draft of drafts) add(draft.id, draft.title || draft.excerpt, 'Draft');
  for (const post of scheduled) add(post.draftId, post.title || post.excerpt, 'Scheduled post');
  for (const post of posted) add(post.draftId, post.title || post.excerpt, 'Posted');
  return sources;
}

/** Include the saved draft's files and the files retained by its actual posts. */
export function reusableMedia(source: Pick<Draft, 'posts' | 'media'>, videos: boolean): AttachedMedia[] {
  const files = [...(source.media ?? []), ...source.posts.flatMap(post => post.media ?? [])];
  const seen = new Set<string>();
  return files.filter(file => {
    if ((!videos && file.kind === 'video') || seen.has(file.id)) return false;
    seen.add(file.id);
    return true;
  });
}
