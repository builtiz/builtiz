/**
 * Saves one draft as the person types, and never loses their text.
 *
 * This is plain code with no React and no browser calls of its own: the API,
 * the place where unsaved text is kept, and the ids all come in through
 * `SaverDeps`. That is what lets `draft-saver.test.ts` prove each rule below.
 *
 * The rules:
 * - One save runs at a time. Text typed during a save is sent right after it.
 * - Until the API has the text, it is also kept in the browser (`kept`).
 * - A new draft gets an id chosen here, so the first save can be sent again
 *   without making a second draft.
 * - A save refused because the draft was changed elsewhere, or a draft that is gone, stops saving until the
 *   person chooses what to do. A newer text is never replaced silently.
 * - A save that fails is tried again by itself a few times.
 * - A network's own words (a version, in `versions`) are the person's words too: typed, kept, saved and judged
 *   with the shared words, at the same revision. A version taken away is sent once as null.
 * - The draft's images, their order, their descriptions and each network's choice among them are part of what
 *   posts, so they are typed, kept, saved and judged with the words, at the same revision. Only an image Builtiz has
 *   checked is on a draft: one still uploading lives in the composer's upload list (lib/image-uploads.ts).
 * - The draft's posts are kept by id (`upsertPost`): an answer about one post never replaces another, and an
 *   answer about an older post never replaces the newer post that took its place.
 */

import type { AttachedMedia, Draft, DraftVersions, MediaChoice, MediaChoices, NetworkDetails, Post, SocialNetwork } from '@builtiz/contracts';

/** Unsaved text kept in the browser. `revision` is the save it was typed on top of. */
export interface KeptText {
  id: string | null;
  title: string;
  text: string;
  /** The networks' own words. Missing in text kept before versions existed: it then says nothing about them. */
  versions?: DraftVersions;
  /** The images and each network's choice. Missing in text kept before images existed: it then says nothing about them. */
  media?: AttachedMedia[];
  mediaChoices?: MediaChoices;
  /** A network's own details (YouTube's title and the rest). Missing in text kept before they existed: it then says nothing about them. */
  networkDetails?: NetworkDetails;
  /** Which words use Bold or Italic (`formattedWords`). Missing in text kept before marks existed: it then says nothing about them. */
  formattedWords?: FormattedWords;
  revision: number | null;
}

/**
 * Which of a draft's words the person used Bold or Italic in: `shared` for the shared words, or a network for its own
 * words (`Draft.formatted`, `Draft.formattedVersions`). Their `**` and `*` are marks: Telegram is sent them as bold and
 * italic, the Preview hides them. A flag is set by the first press and never taken away; a network's goes with its words.
 */
export type FormattedWords = ReadonlyArray<'shared' | SocialNetwork>;

/** A draft's formatted words, as the API answers them. */
export function formattedOf(draft: Pick<Draft, 'formatted' | 'formattedVersions' | 'versions'>): FormattedWords {
  return [...(draft.formatted ? (['shared'] as const) : []), ...(draft.formattedVersions ?? []).filter((network) => typeof draft.versions[network] === 'string')];
}

/** Only the flags that still have words: a network whose own words were removed has none. */
function liveFormatted(formatted: FormattedWords, versions: DraftVersions): Array<'shared' | SocialNetwork> {
  return [...new Set(formatted)].filter((key) => key === 'shared' || typeof versions[key] === 'string').sort();
}

export function sameFormatted(a: { formattedWords: FormattedWords; versions: DraftVersions }, b: { formattedWords: FormattedWords; versions: DraftVersions }): boolean {
  return liveFormatted(a.formattedWords, a.versions).join() === liveFormatted(b.formattedWords, b.versions).join();
}

/** What a save sends so the API's flags cover the typed ones (the API only ever adds them), or null when they do. */
export function formattedChange(
  saved: { formattedWords: FormattedWords; versions: DraftVersions },
  typed: { formattedWords: FormattedWords; versions: DraftVersions },
): { formatted?: true; formattedVersions?: SocialNetwork[] } | null {
  const had = liveFormatted(saved.formattedWords, saved.versions);
  const want = liveFormatted(typed.formattedWords, typed.versions);
  const change: { formatted?: true; formattedVersions?: SocialNetwork[] } = {};
  if (want.includes('shared') && !had.includes('shared')) change.formatted = true;
  const networks = want.filter((key): key is SocialNetwork => key !== 'shared' && !had.includes(key));
  if (networks.length > 0) change.formattedVersions = networks;
  return Object.keys(change).length > 0 ? change : null;
}

/** What a save sends about versions: a network's new words, or null to post the shared words there again. */
export type VersionChange = Partial<Record<SocialNetwork, string | null>>;

/** True when two sets of versions hold the same words for the same networks. */
export function sameVersions(a: DraftVersions, b: DraftVersions): boolean {
  const keys = (v: DraftVersions) => (Object.keys(v) as SocialNetwork[]).filter((network) => typeof v[network] === 'string');
  const left = keys(a);
  return left.length === keys(b).length && left.every((network) => a[network] === b[network]);
}

