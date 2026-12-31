'use client';

/**
 * Saved choices in the browser: the named sets of social accounts the person saved in the composer ("Save this
 * choice"), and the "Last post" chip, which is not stored but read from the newest post that went out. The rules
 * (which chip is the current choice, what Last post holds, which choices are hidden) are plain code with tests
 * (saved-choices-store.test.ts); the rail only shows what they say.
 *
 * The list is read once per session for the account signed in, then changed row by row here (a save, a delete, an
 * Undo), never read whole again after one change. It belongs to that account: an answer, or a change, made for an
 * account that is no longer the one signed in is dropped, and a sign-out empties it (components/session-gate.tsx).
 */

import { SAVED_CHOICES_MAX, type PostSummary, type SavedChoice, type SocialAccount } from '@builtiz/contracts';
import { RULES } from '@builtiz/connectors/rules';
import { useSyncExternalStore } from 'react';
import { currentAccount } from './current-account';
import { ownedBy } from './owned-work';
import { listPosts } from './posts-api';
import { whenPostsSeen } from './posts-seen';
import { deleteSavedChoice, listSavedChoices, saveChoice } from './saved-choices-api';

type Account = Pick<SocialAccount, 'id' | 'network' | 'state'>;
type PostRow = Pick<PostSummary, 'draftId' | 'state' | 'publishAt' | 'postedAt' | 'socialAccount'>;

/** The longest name the field takes: a chip stays short beside the others (the API allows 40). */
export const CHOICE_NAME_MAX = 24;
export const TYPE_A_NAME = 'Type a name first.';

/** A saved choice as the rail shows it: only accounts that can still be chosen. */
export interface ShownChoice {
  id: string;
  name: string;
  ids: string[];
}

/** The accounts of the newest post that went out (a post on several accounts is one post). */
export interface LastPost {
  draftId: string;
  at: number;
  ids: string[];
}

/** The same accounts, in any order. */
export function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id) => b.includes(id));
}

/** The ids that are still accounts here and can be chosen: a disconnected account cannot. */
export function liveIds(ids: readonly string[], accounts: readonly Account[]): string[] {
  return [...new Set(ids)].filter((id) => accounts.some((account) => account.id === id && account.state !== 'disconnected'));
}

/** Some saved accounts were omitted by the API, and others might have disconnected since the read. */
export function missingSavedAccounts(choice: Pick<SavedChoice, 'socialAccountIds' | 'unavailableCount'>, ids: readonly string[]): number {
  return (choice.unavailableCount ?? 0) + choice.socialAccountIds.length - ids.length;
}

/** The chips, in the order they were saved. A choice whose accounts were all disconnected since is hidden. */
export function shownChoices(choices: readonly Pick<SavedChoice, 'id' | 'name' | 'socialAccountIds'>[], accounts: readonly Account[]): ShownChoice[] {
  return choices.map((choice) => ({ id: choice.id, name: choice.name, ids: liveIds(choice.socialAccountIds, accounts) })).filter((choice) => choice.ids.length > 0);
}

/** The saved choice that is exactly what is chosen now: its chip shows pressed. */
export function currentChoice(shown: readonly ShownChoice[], chosen: readonly string[]): ShownChoice | null {
  return chosen.length === 0 ? null : (shown.find((choice) => sameIds(choice.ids, chosen)) ?? null);
}

const postTime = (row: PostRow) => Date.parse(row.postedAt ?? row.publishAt) || 0;

/** The newest post that went out in these rows, with every account it went to. Null when none did. */
export function lastPostOf(rows: readonly PostRow[]): LastPost | null {
  const posted = rows.filter((row) => row.state === 'posted' && row.socialAccount);
  if (posted.length === 0) return null;
  const newest = posted.reduce((best, row) => (postTime(row) > postTime(best) ? row : best));
  const ids = posted.filter((row) => row.draftId === newest.draftId).map((row) => row.socialAccount!.id);
  return { draftId: newest.draftId, at: Math.max(...posted.filter((row) => row.draftId === newest.draftId).map(postTime)), ids: [...new Set(ids)] };
}

/** What Last post holds once more posts were seen: a newer post replaces it; more of the same post joins it. */
export function newerLastPost(known: LastPost | null, seen: LastPost | null): LastPost | null {
  if (!seen) return known;
  if (!known || (seen.draftId !== known.draftId && seen.at > known.at)) return seen;
  if (seen.draftId === known.draftId) {
    if (seen.at <= known.at && seen.ids.every((id) => known.ids.includes(id))) return known;
    return { draftId: known.draftId, at: Math.max(known.at, seen.at), ids: [...new Set([...known.ids, ...seen.ids])] };
  }
  return known;
}

/** The ids "Last post" chooses: its accounts that can still be chosen. Empty: no chip. */
export function lastPostIds(last: LastPost | null, accounts: readonly Account[]): string[] {
  return last ? liveIds(last.ids, accounts) : [];
}

/** "Last post" shows when it holds accounts and no saved choice is the same accounts (that chip says it already). */
export function showsLastPost(last: readonly string[], shown: readonly ShownChoice[]): boolean {
  return last.length > 0 && !shown.some((choice) => sameIds(choice.ids, last));
}

/** "Save this choice" is offered for two accounts or more that no saved choice holds yet. */
export function canSaveChoice(chosen: readonly string[], shown: readonly ShownChoice[]): boolean {
  return chosen.length > 1 && currentChoice(shown, chosen) === null && shown.length < SAVED_CHOICES_MAX;
}

/** The name typed, ready to save, or what to say when there is none. */
export function choiceName(typed: string): { name: string } | { problem: string } {
  const name = typed.trim().slice(0, CHOICE_NAME_MAX);
  return name === '' ? { problem: TYPE_A_NAME } : { name };
}

