import { DRAFT_MEDIA_MAX, type Draft, type DraftVersions, type MediaChoices, type Post, type SocialAccount, type SocialNetwork } from '@builtiz/contracts';
import { TITLE_MAX } from './drafts-api';

/** Only confirmed deliveries are a source for follow-up content. The original draft can have since been edited. */
export function followUpSource(draft: Draft, accounts: readonly SocialAccount[], allowImages: boolean, allowVideos: boolean) {
  const confirmed = draft.posts.filter(post => post.state === 'posted' && post.postedAt)
    .sort((first, second) => Date.parse(second.postedAt!) - Date.parse(first.postedAt!));
  const latest = confirmed[0];
  if (!latest) return null;

  const byNetwork = new Map<SocialNetwork, Post>();
  for (const post of confirmed) {
    if (post.network !== 'test' && !byNetwork.has(post.network)) byNetwork.set(post.network, post);
  }
  const accountIds = new Set(confirmed.flatMap(post => post.socialAccount ? [post.socialAccount.id] : []));
  const destinations = accounts.filter(account => account.state === 'connected' && accountIds.has(account.id));
  const versions: DraftVersions = {};
  const formattedVersions: SocialNetwork[] = [];
  for (const [network, post] of byNetwork) {
    if (post.text !== latest.text || !!post.formatted !== !!latest.formatted) {
      versions[network] = post.text;
      if (post.formatted) formattedVersions.push(network);
    }
  }

  const media = [...new Map([...byNetwork.values(), ...(latest.network === 'test' ? [latest] : [])]
    .flatMap(post => post.media ?? [])
    .filter(file => file.kind === 'video' ? allowVideos : allowImages)
    .map(file => [file.id, file])).values()].slice(0, DRAFT_MEDIA_MAX);
  const mediaChoices: MediaChoices = {};
  for (const [network, post] of byNetwork) {
    const ids = media.filter(file => post.media?.some(saved => saved.id === file.id)).map(file => file.id);
    mediaChoices[network] = ids.length ? { mode: 'chosen', mediaIds: ids } : { mode: 'none' };
  }
  const title = Array.from(latest.title ? `Follow-up: ${latest.title}` : 'Follow-up').slice(0, TITLE_MAX).join('');
  return {
    title, text: latest.text, formatted: !!latest.formatted,
    versions, formattedVersions, destinations, media, mediaChoices,
    unavailableAccounts: accountIds.size - destinations.length,
    differingVersions: confirmed.some(post => post.network !== 'test' && byNetwork.get(post.network)?.text !== post.text),
  };
}

/** Media that was removed after review must not appear in a choice. */
export function followUpMedia(source: NonNullable<ReturnType<typeof followUpSource>>, ready: readonly string[]) {
  const media = source.media.filter(file => ready.includes(file.id)).map(({id, description}) => ({id, description}));
  const mediaChoices: MediaChoices = {};
  for (const [network, choice] of Object.entries(source.mediaChoices) as [SocialNetwork, NonNullable<MediaChoices[SocialNetwork]>][]) {
    const ids = choice.mode === 'chosen' ? choice.mediaIds.filter(id => ready.includes(id)) : [];
    mediaChoices[network] = ids.length ? { mode: 'chosen', mediaIds: ids } : { mode: 'none' };
  }
  return { media, mediaChoices };
}