/** The versions to send so the API goes from `saved` to `typed`, or null when they are the same. */
export function versionChange(saved: DraftVersions, typed: DraftVersions): VersionChange | null {
  const change: VersionChange = {};
  for (const network of Object.keys(typed) as SocialNetwork[]) {
    const words = typed[network];
    if (typeof words === 'string' && words !== saved[network]) change[network] = words;
  }
  for (const network of Object.keys(saved) as SocialNetwork[]) {
    if (typeof saved[network] === 'string' && typeof typed[network] !== 'string') change[network] = null;
  }
  return Object.keys(change).length > 0 ? change : null;
}

/** What a save sends about images: the whole list in order, each with its description. */
export type MediaSave = Array<{ id: string; description: string }>;
/** What a save sends about choices: a network's new choice, or null for the first images it can take again. */
export type MediaChoiceChange = Partial<Record<SocialNetwork, MediaChoice | null>>;

/** True when two lists hold the same images in the same order with the same descriptions. */
export function sameMedia(a: readonly Pick<AttachedMedia, 'id' | 'description'>[], b: readonly Pick<AttachedMedia, 'id' | 'description'>[]): boolean {
  return a.length === b.length && a.every((image, at) => image.id === b[at]!.id && image.description === b[at]!.description);
}

const sameChoice = (a: MediaChoice | undefined, b: MediaChoice | undefined): boolean => {
  const mode = (choice: MediaChoice | undefined) => choice?.mode ?? 'first';
  if (mode(a) !== mode(b)) return false;
  if (a?.mode !== 'chosen' || b?.mode !== 'chosen') return true;
  return a.mediaIds.length === b.mediaIds.length && a.mediaIds.every((id) => b.mediaIds.includes(id));
};

/** True when every network takes the images the same way in both. No choice and `first` are the same. */
export function sameChoices(a: MediaChoices, b: MediaChoices): boolean {
  const networks = new Set([...Object.keys(a), ...Object.keys(b)] as SocialNetwork[]);
  return [...networks].every((network) => sameChoice(a[network], b[network]));
}

/** A network's details as the API sends them back: `null` removes a network's, a value replaces it whole. */
export type DetailsChange = { [N in keyof NetworkDetails]?: NetworkDetails[N] | null };

/** Two sets of a network's details are the same: the same fields with the same values, a missing field like an empty one. */
export function sameDetails(a: NetworkDetails, b: NetworkDetails): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)] as Array<keyof NetworkDetails>);
  return [...keys].every((network) => {
    const one: Record<string, unknown> = a[network] ?? {};
    const other: Record<string, unknown> = b[network] ?? {};
    const fields = new Set([...Object.keys(one), ...Object.keys(other)]);
    // A list (TikTok's `seenFor`) is the same when its items are, in order.
    return [...fields].every((field) => (Array.isArray(one[field]) && Array.isArray(other[field]) ? JSON.stringify(one[field]) === JSON.stringify(other[field]) : one[field] === other[field]));
  });
}

/** The details to send so the API goes from `saved` to `typed`, or null when they are the same. */
export function detailsChange(saved: NetworkDetails, typed: NetworkDetails): DetailsChange | null {
  const change: DetailsChange = {};
  for (const network of new Set([...Object.keys(saved), ...Object.keys(typed)] as Array<keyof NetworkDetails>)) {
    if (sameDetails({ [network]: saved[network] }, { [network]: typed[network] })) continue;
    (change as Record<string, unknown>)[network] = typed[network] ?? null;
  }
  return Object.keys(change).length > 0 ? change : null;
}

/** The choices to send so the API goes from `saved` to `typed`, or null when they are the same. */
export function choiceChange(saved: MediaChoices, typed: MediaChoices): MediaChoiceChange | null {
  const change: MediaChoiceChange = {};
  const networks = new Set([...Object.keys(saved), ...Object.keys(typed)] as SocialNetwork[]);
  for (const network of networks) {
    if (sameChoice(saved[network], typed[network])) continue;
    const next = typed[network];
    change[network] = !next || next.mode === 'first' ? null : next;
  }
  return Object.keys(change).length > 0 ? change : null;
}

/**
 * Choices that can still be true of these images: a ticked image that left the draft is unticked, and a network
 * with no tick left takes the first images again (the API does the same).
 */
export function choicesFor(choices: MediaChoices, media: readonly Pick<AttachedMedia, 'id'>[]): MediaChoices {
  const next: MediaChoices = {};
  for (const [network, choice] of Object.entries(choices) as Array<[SocialNetwork, MediaChoice]>) {
    if (choice.mode === 'none') next[network] = choice;
    if (choice.mode !== 'chosen') continue;
    const mediaIds = media.filter((image) => choice.mediaIds.includes(image.id)).map((image) => image.id);
    if (mediaIds.length > 0) next[network] = { mode: 'chosen', mediaIds };
  }
  return next;
}

/** Where a post goes: its social account, or the test network. A newer post there takes the place of an older one. */
const placeOf = (post: Pick<Post, 'socialAccount'>) => post.socialAccount?.id ?? 'test';

