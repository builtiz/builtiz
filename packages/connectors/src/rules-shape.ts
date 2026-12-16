/**
 * The shape of a network's rules. Kept apart from `rules.ts` so each network's own `rules.ts` can name it
 * without importing the list that imports it.
 */

/**
 * A network's own count (X weighs a link as 23 and an emoji as 2), written in the network's folder. A count that
 * weighs links says where its links are (`links`: start and end in UTF-16, in order), so the editor never marks or
 * cuts inside one. The editor finds the mark by halving, which needs the count of a start never to fall as it grows,
 * outside those links. Where that fails (a word that is a link only in part, such as `done.So` in `done.Sometimes`,
 * or a count with links and no `links`), the mark can fall a little early, never past the limit. A test checks every
 * function count in the rules for both (apps/web/lib/network-words.test.ts).
 */
export interface CountFunction {
  (text: string): number;
  links?: (text: string) => Array<{ start: number; end: number }>;
}

/**
 * How a network counts the characters of a text. `seen`: as a person sees them (an emoji is 1). `code-points`: as
 * the database counts them. A function: the network's own way (`CountFunction`).
 */
export type TextCount = 'seen' | 'code-points' | CountFunction;

/** A network's rules for the images of one post. */
export interface ImageRules {
  /** The most images one post takes. A draft with more sends this network its first ones, or the ones the person picks. */
  max: number;
  /** The most bytes of one image. Builtiz makes a stored image smaller to fit when the post is prepared. */
  maxBytes: number;
  /** The most characters of one image's description (the network's "alt text"), counted as a person sees them. Null: the network shows none. */
  descriptionMax: number | null;
  /** The most characters of the words when the post has images, where that differs (Telegram's caption: 1,024). */
  textMaxWithImages?: number;
  /**
   * The most a photo's longer side may be over its shorter one, where the network limits it (Telegram: 20). A GIF is
   * not held to it.
   */
  maxRatio?: number;
  /** An animated GIF: `no` not taken, `alone` only as the post's one image (X), `any` like a photo. */
  gif: 'no' | 'alone' | 'any';
  /**
   * How long the network keeps an upload that no post uses yet, in seconds, as its documentation states it, less a
   * margin. A retry within it uses the saved upload again. Left out: the network states none, so every try uploads again.
   */
  keptSeconds?: number;
  /**
   * The network fetches each image from an address Builtiz gives (Threads), instead of taking the file in the call:
   * the engine reads no file for it (one over `maxBytes` is fitted once to check it can be), and each image's `url`
   * is set. The address answers only while the post is being sent.
   */
  byAddress?: true;
  /**
   * The network fetches the files after it has taken the post (TikTok downloads them while the post is Checking), so
   * the address keeps answering for a while after the try was armed (`MEDIA_PULL_WINDOW_MS`), on the media host only.
   */
  fetchedAfterTake?: true;
  /**
   * The only photos the network takes, where it limits more than bytes (TikTok: JPEG or WebP, at most 1080 on the longer
   * side). A stored photo that is another type or larger is fitted: made a JPEG within `maxSide` and `maxBytes`.
   */
  fit?: {
    maxSide: number;
    types: readonly string[];
    /**
     * The shapes the network takes, as width over height (Instagram: 4:5 to 1.91:1). A photo of another shape is
     * fitted with white bars to the nearest one it takes, never cut.
     */
    ratio?: { min: number; max: number };
  };
}