const accountsWords = (count: number) => (count === 1 ? '1 account' : `${count} accounts`);

/** "3 accounts on 2 networks", or "2 accounts on Bluesky": what a chip chooses, for its tooltip and screen readers. */
export function choiceSummary(ids: readonly string[], accounts: readonly Account[]): string {
  const nets = [...new Set(ids.map((id) => accounts.find((account) => account.id === id)?.network).filter((network) => network !== undefined))];
  const where = nets.length === 1 ? RULES[nets[0]!].name : `${nets.length} networks`;
  return `${accountsWords(ids.length)} on ${where}`;
}

/** After a press on a chip. */
export const sameAsLastPostWords = (line: string) => `This post now goes to ${line}, the same as your last post.`;
export const savedAsWords = (name: string) => `Saved as ${name}. One press chooses these accounts again.`;
export const deletedWords = ({ name, unavailableCount }: Pick<SavedChoice, 'name' | 'unavailableCount'>) =>
  `Deleted the account group ${name}.${unavailableCount ? ' Undo restores only the available accounts.' : ''}`;
export const NOT_SAVED = "Builtiz couldn't save this choice. Nothing was changed.";
export const NOT_DELETED = "Builtiz couldn't delete this choice. It is still saved.";

// ---------------------------------------------------------------------------------------------------------
// The list in memory
// ---------------------------------------------------------------------------------------------------------

export interface SavedChoicesState {
  /** The Builtiz account this list belongs to. Null before the first read. */
  owner: string | null;
  status: 'idle' | 'loading' | 'ready' | 'failed';
  choices: SavedChoice[];
  last: LastPost | null;
}

const start = (): SavedChoicesState => ({ owner: null, status: 'idle', choices: [], last: null });
let state: SavedChoicesState = start();
const SERVER_STATE = state;
const listeners = new Set<() => void>();
let asked = 0;

function set(next: SavedChoicesState): void {
  state = next;
  for (const listener of listeners) listener();
}

/** Reads the saved choices and the newest posted post, once. Last post is a help: when it cannot be read there is no chip. */
export function loadSavedChoices(): void {
  const owner = currentAccount();
  const mine = ++asked;
  set({ ...start(), owner, status: 'loading' });
  void Promise.all([listSavedChoices(owner), listPosts('posted', null, owner).catch(() => null)]).then(
    ([choices, page]) => {
      if (mine !== asked || currentAccount() !== owner) return;
      set({ owner, status: 'ready', choices, last: newerLastPost(state.last, page ? lastPostOf(page.posts) : null) });
    },
    () => {
      if (mine !== asked || currentAccount() !== owner) return;
      set({ ...start(), owner, status: 'failed' });
    },
  );
}

/** The calls of the account the list was read for: refused once another account is signed in here. */
const calls = () => ownedBy(state.owner, currentAccount, { saveChoice, deleteSavedChoice });

/** Saves the accounts under a name, then adds the one chip. Throws the API's problem, which the caller says. */
export async function addSavedChoice(name: string, ids: readonly string[]): Promise<SavedChoice> {
  const owner = state.owner;
  const saved = await calls().saveChoice(crypto.randomUUID(), { name, socialAccountIds: [...ids] }, owner);
  if (state.owner === owner) set({ ...state, choices: [...state.choices.filter((choice) => choice.id !== saved.id), saved] });
  return saved;
}

/** Takes the chip away at once and deletes it; when the delete fails, it comes back and this throws. */
export async function removeSavedChoice(choice: SavedChoice): Promise<void> {
  const owner = state.owner;
  const at = state.choices.findIndex((one) => one.id === choice.id);
  set({ ...state, choices: state.choices.filter((one) => one.id !== choice.id) });
  try {
    await calls().deleteSavedChoice(choice.id, owner);
  } catch (problem) {
    if (state.owner === owner) putBack(choice, at);
    throw problem;
  }
}

/** Undo of a delete: the same id saved again, back in its place. */
export async function restoreSavedChoice(choice: SavedChoice, at: number): Promise<void> {
  const owner = state.owner;
  putBack(choice, at);
  try {
    const saved = await calls().saveChoice(choice.id, { name: choice.name, socialAccountIds: choice.socialAccountIds }, owner);
    // The API can only restore the IDs that were still available when the choice was read.
    if (state.owner === owner) set({ ...state, choices: state.choices.map(one => one === choice ? saved : one) });
  } catch (problem) {
    if (state.owner === owner) set({ ...state, choices: state.choices.filter((one) => one.id !== choice.id) });
    throw problem;
  }
}

function putBack(choice: SavedChoice, at: number): void {
  if (state.choices.some((one) => one.id === choice.id)) return;
  const choices = [...state.choices];
  choices.splice(at < 0 ? choices.length : Math.min(at, choices.length), 0, choice);
  set({ ...state, choices });
}

/** For a sign-out and tests: start again from nothing. */
export function resetSavedChoicesStore(): void {
  asked += 1;
  state = start();
  for (const listener of listeners) listener();
}

// A post seen going out (a list read, or one posted from here) may be newer than Last post.
whenPostsSeen((posts) => {
  if (state.status !== 'ready' || state.owner !== currentAccount()) return;
  const next = newerLastPost(state.last, lastPostOf(posts));
  if (next !== state.last) set({ ...state, last: next });
});

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Read once, when the rail first shows it, and again when another account is signed in here.
  if (state.status === 'idle' || state.owner !== currentAccount()) loadSavedChoices();
  return () => listeners.delete(listener);
}

export const subscribeForTest = subscribe;
export const readForTest = (): SavedChoicesState => state;

export function useSavedChoices(): SavedChoicesState {
  return useSyncExternalStore(subscribe, () => state, () => SERVER_STATE);
}