/**
 * The order posts were first seen in this tab. A post this tab made, or read with the ones before it, is seen after
 * them; an older post first seen later (another tab's, read late) would count as newer, which is safe here: a post is
 * only ever replaced on its own place, and the API keeps one live post per place.
 */
const postOrder = new Map<string, number>();
let postsSeen = 0;
function orderOf(id: string): number {
  let order = postOrder.get(id);
  if (order === undefined) {
    order = ++postsSeen;
    postOrder.set(id, order);
  }
  return order;
}

/**
 * The posts with one more answer about a post: it replaces the post with its id; else the post on its place (an
 * older one it took over from); else it is added. An answer about a post older than the one now on its place
 * changes nothing (null): a late answer about an earlier post never shows as the post.
 */
export function withPost(posts: readonly Post[], post: Post): Post[] | null {
  if (posts.some((shown) => shown.id === post.id)) return posts.map((shown) => (shown.id === post.id ? post : shown));
  const mine = orderOf(post.id);
  const there = posts.find((shown) => placeOf(shown) === placeOf(post));
  if (there) return orderOf(there.id) > mine ? null : posts.map((shown) => (shown === there ? post : shown));
  return [...posts, post];
}

/** A list of posts from the API, as this tab orders them. */
function seen(posts: readonly Post[]): Post[] {
  for (const post of posts) orderOf(post.id);
  return [...posts];
}

export interface SaverDeps {
  api: {
    read(id: string): Promise<Draft>;
    /** `existed` is true when the API already had a draft with this id. */
    create(draft: { id: string; title: string; text: string }): Promise<{ draft: Draft; existed: boolean }>;
    /** `versions` is sent only when a version changed; `media` and `mediaChoices` only when the images or a choice did. */
    save(id: string, change: { title: string; text: string; versions?: VersionChange; media?: MediaSave; mediaChoices?: MediaChoiceChange; networkDetails?: DetailsChange; formatted?: true; formattedVersions?: SocialNetwork[]; revision: number }): Promise<Draft>;
    delete(id: string): Promise<void>;
  };
  /** Where unsaved text is kept. The key is a draft's id, or null for a draft the API does not have yet. */
  kept: {
    read(key: string | null): KeptText | null;
    write(key: string | null, text: KeptText): void;
    clear(key: string | null): void;
  };
  newId(): string;
  /** True when the API said the draft does not exist. */
  isNotFound(problem: unknown): boolean;
  /** True when the API refused a save because a newer one exists (or, on create, the id is taken). */
  isConflict(problem: unknown): boolean;
  /** Text in a form the API can hold. */
  storable(text: string): string;
  /** The length the API measures a text by. */
  storedLength(text: string): number;
  textMax: number;
  /** Called after the API took a save, so lists on screen can show it. */
  onSaved?(draft: Draft): void;
  /** Called once when a new draft gets its place in the API. `existed` is true when an earlier try had already made it. */
  onCreated?(id: string, existed: boolean): void;
  /** How long typing must stop before a save. */
  saveAfterMs?: number;
  /** Waits before a failed save is tried again by itself. After the last one, the person decides. */
  retryAfterMs?: number[];
}

export type Phase = 'loading' | 'ready' | 'missing' | 'load_failed';
/**
 * unsaved: typed, not sent yet. changed_elsewhere: saved somewhere else first. gone: the
 * draft no longer exists. too_long: over what Builtiz stores.
 */
export type SaveState = 'idle' | 'unsaved' | 'saving' | 'saved' | 'failed' | 'changed_elsewhere' | 'gone' | 'too_long';

/** What the screen shows. A new object each time something changes. */
export interface Snapshot {
  phase: Phase;
  saveState: SaveState;
  id: string | null;
  title: string;
  text: string;
  /** The networks' own words, beside the shared words in `text`. */
  versions: DraftVersions;
  /** The draft's images, in the order they post, each with its description. */
  media: AttachedMedia[];
  /** How a network takes the images when it is not the first ones it can take. */
  mediaChoices: MediaChoices;
  /** A network's own details: YouTube's title, who can watch, made for kids, made with AI. */
  networkDetails: NetworkDetails;
  /** The words the person used Bold or Italic in (`FormattedWords`). */
  formattedWords: FormattedWords;
  /** True once the API has the draft. */
  exists: boolean;
  /** After a failed load: unsaved text for this draft is kept in the browser. */
  keptText: boolean;
  /** When the draft was changed elsewhere: the text the API holds, so the person can compare before choosing. */
  other: { title: string; text: string; versions: DraftVersions } | null;
  /** When the draft was changed elsewhere: the newer text could not be read just now, so the choice did not happen. */
  settleFailed: boolean;
  /** Goes up when the text was replaced from outside the editor, so the editor starts again with it. */
  textReplacements: number;
  /** The save the API holds, which Schedule and Update post name. Null before the first save. */
  revision: number | null;
  /** The posts approved from this draft that are not canceled, one per social account, oldest first. */
  posts: Post[];
  /** The social accounts the API holds for this draft (`Draft.socialAccountIds`); null until the API has the draft. */
  socialAccountIds: string[] | null;
}