export interface NetworkRules {
  /** The name people see. */
  name: string;
  text: {
    /** The most characters, counted the network's way. An account may have its own (`social_accounts.text_max`). */
    max: number;
    /** The most bytes, where the network also limits those. */
    maxBytes?: number;
    count: TextCount;
    /**
     * Said where the count shows while `when` holds for the words (an emoji, on Threads), so a count that drops
     * faster than the typing has its reason beside it. Plain words, `docs/ui-copy.md`.
     */
    countNote?: { words: string; when: (text: string) => boolean };
  };
  /**
   * What the network takes of images. Left out: Builtiz does not send images there yet, and a post with images is
   * not scheduled to it. Each network adds its own, read from its documentation, when its images are built.
   */
  images?: ImageRules;
  /**
   * What the network takes of videos. Left out: Builtiz does not post videos there yet, and a post with a video is
   * not scheduled to it (`video_not_taken`). Each network adds its own in its video slice (slice 4 of
   * docs/research/2026-12-14-media-and-networks/plan.md).
   */
  video?: { maxBytes: number; maxDurationMs: number; minDurationMs: number };
  /** A post here is a video (YouTube): a draft with none leaves the network out (`video_needed`), and it takes one. */
  needsVideo?: boolean;
  /** Characters the network refuses in a post's words (YouTube: `<` and `>`). */
  forbidden?: { characters: string[] };
  /**
   * The network posts no words alone: a post needs a video or images (TikTok). Without one the network is left out
   * of the post before Schedule (`media_needed`).
   */
  needsMedia?: true;
  /**
   * The network takes a post's images or one video, never both in one post (TikTok: a photo post or a video post).
   */
  imagesOrVideo?: true;
  /**
   * Counts the network caps in the words besides characters and links (Instagram: 30 #tags and 20 @names), each with
   * its own count. A post over one is left out before Schedule, as for too many links.
   */
  tags?: ReadonlyArray<{ kind: 'tags' | 'names'; max: number; count: (text: string) => number }>;
  /** The most different links a post may hold, where the network limits them (Threads: 5), and how it counts them. */
  links?: { max: number; count: (text: string) => number };
  /** Who makes the preview under a link: the network itself, Builtiz, or nobody. */
  linkPreview: 'network' | 'builtiz' | 'none';
  /**
   * How the network takes bold and italic (`marks.ts`), where it shows them. `kept`: it reads `**` and `*` in the
   * words itself (Discord). `entities`: it is sent the words without marks and their places (Telegram). Left out: it
   * shows the stars as typed, so the editor offers no Bold or Italic for it.
   */
  marks?: 'kept' | 'entities';
  /**
   * Whether a lost reply can be settled. `exact`: the post is read back by its key. `words`: the account's newest
   * posts are read and one with the same words, sent after the post's time, is taken as it. `none`: the network
   * cannot be asked, so only the person can say.
   */
  check: 'exact' | 'words' | 'none';
  /**
   * How the person signs in to connect. `app-password`: they type a handle and an app password into Builtiz.
   * `network-page`: Builtiz sends them to the network's own sign-in page, and the network sends them back.
   * `network-page-by-address`: the same, after they type their address on the network (`@name@server`), which says
   * whose sign-in page it is.
   */
  signIn: 'app-password' | 'network-page' | 'network-page-by-address' | 'none';
  /**
   * Who keeps the sign-in alive. `builtiz`: Builtiz renews it quietly, so it never ends only because time passed.
   * `person`: the network gives no way to renew it, so it ends on a known date and the person signs in again.
   */
  renewal: 'builtiz' | 'person';
  /** How many days a sign-in lasts before the person signs in again (LinkedIn's 60; a private Threads profile's 90). */
  signInDays?: number;
  /**
   * How many days Builtiz may keep the account's name, handle and picture without reading them again from the network.
   * Older ones are deleted, and Disconnect deletes them at once (YouTube's Developer Policies, III.D.2 and III.E.4:
   * "no longer than 30 calendar days", deletion "within 7 calendar days of the revocation"). Unset: kept until the
   * account is deleted.
   */
  profileDays?: number;
  /**
   * Where the signed-in person sees their own recent posts, for a post Builtiz cannot settle itself (LinkedIn always,
   * X past what it reads). `{handle}` is the account's @name.
   */
  ownPosts?: string;
  /**
   * The network keeps one live sign-in per person for an app (X): a new one ends the earlier. A reconnect refused as
   * someone else then saves the new sign-in onto that someone else, if connected here.
   */
  oneSignInPerPerson?: boolean;
  /**
   * The network refuses before it writes anything (X: a limit or a refused sign-in stores no post), so a retry after
   * such a refusal is not read for: only a try with no answer, or a lost one, may have posted. Without it, any armed
   * try is read for (Threads can store a post and still answer with a limit).
   */
  refusesBeforeWriting?: boolean;
  /**
   * A post that replaces one whose send may still land goes out under that earlier post's key, where the network
   * still holds what was made under it ready and unsent (Instagram's container, which its publish names): the new
   * send and a late one of the earlier post are then one publish of one container, never two posts.
   */
  sendsUnderEarlierKey?: boolean;
  /**
   * The network can show a post some time after it stored it (a Mastodon server that is behind): a read a minute
   * after a lost answer may say "not there" of a post that is. Before a post failed as not found is replaced by a new
   * one, with a new key, the network is read once more (Register 13 Dec 2026, 27). `'with_images'`: only a post that
   * went with images (X, whose listing of a post with images is not read yet; coordinator's call, 14 Dec 2026).
   */
  readAgainBeforeNewPost?: true | 'with_images';
  /** How long the network's sign-in asks Builtiz to wait when it limits a connect, in minutes (default 10). */
  signInWaitMinutes?: number;
  /**
   * The network takes one account per post: choosing a second account on it replaces the first (X bars the same
   * words on several accounts).
   */
  onePerPost?: boolean;
  /**
   * The connector says, before Schedule, whether an account can take one more post (an allowance or a daily cap);
   * the rail asks for every chosen account of such a network.
   */
  checksBeforeSchedule?: boolean;
  /**
   * Seconds the network may take between Builtiz handing it a post and the post being ready to publish (Threads
   * builds a container first). The engine allows this much more before the create, inside the job's time.
   */
  publishWaitSeconds?: number;
  /**
   * The network names neither the account nor where it posts (a Discord webhook names only ids): the person names it
   * once in Builtiz, and a reconnect keeps that name.
   */
  namedByPerson?: boolean;
  /**
   * The network makes a new sign-in at every connect and keeps the earlier ones working (Discord makes a new webhook):
   * Builtiz ends the one a reconnect replaces, and one a refused reconnect made, so none is left behind.
   */
  newSignInEachConnect?: boolean;
  /**
   * What one connected account is, where it is a place rather than a person's profile (Discord: a `channel`). The
   * screens name it so: "Discord · Channel", "Check the channel there", "pick the same channel".
   */
  place?: string;
  /** How the network shows a post in a feed, for the Preview. `fold`: characters before "…see more". */
  preview?: { fold?: number };
  /** The network's own page where a person removes Builtiz's access, shown on Disconnect. */
  removeAccessAt?: string;
  /**
   * Said before the person leaves for the network's sign-in page, when the network words its permission more
   * broadly than what Builtiz does with it (LinkedIn). Plain words, from `docs/ui-copy.md`.
   */
  beforeLeaving?: string;
  /** The mark's colour, from the network's brand page. Null: the mark is drawn in ink, so it shows in a dark look too. */
  color: string | null;
  /** When the rules were read from the network's own documentation. */
  readOn: string;
}
