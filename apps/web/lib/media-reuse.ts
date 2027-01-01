import type { AttachedMedia, Draft, DraftSummary, PostSummary } from '@builtiz/contracts';
import { activityDate } from './activity-date';

export interface MediaSource {
  id: string;
  title: string;
  place: 'Draft' | 'Scheduled post' | 'Posted' | 'Posting now' | 'Checking' | 'Failed' | 'On hold';
  at: string | null;
}

/** A recent source may have several deliveries. Show its draft once. */
export function recentMediaSources(currentId: string | null, drafts: readonly DraftSummary[], scheduled: readonly PostSummary[], posted: readonly PostSummary[]): MediaSource[] {
  const seen = new Set<string>(currentId ? [currentId] : []);
  const sources: MediaSource[] = [];
  const add = (id: string, title: string, place: MediaSource['place'], at: string | null) => {
    if (seen.has(id)) return;
    seen.add(id);
    sources.push({ id, title: title || 'Untitled draft', place, at });
  };
  for (const draft of drafts) add(draft.id, draft.title || draft.excerpt, 'Draft', draft.updatedAt);
  const places = {
    scheduled: 'Scheduled post',
    posting: 'Posting now',
    posted: 'Posted',
    checking: 'Checking',
    failed: 'Failed',
    on_hold: 'On hold',
  } as const;
  for (const post of scheduled) add(post.draftId, post.title || post.excerpt, places[post.state], post.publishAt);
  for (const post of posted) add(post.draftId, post.title || post.excerpt, 'Posted', post.postedAt);
  return sources;
}

export function mediaSourceLabel(source: MediaSource, zone: string): string {
  const date = source.at === null ? null : activityDate(source.at, zone);
  const kind = source.place === 'Draft' ? 'Edited ' : source.place === 'Posted' || source.place === 'Scheduled post' ? '' : 'Planned ';
  const time = date ? ` · ${kind}${date}` : '';
  return `${source.place}${time} · ${source.title.slice(0, 120)}`;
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