export interface DraftSaver {
  snapshot(): Snapshot;
  subscribe(listener: () => void): () => void;
  /** Opens a draft by id, or with null starts a new one (bringing back text of a first save that never finished). */
  open(id: string | null): Promise<void>;
  /** `versions`: all of the networks' own words, as they are now. */
  change(next: { title?: string; text?: string; versions?: DraftVersions; media?: readonly AttachedMedia[]; mediaChoices?: MediaChoices; networkDetails?: NetworkDetails; formattedWords?: FormattedWords }): void;
  /** Sends what is not saved yet, now. */
  flush(): Promise<void>;
  /** When the draft was changed elsewhere: keep this text, or take the other one. */
  settle(keep: 'mine' | 'theirs'): Promise<void>;
  /** The draft is gone, the text is still here: save it as a draft of its own. */
  saveAsNew(): Promise<void>;
  /** Deletes the draft. False when the API refused, and saving carries on. */
  delete(): Promise<boolean>;
  /** True once this saver deleted its draft: nothing more is saved, so nothing more belongs on it. */
  deleted(): boolean;
  /** One of the draft's posts was made or changed (`withPost`). */
  upsertPost(post: Post): void;
  /** Posts moved to drafts. */
  removePosts(ids: readonly string[]): void;
  /** Every live post of the draft, as the API answered them (after Schedule, for one). */
  setPosts(posts: readonly Post[]): void;
}

const DEFAULT_SAVE_AFTER_MS = 800;
const DEFAULT_RETRY_AFTER_MS = [2_000, 5_000, 15_000];

/** Drafts opened before, so opening one again shows its text at once while a fresh copy is read. */
const opened = new Map<string, Draft>();
const OPENED_MAX = 30;

function remember(draft: Draft): void {
  opened.delete(draft.id);
  opened.set(draft.id, draft);
  if (opened.size > OPENED_MAX) opened.delete(opened.keys().next().value as string);
}

/**
 * The draft's chosen social accounts were saved (PUT …/social-accounts, lib/post-targets.ts): a draft opened again
 * from what this tab remembers starts with that set, not the one it had when it was last read.
 */
export function chosenAccountsSaved(draftId: string, ids: readonly string[]): void {
  const cached = opened.get(draftId);
  if (cached) opened.set(draftId, { ...cached, socialAccountIds: [...ids] });
}

/** For tests: forget every opened draft. */
export function forgetOpenedDrafts(): void {
  opened.clear();
  postOrder.clear();
}

/**
 * `startWith` is the id of the draft this saver is for, or null for a new
 * draft. With an id, the very first thing shown is that draft loading (or its
 * text, if it was opened before), never a blank draft that could be typed in.
 */
