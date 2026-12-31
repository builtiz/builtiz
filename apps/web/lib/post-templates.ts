import { DRAFT_TEXT_MAX } from '@builtiz/contracts';
import type { Snapshot } from './draft-saver';
import { ApiProblem } from './drafts-api';

export const TEMPLATE_NAME_MAX = 60;
export const TEMPLATES_MAX = 30;
export interface PostTemplate {
  id: string;
  name: string;
  text: string;
}

export const POST_STARTERS: readonly PostTemplate[] = [
  { id: 'launch', name: 'Product update', text: 'We’re introducing [update]. Here’s what changes for you: [benefit]. Try it here: [link].' },
  { id: 'event', name: 'Event invitation', text: 'Join us for [event] on [date] at [time]. We will meet at [place]. Here’s how to take part: [details].' },
  { id: 'weekly', name: 'Weekly recap', text: 'This week I worked on [topic]. The highlight was [result]. Next week I’m focusing on [next step]. What are you working on?' },
  { id: 'tip', name: 'Share a tip', text: 'If you’re working on [topic], try [tip]. Here’s why it helps: [reason]. What would you add?' },
];

type Store = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>;

function prefix(owner: string) {
  return `builtiz:post-template:v1:${encodeURIComponent(owner)}:`;
}

function valid(value: unknown): value is PostTemplate {
  if (typeof value !== 'object' || value === null) return false;
  const item = value as Partial<PostTemplate>;
  return typeof item.id === 'string' && typeof item.name === 'string' && typeof item.text === 'string'
    && item.name.trim().length > 0 && item.name.length <= TEMPLATE_NAME_MAX
    && item.text.trim().length > 0 && item.text.length <= DRAFT_TEXT_MAX;
}

/** Store each template independently so changes to one do not rewrite the others. */
export function readTemplates(owner: string, store: Store): PostTemplate[] {
  const items: PostTemplate[] = [];
  const start = prefix(owner);
  for (let index = 0; index < store.length; index += 1) {
    const key = store.key(index);
    if (!key?.startsWith(start)) continue;
    try {
      const item: unknown = JSON.parse(store.getItem(key) ?? 'null');
      if (valid(item) && key === start + item.id) items.push(item);
    } catch {
      // An unreadable entry cannot be used as a template.
    }
  }
  return items.sort((a, b) => a.name.localeCompare(b.name));
}

export type TemplateWrite = 'saved' | 'name' | 'duplicate' | 'full' | 'text';

export function saveTemplate(owner: string, store: Store, item: PostTemplate): TemplateWrite {
  const name = item.name.trim();
  if (!name || name.length > TEMPLATE_NAME_MAX) return 'name';
  if (!item.text.trim() || item.text.length > DRAFT_TEXT_MAX) return 'text';
  const items = readTemplates(owner, store);
  if (items.some((existing) => existing.name.toLocaleLowerCase() === name.toLocaleLowerCase())
      || store.getItem(prefix(owner) + item.id) !== null) return 'duplicate';
  if (items.length >= TEMPLATES_MAX) return 'full';
  store.setItem(prefix(owner) + item.id, JSON.stringify({ ...item, name }));
  return 'saved';
}

export function deleteTemplate(owner: string, store: Store, id: string) {
  store.removeItem(prefix(owner) + id);
}

type DraftWords = Pick<Snapshot, 'phase' | 'saveState' | 'text' | 'versions' | 'posts' | 'formattedWords'>;

export function templateWords(draft: DraftWords): string | null {
  return draft.phase === 'ready' && draft.saveState === 'saved' && !draft.posts.length
    && !draft.formattedWords.includes('shared') && draft.text.trim() ? draft.text : null;
}

export function canInsertTemplate(draft: DraftWords): boolean {
  return draft.phase === 'ready' && (draft.saveState === 'idle' || draft.saveState === 'saved')
    && !draft.posts.length && !draft.text && !Object.keys(draft.versions).length;
}

export type NewTemplateDraftResult = 'created' | 'save' | 'unconfirmed' | 'refused' | 'id_taken' | 'left';

/** API refusals before the write can be retried deliberately. A lost response, a timeout
 * or a server failure can arrive after the draft was made. Preserve the first ID in that case.
 * A 409 specifically says the proposed ID cannot name an active draft of this account.
 */
export function templateDraftFailure(problem: unknown): NewTemplateDraftResult {
  if (!(problem instanceof ApiProblem)) return 'unconfirmed';
  if (problem.status === 409) return 'id_taken';
  if ([400, 401, 403, 404, 405, 413, 415, 422, 429].includes(problem.status)) return 'refused';
  return 'unconfirmed';
}

export function retainedTemplateDraftId(
  attemptedId: string, previous: string | undefined, result: NewTemplateDraftResult,
): string | undefined {
  if (result === 'unconfirmed') return attemptedId;
  if (result === 'refused' || result === 'save') return previous;
  return undefined;
}

/** An explicit template action creates an independent draft only after the original saver is settled.
 * A retry uses the same caller-chosen draft ID, so a lost response cannot make a second copy.
 */
export async function newDraftFromTemplate(
  input: { id: string; text: string; socialAccountIds?: readonly string[] },
  deps: {
    stillHere: () => boolean;
    uploadsPending: () => boolean;
    flush: () => Promise<void>;
    snapshot: () => Pick<Snapshot, 'phase' | 'saveState'>;
    create: (draft: { id: string; title: string; text: string; socialAccountIds?: readonly string[] }) => Promise<unknown>;
  },
): Promise<NewTemplateDraftResult> {
  if (!deps.stillHere()) return 'left';
  if (deps.uploadsPending()) return 'save';
  try {
    await deps.flush();
  } catch {
    return 'save';
  }
  if (!deps.stillHere()) return 'left';
  const { phase, saveState } = deps.snapshot();
  if (phase !== 'ready' || (saveState !== 'saved' && saveState !== 'idle') || deps.uploadsPending()) return 'save';
  try {
    await deps.create({ id: input.id, title: '', text: input.text, ...(input.socialAccountIds ? { socialAccountIds: input.socialAccountIds } : {}) });
    return deps.stillHere() ? 'created' : 'left';
  } catch (problem) {
    return deps.stillHere() ? templateDraftFailure(problem) : 'left';
  }
}
