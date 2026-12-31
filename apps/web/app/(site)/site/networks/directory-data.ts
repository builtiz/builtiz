import { RULES } from '@builtiz/connectors/rules';
import { FEATURES, reviewLabel } from '@/lib/site-claims';
import { stepCount, type ShownNetworkPage } from '@/lib/site-networks';
import { ACCOUNT_KINDS, type DirectoryCard, type PostFormat } from './directory-filters';

/** Match the connector's formats, with delivery restrictions from the public network guides. */
export function directoryCard(page: ShownNetworkPage): DirectoryCard {
  const rules = RULES[page.slug];
  const formats: PostFormat[] = [];
  if (!rules.needsVideo && !rules.needsMedia) formats.push('text');
  if (rules.images && page.slug !== 'linkedin' && (page.slug !== 'x' || FEATURES.xImagePostsConfirmed)) formats.push('photo');
  if (rules.video) formats.push('video');
  return {
    slug: page.slug,
    href: page.href,
    name: page.name,
    destination: page.destination,
    steps: stepCount(page.steps.length),
    account: ACCOUNT_KINDS[page.slug],
    plan: page.slug === 'x' ? 'paid' : 'free',
    review: page.inReview ? reviewLabel(page.slug) : undefined,
    formats,
    formatLabel: page.inReview ? page.example.format : formats.map((format) => ({ text: 'Text', photo: 'Photos', video: 'Video' })[format]).join(' · '),
  };
}