export function createDraftSaver(deps: SaverDeps, startWith: string | null = null): DraftSaver {
  const saveAfterMs = deps.saveAfterMs ?? DEFAULT_SAVE_AFTER_MS;
  const retryAfterMs = deps.retryAfterMs ?? DEFAULT_RETRY_AFTER_MS;

  // The working state. `saved` is the title and text the API holds.
  let id: string | null = null;
  let created = false;
  let revision: number | null = null;
  let title = '';
  let text = '';
  let versions: DraftVersions = {};
  let media: AttachedMedia[] = [];
  let mediaChoices: MediaChoices = {};
  let networkDetails: NetworkDetails = {};
  let formattedWords: FormattedWords = [];
  let saved: { title: string; text: string; versions: DraftVersions; media: AttachedMedia[]; mediaChoices: MediaChoices; networkDetails: NetworkDetails; formattedWords: FormattedWords } = { title: '', text: '', versions: {}, media: [], mediaChoices: {}, networkDetails: {}, formattedWords: [] };
  let busy = false;
  /** Saving waits for the person: a newer save exists, the draft is gone, or it is being deleted. */
  let blocked = false;
  let deleting = false;
  let wasDeleted = false;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let retries = 0;
  /** Each `open` gets a number. An answer for an older open is ignored. */
  let opening = 0;
  /** Goes up with every change typed and every save taken, so a read that was slow can tell it is out of date. */
  let edits = 0;
  /** What each try at the first save sent. A try whose answer was lost may still have reached the API. */
  let firstSaves: Array<{ title: string; text: string }> = [];
  /** How many times a new id was chosen because the first one was taken. */
  let idTries = 0;
  /** The save that is running, so a delete can wait for it. */
  let running: Promise<void> | null = null;
  /**
   * True when this new draft began from kept text that already had an id: its first save was sent
   * before (in a session that ended) and may have reached the API.
   */
  let resumedFirstSave = false;
  let posts: Post[] = [];
  /** The draft's chosen social accounts as the API last answered them; null for a draft the API does not have yet. */
  let accountIds: string[] | null = null;

  let shown: Snapshot = {
    phase: 'ready',
    saveState: 'idle',
    id: null,
    title: '',
    text: '',
    versions: {},
    media: [],
    mediaChoices: {},
    networkDetails: {},
    formattedWords: [],
    exists: false,
    keptText: false,
    other: null,
    settleFailed: false,
    textReplacements: 0,
    revision: null,
    posts: [],
    socialAccountIds: null,
  };
  const listeners = new Set<() => void>();
  if (startWith !== null) {
    const cached = opened.get(startWith);
    const hasKept = deps.kept.read(startWith) !== null || deps.kept.read(null)?.id === startWith;
    shown =
      cached && !hasKept
        ? { ...shown, id: startWith, exists: true, title: cached.title, text: cached.text, versions: cached.versions, media: cached.media ?? [], mediaChoices: cached.mediaChoices ?? {}, networkDetails: cached.networkDetails ?? {}, formattedWords: formattedOf(cached), saveState: 'saved', revision: cached.revision, posts: seen(cached.posts), socialAccountIds: [...cached.socialAccountIds] }
        : { ...shown, id: startWith, exists: true, phase: 'loading' };
  }

  function show(change: Partial<Snapshot> = {}): void {
    shown = { ...shown, id, title, text, versions, media, mediaChoices, networkDetails, formattedWords, exists: created, revision, posts, socialAccountIds: accountIds, ...change };
    for (const listener of listeners) listener();
  }

  function keep(): void {
    deps.kept.write(created ? id : null, { id, title, text, versions, media, mediaChoices, networkDetails, formattedWords, revision });
  }

  function adopt(draft: Draft): void {
    revision = draft.revision;
    posts = seen(draft.posts);
    accountIds = [...draft.socialAccountIds];
    saved = { title: draft.title, text: draft.text, versions: draft.versions, media: draft.media ?? [], mediaChoices: draft.mediaChoices ?? {}, networkDetails: draft.networkDetails ?? {}, formattedWords: formattedOf(draft) };
    remember(draft);
  }

  /** The draft opened before keeps its posts as they are now, so opening it again shows them. */
  function rememberPosts(): void {
    const cached = id ? opened.get(id) : undefined;
    if (cached) remember({ ...cached, posts });
  }

  /** Puts a title, text and versions on screen from outside the editor. Kept text from before versions says nothing about them: the saved ones stay. */
  function replaceText(
    next: { title: string; text: string; versions?: DraftVersions; media?: AttachedMedia[]; mediaChoices?: MediaChoices; networkDetails?: NetworkDetails; formattedWords?: FormattedWords; formatted?: boolean; formattedVersions?: SocialNetwork[] },
    change: Partial<Snapshot> = {},
  ): void {
    title = next.title;
    text = next.text;
    versions = next.versions ?? saved.versions;
    media = [...(next.media ?? saved.media)];
    mediaChoices = next.mediaChoices ?? saved.mediaChoices;
    networkDetails = next.networkDetails ?? saved.networkDetails;
    // Kept text names its formatted words; a draft from the API says them in its own fields.
    formattedWords = next.formattedWords ?? (next.formatted !== undefined || next.formattedVersions !== undefined ? formattedOf({ ...next, versions }) : saved.formattedWords);
    show({ textReplacements: shown.textReplacements + 1, ...change });
  }

  const isSaved = () =>
    created
      ? title === saved.title && text === saved.text && sameVersions(versions, saved.versions) && sameMedia(media, saved.media) && sameChoices(mediaChoices, saved.mediaChoices) && sameDetails(networkDetails, saved.networkDetails) && sameFormatted({ formattedWords, versions }, saved)
      : title === '' && text === '' && Object.keys(versions).length === 0 && media.length === 0 && Object.keys(networkDetails).length === 0;
  const tooLong = () => deps.storedLength(text) > deps.textMax || Object.values(versions).some((words) => typeof words === 'string' && deps.storedLength(words) > deps.textMax);
  /** Kept text differs from a draft the API holds. Kept text from before versions is judged by its words only. */
  const keptDiffers = (kept: KeptText, draft: Pick<Draft, 'title' | 'text' | 'versions' | 'media' | 'mediaChoices' | 'networkDetails' | 'formatted' | 'formattedVersions'>) =>
    kept.title !== draft.title ||
    kept.text !== draft.text ||
    (kept.versions !== undefined && !sameVersions(kept.versions, draft.versions)) ||
    (kept.media !== undefined && !sameMedia(kept.media, draft.media ?? [])) ||
    (kept.mediaChoices !== undefined && !sameChoices(kept.mediaChoices, draft.mediaChoices ?? {})) ||
    (kept.networkDetails !== undefined && !sameDetails(kept.networkDetails, draft.networkDetails ?? {})) ||
    (kept.formattedWords !== undefined && !sameFormatted({ formattedWords: kept.formattedWords, versions: kept.versions ?? draft.versions }, { formattedWords: formattedOf(draft), versions: draft.versions }));

  /** Starts a save unless one is running. The one way in: it remembers the running save. */
  function save(): Promise<void> {
    if (busy || blocked) return running ?? Promise.resolve();
    running = send().finally(() => {
      running = null;
    });
    return running;
  }

  async function send(): Promise<void> {
    if (busy || blocked) return;
    clearTimeout(saveTimer);
    clearTimeout(retryTimer);
    if (isSaved()) {
      show({ saveState: created ? 'saved' : 'idle' });
      return;
    }
    if (tooLong()) {
      show({ saveState: 'too_long' });
      return;
    }
    busy = true;
    show({ saveState: 'saving' });
    // What was on screen when this save started, and the same text in a form the API can hold.
    const typed = { title, text, versions, media, mediaChoices, networkDetails, formattedWords };
    const sent = { title: deps.storable(typed.title), text: deps.storable(typed.text) };
    const sentVersions: DraftVersions = Object.fromEntries(Object.entries(typed.versions).map(([network, words]) => [network, deps.storable(words as string)]));
    // A title is sent as the API stores it, as the words are: a pasted NUL or half an emoji never refuses the save.
    const sentDetails: NetworkDetails = Object.fromEntries(
      Object.entries(typed.networkDetails).map(([network, one]) => {
        if (!one) return [network, one];
        const titled: Record<string, unknown> = { ...one };
        for (const field of ['videoTitle', 'photoTitle']) if (typeof titled[field] === 'string') titled[field] = deps.storable(titled[field] as string);
        return [network, titled];
      }),
    );
    try {
      let answer: Draft;
      if (!created) {
        id ??= deps.newId();
        keep();
        firstSaves.push(sent);
        const { draft, existed } = await deps.api.create({ id, ...sent });
        created = true;
        revision = draft.revision;
        deps.kept.clear(null);
        keep();
        deps.onCreated?.(id, existed);
        if (existed && (draft.title !== sent.title || draft.text !== sent.text)) {
          saved = { title: draft.title, text: draft.text, versions: draft.versions, media: draft.media ?? [], mediaChoices: draft.mediaChoices ?? {}, networkDetails: draft.networkDetails ?? {}, formattedWords: formattedOf(draft) };
          busy = false;
          const ours =
            firstSaves.some((earlier) => earlier.title === draft.title && earlier.text === draft.text) ||
            // After a reload nothing remembers what the first try sent. A draft still at its first save
            // was changed by nobody since, so it is that try's text.
            (resumedFirstSave && draft.revision === 1);
          if (ours) {
            // An earlier try from this browser did reach the API. Its text is ours: carry on from it.
            firstSaves = [];
            return send();
          }
          // The draft has changed since it was made here. The person chooses which text stays.
          blocked = true;
          show({ saveState: 'changed_elsewhere', other: { title: draft.title, text: draft.text, versions: draft.versions } });
          return;
        }
        firstSaves = [];
        answer = draft;
      } else {
        const change = versionChange(saved.versions, sentVersions);
        const images = sameMedia(saved.media, typed.media) ? null : typed.media.map((image) => ({ id: image.id, description: deps.storable(image.description) }));
        const choices = choiceChange(saved.mediaChoices, typed.mediaChoices);
        const details = detailsChange(saved.networkDetails, sentDetails);
        const flags = formattedChange(saved, { formattedWords: typed.formattedWords, versions: sentVersions });
        answer = await deps.api.save(id as string, { ...sent, ...(change ? { versions: change } : {}), ...(images ? { media: images } : {}), ...(choices ? { mediaChoices: choices } : {}), ...(details ? { networkDetails: details } : {}), ...(flags ?? {}), revision: revision as number });
        revision = answer.revision;
      }
      posts = seen(answer.posts);
      accountIds = [...answer.socialAccountIds];
      // Compared with what was typed, not with the API's answer, so a repaired character never starts a second save.
      // A first save makes the draft with its shared words only: its versions follow in the next save.
      // A first save makes the draft with its words only: its images and choices follow in the next save, like its versions.
      const answered = { media: answer.media ?? [], mediaChoices: answer.mediaChoices ?? {}, networkDetails: answer.networkDetails ?? {} };
      saved = {
        title: typed.title,
        text: typed.text,
        versions: sameVersions(answer.versions, sentVersions) ? typed.versions : answer.versions,
        media: sameMedia(answered.media, typed.media) ? typed.media : answered.media,
        mediaChoices: sameChoices(answered.mediaChoices, typed.mediaChoices) ? typed.mediaChoices : answered.mediaChoices,
        // Compared after the API kept only what it reads, so a field it does not know never starts a second save.
        networkDetails: sameDetails(answered.networkDetails, sentDetails) ? typed.networkDetails : answered.networkDetails,
        // A first save makes the draft without flags: they follow in the next save, like its versions.
        formattedWords: sameFormatted({ formattedWords: formattedOf(answer), versions: answer.versions }, { formattedWords: typed.formattedWords, versions: sentVersions }) ? typed.formattedWords : formattedOf(answer),
      };
      edits += 1;
      remember({ ...answer, title: typed.title, text: typed.text, versions: saved.versions });
      deps.onSaved?.(answer);
    } catch (problem) {
      busy = false;
      if (deps.isConflict(problem) && !created && idTries < 2) {
        // Something else already uses the id chosen here. Choose another and send again, a few times at most.
        idTries += 1;
        id = null;
        firstSaves = [];
        return send();
      }
      if (deps.isConflict(problem) && created) {
        blocked = true;
        let newest: Draft | null = null;
        try {
          newest = await deps.api.read(id as string);
        } catch {
          // The choice below still works without the other text.
        }
        if (newest && newest.title === sent.title && newest.text === sent.text && sameVersions(newest.versions, sentVersions) && sameMedia(newest.media ?? [], typed.media) && sameChoices(newest.mediaChoices ?? {}, typed.mediaChoices) && sameDetails(newest.networkDetails ?? {}, sentDetails) && sameFormatted({ formattedWords: formattedOf(newest), versions: newest.versions }, { formattedWords: typed.formattedWords, versions: sentVersions })) {
          // The API already holds exactly this text: an earlier save of it got there first (from a screen
          // just left, or a save whose answer was lost). Nothing differs, so there is nothing to ask.
          revision = newest.revision;
          posts = seen(newest.posts);
          accountIds = [...newest.socialAccountIds];
          saved = typed;
          edits += 1;
          remember({ ...newest, title: typed.title, text: typed.text, versions: typed.versions });
          blocked = false;
          if (isSaved()) {
            deps.kept.clear(id);
            show({ saveState: 'saved', other: null });
            return;
          }
          keep();
          return send();
        }
        // Shown with the other text when it could be read, so the choice is not made blind.
        show({ saveState: 'changed_elsewhere', other: newest ? { title: newest.title, text: newest.text, versions: newest.versions } : null });
      } else if (deps.isNotFound(problem)) {
        blocked = true;
        if (id) opened.delete(id);
        show({ saveState: 'gone' });
      } else {
        show({ saveState: 'failed' });
        const wait = retryAfterMs[retries];
        if (wait !== undefined) {
          retries += 1;
          retryTimer = setTimeout(() => void save(), wait);
        }
      }
      return;
    }
    busy = false;
    retries = 0;
    if (isSaved()) {
      deps.kept.clear(id);
      show({ saveState: 'saved' });
      return;
    }
    keep();
    return send();
  }

  /** Text kept for a draft: under its own id, or from a first save whose answer never arrived. */
  function keptFor(draftId: string): KeptText | null {
    const own = deps.kept.read(draftId);
    if (own) return own;
    const fresh = deps.kept.read(null);
    if (fresh?.id !== draftId) return null;
    // It was typed on top of the first save, which is revision 1. From now on it is kept under the draft's id.
    const moved = { ...fresh, revision: 1 };
    deps.kept.write(draftId, moved);
    deps.kept.clear(null);
    return moved;
  }

  return {
    snapshot: () => shown,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    async open(draftId) {
      if (draftId === null) {
        if (created || title !== '' || text !== '' || media.length > 0) return;
        const kept = deps.kept.read(null);
        if (kept) {
          id = kept.id;
          resumedFirstSave = kept.id !== null;
          replaceText(kept);
          await save();
        }
        return;
      }
      if (created && id === draftId && (revision !== null || shown.phase === 'loading')) return;
      const mine = ++opening;
      const editsAtStart = edits;
      id = draftId;
      created = true;
      const cached = opened.get(draftId);
      const hasKept = deps.kept.read(draftId) !== null || deps.kept.read(null)?.id === draftId;
      if (cached && !hasKept) {
        // Opened before: its text shows at once, and a fresh copy is read behind it.
        adopt(cached);
        replaceText(cached, { phase: 'ready', saveState: 'saved' });
      } else {
        show({ phase: 'loading' });
      }
      let draft: Draft;
      try {
        draft = await deps.api.read(draftId);
      } catch (problem) {
        if (mine !== opening) return;
        const kept = keptFor(draftId);
        if (deps.isNotFound(problem)) opened.delete(draftId);
        if (deps.isNotFound(problem) && kept) {
          // The draft is gone, but text typed here was never saved. Show it, and offer to save it as a new draft.
          // The kept copy stays as it is, with the save it was typed on top of.
          blocked = true;
          revision = kept.revision;
          replaceText(kept, { phase: 'ready', saveState: 'gone' });
          return;
        }
        if (cached && !deps.isNotFound(problem) && shown.phase === 'ready') return;
        show({ phase: deps.isNotFound(problem) ? 'missing' : 'load_failed', keptText: kept !== null });
        return;
      }
      if (mine !== opening) return;
      // The person typed, or a save went through, while this copy was being read: it is out of date.
      // Their text stays, and the API judges the next save.
      if (edits !== editsAtStart) return;
      const kept = keptFor(draftId);
      adopt(draft);
      if (kept && keptDiffers(kept, draft)) {
        if (kept.revision === null) {
          // Nothing says which save this text was typed on top of, so it cannot be judged. The person chooses.
          blocked = true;
          replaceText(kept, { phase: 'ready', saveState: 'changed_elsewhere', other: { title: draft.title, text: draft.text, versions: draft.versions } });
          return;
        }
        // The kept text was typed on top of an earlier save. The API decides whether it is still the newest.
        revision = kept.revision;
        replaceText(kept, { phase: 'ready' });
        keep();
        await save();
        return;
      }
      deps.kept.clear(draftId);
      if (shown.phase === 'ready' && title === draft.title && text === draft.text && sameVersions(versions, draft.versions) && sameMedia(media, draft.media ?? []) && sameChoices(mediaChoices, draft.mediaChoices ?? {}) && sameDetails(networkDetails, draft.networkDetails ?? {})) {
        show({ saveState: 'saved' });
      } else {
        replaceText(draft, { phase: 'ready', saveState: 'saved' });
      }
    },

    change(next) {
      // A choice follows the images: a tick on an image that left the draft goes with it.
      const nextMedia = next.media ?? media;
      const nextChoices = choicesFor(next.mediaChoices ?? mediaChoices, nextMedia);
      if (
        (next.title ?? title) === title &&
        (next.text ?? text) === text &&
        (next.versions === undefined || sameVersions(next.versions, versions)) &&
        sameMedia(nextMedia, media) &&
        sameChoices(nextChoices, mediaChoices) &&
        (next.networkDetails === undefined || sameDetails(next.networkDetails, networkDetails)) &&
        (next.formattedWords === undefined || sameFormatted({ formattedWords: next.formattedWords, versions: next.versions ?? versions }, { formattedWords, versions }))
      )
        return;
      // A network's formatted words taken away are saved at once: the API only ever adds a flag, so words written there
      // again in the same save would keep it, and their stars would post as Bold or Italic.
      const flagDropped = next.versions !== undefined && liveFormatted(formattedWords, versions).some((key) => key !== 'shared' && typeof next.versions![key] !== 'string');
      if (next.title !== undefined) title = next.title;
      if (next.text !== undefined) text = next.text;
      if (next.versions !== undefined) versions = { ...next.versions };
      media = [...nextMedia];
      mediaChoices = nextChoices;
      if (next.networkDetails !== undefined) networkDetails = next.networkDetails;
      // A network's flag goes with its own words: written again, they start unformatted.
      formattedWords = liveFormatted(next.formattedWords ?? formattedWords, versions);
      edits += 1;
      // A new draft emptied again has nothing worth keeping.
      if (!created && title === '' && text === '' && Object.keys(versions).length === 0 && media.length === 0) deps.kept.clear(null);
      else keep();
      if (blocked) {
        show();
        return;
      }
      retries = 0;
      show({ saveState: tooLong() ? 'too_long' : 'unsaved' });
      clearTimeout(saveTimer);
      clearTimeout(retryTimer);
      if (flagDropped) void save();
      else saveTimer = setTimeout(() => void save(), saveAfterMs);
    },

    flush: () => save(),

    async settle(keepWhich) {
      if (!id) return;
      let newest: Draft;
      try {
        newest = await deps.api.read(id);
      } catch (problem) {
        show(deps.isNotFound(problem) ? { saveState: 'gone', settleFailed: false } : { saveState: 'changed_elsewhere', settleFailed: true });
        return;
      }
      adopt(newest);
      edits += 1;
      blocked = false;
      if (keepWhich === 'theirs') {
        deps.kept.clear(id);
        replaceText(newest, { saveState: 'saved', other: null, settleFailed: false });
        return;
      }
      show({ other: null, settleFailed: false });
      await save();
    },

    async saveAsNew() {
      deps.kept.clear(id);
      if (id) opened.delete(id);
      id = null;
      created = false;
      revision = null;
      saved = { title: '', text: '', versions: {}, media: [], mediaChoices: {}, networkDetails: {}, formattedWords: [] };
      firstSaves = [];
      idTries = 0;
      blocked = false;
      show();
      await save();
    },

    async delete() {
      if (!id || deleting) return false;
      const wasBlocked = blocked;
      deleting = true;
      // What was typed is sent first, so Undo brings back the draft as the person last saw it.
      await save();
      // False when that save did not land (the text is too long, a newer save exists, or the API did not answer).
      const landed = isSaved();
      clearTimeout(saveTimer);
      clearTimeout(retryTimer);
      blocked = true;
      try {
        await deps.api.delete(id);
      } catch (problem) {
        if (!deps.isNotFound(problem)) {
          // The draft is still there. Saving carries on as before, with any text typed before the delete.
          blocked = wasBlocked;
          deleting = false;
          void save();
          return false;
        }
      }
      if (landed) {
        deps.kept.clear(id);
        if (deps.kept.read(null)?.id === id) deps.kept.clear(null);
      }
      // Text the API never took stays kept in the browser: after Undo, opening the draft brings it back.
      opened.delete(id);
      wasDeleted = true;
      return true;
    },

    deleted: () => wasDeleted,

    upsertPost(post) {
      const next = withPost(posts, post);
      if (!next) return;
      posts = next;
      rememberPosts();
      show();
    },

    removePosts(ids) {
      if (!posts.some((post) => ids.includes(post.id))) return;
      posts = posts.filter((post) => !ids.includes(post.id));
      rememberPosts();
      show();
    },

    setPosts(list) {
      posts = seen(list);
      rememberPosts();
      show();
    },
  };
}
