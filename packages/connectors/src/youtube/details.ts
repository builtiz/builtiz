/**
 * YouTube's own choices for a post, beside its words and its video (the editor design, 14 Dec 2026): kept per draft
 * in `draft_network_details` and copied to `posts.network_details` at approval. The API and the composer both read
 * this file, so what the screen asks for is what Schedule checks. Runs in a browser too.
 *
 * - `videoTitle`: up to 100 characters, never empty, no `<` or `>` (videos resource, `snippet.title`).
 * - `visibility`: who can see the video, YouTube's `status.privacyStatus`: `public`, `unlisted` or `private`.
 * - `madeForKids`: YouTube asks every channel owner this of every video (its COPPA duty, YouTube Help); there is no
 *   default, so a post without it is not scheduled. Only the person chooses it: an AI assistant never does.
 * - `madeWithAi`: YouTube's "altered or synthetic content" label, `status.containsSyntheticMedia`; false by default.
 */
export const YOUTUBE_VISIBILITIES = ['public', 'unlisted', 'private'] as const;
export type YoutubeVisibility = (typeof YOUTUBE_VISIBILITIES)[number];

export interface YoutubeDetails {
  videoTitle: string;
  visibility: YoutubeVisibility;
  madeForKids: boolean;
  madeWithAi: boolean;
}

/** What a draft may hold while the person is still choosing: any field may be missing. */
export type YoutubeDetailsDraft = Partial<YoutubeDetails>;

const TITLE_MAX = 100;

/** Why YouTube's choices cannot go as they are. Each has one sentence a person sees. */
export type YoutubeDetailsProblem = 'title_missing' | 'title_too_long' | 'title_characters' | 'visibility_missing' | 'made_for_kids_missing';

/** The characters of a title as YouTube counts them: as a person sees them is never fewer. */
function titleLength(title: string): number {
  return Array.from(title).length;
}

/** The first thing that stops these choices from going to YouTube, or null when they can go. */
export function youtubeDetailsProblem(details: YoutubeDetailsDraft | null | undefined): YoutubeDetailsProblem | null {
  const title = details?.videoTitle?.trim() ?? '';
  if (title === '') return 'title_missing';
  if (titleLength(title) > TITLE_MAX) return 'title_too_long';
  if (/[<>]/.test(title)) return 'title_characters';
  if (!details?.visibility || !(YOUTUBE_VISIBILITIES as readonly string[]).includes(details.visibility)) return 'visibility_missing';
  if (typeof details.madeForKids !== 'boolean') return 'made_for_kids_missing';
  return null;
}

/** The sentence for a problem, and what to do (`docs/ui-copy.md`). */
export function youtubeDetailsSentence(problem: YoutubeDetailsProblem): { reason: string; more: string } {
  switch (problem) {
    case 'title_missing':
      return { reason: 'YouTube needs a title for the video.', more: "Write one in YouTube's tab." };
    case 'title_too_long':
      return { reason: `YouTube takes a title of up to ${TITLE_MAX} characters.`, more: 'Shorten the title.' };
    case 'title_characters':
      return { reason: "YouTube doesn't take < or > in a title.", more: 'Remove them from the title.' };
    case 'visibility_missing':
      return { reason: 'Choose who can see the video on YouTube.', more: "Choose Public, Unlisted or Private in YouTube's tab." };
    case 'made_for_kids_missing':
      return { reason: 'YouTube asks whether the video is made for kids.', more: "Answer it in YouTube's tab." };
  }
}

/**
 * Reads what a client sent as YouTube's choices, keeping only known fields of the right type: anything else is left
 * out, never stored. Null when the value is not an object.
 */
export function readYoutubeDetails(value: unknown): YoutubeDetailsDraft | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  const out: YoutubeDetailsDraft = {};
  if (typeof input.videoTitle === 'string') out.videoTitle = input.videoTitle.slice(0, 1_000);
  if (typeof input.visibility === 'string' && (YOUTUBE_VISIBILITIES as readonly string[]).includes(input.visibility)) out.visibility = input.visibility as YoutubeVisibility;
  if (typeof input.madeForKids === 'boolean') out.madeForKids = input.madeForKids;
  if (typeof input.madeWithAi === 'boolean') out.madeWithAi = input.madeWithAi;
  return out;
}

/** Choices that can go (`youtubeDetailsProblem` is null), as YouTube is sent them; null when they cannot. */
export function youtubeDetailsToSend(value: unknown): YoutubeDetails | null {
  const details = readYoutubeDetails(value);
  if (!details || youtubeDetailsProblem(details) !== null) return null;
  return { videoTitle: details.videoTitle!.trim(), visibility: details.visibility!, madeForKids: details.madeForKids!, madeWithAi: details.madeWithAi ?? false };
}
