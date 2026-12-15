import { RULES, tiktokDetailsProblem, tiktokDetailsSentence, tiktokDetailsToSend, youtubeDetailsProblem, youtubeDetailsSentence, youtubeDetailsToSend, type PostNetwork } from '@builtiz/connectors/rules';
import { draftNetworkDetails, type Database, type TxDatabase } from '@builtiz/db';
import { eq } from 'drizzle-orm';
import type { Refusal } from './schedule-checks.js';

/**
 * What a network asks of a post besides its words (YouTube: the video's title, who can watch, made for kids, made
 * with AI; TikTok: who can see it, its interactions and disclosure), read once for a draft and checked by the rules the composer shows. Copied onto the post at approval, as
 * its words are (`posts.network_details`): later changes to the draft reach the post only with Update post.
 */
/** `socialAccountId`: the account a post goes to; TikTok's choices must have been read for it in its tab. */
export async function detailsOfDraft(db: Database | TxDatabase, draftId: string): Promise<(network: PostNetwork, socialAccountId?: string) => { details: Record<string, unknown> | null } | { refusal: Required<Refusal> }> {
  const rows = await db.select({ network: draftNetworkDetails.network, details: draftNetworkDetails.details }).from(draftNetworkDetails).where(eq(draftNetworkDetails.draftId, draftId));
  const of = new Map(rows.map((row) => [row.network as string, row.details]));
  return (network, socialAccountId) => {
    if (network === 'tiktok') {
      const chosen = of.get('tiktok');
      const problem = tiktokDetailsProblem(chosen, socialAccountId ? [socialAccountId] : []);
      if (problem) {
        const { reason, more } = tiktokDetailsSentence(problem);
        return { refusal: { reason, more } };
      }
      return { details: tiktokDetailsToSend(chosen) as unknown as Record<string, unknown> };
    }
    if (network !== 'youtube') return { details: null };
    const chosen = of.get('youtube');
    const problem = youtubeDetailsProblem(chosen);
    if (problem) {
      const { reason, more } = youtubeDetailsSentence(problem);
      return { refusal: { reason, more } };
    }
    return { details: youtubeDetailsToSend(chosen) as unknown as Record<string, unknown> };
  };
}

/** Words a network does not take at all (YouTube: `<` and `>` in a description), as a sentence; undefined when none. */
export function refuseCharacters(network: PostNetwork, text: string): string | undefined {
  const forbidden = RULES[network].forbidden?.characters ?? [];
  const found = forbidden.filter((character) => text.includes(character));
  if (found.length === 0) return undefined;
  return `${RULES[network].name} doesn't take ${found.join(' or ')} in a description. Remove ${found.length === 1 ? 'it' : 'them'} to post there.`;
}
