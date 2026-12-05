/**
 * Deleting what PostHog holds for accounts: the person, its events and any recordings (the 19 Nov deletion row;
 * the words decided 4 Dec 2026, Register "4 Dec, 13"). Called by `delete-account` after an account's rows are
 * deleted.
 *
 * One call: PostHog's bulk delete by distinct id (`POST /api/projects/{project}/persons/bulk_delete/`, scope
 * `person:write`, at most 1,000 ids a call; checked in PostHog's OpenAPI description, 5 Dec 2026). PostHog answers
 * 202 and deletes in the background: the person within minutes, its events at a quiet time (weekends on PostHog
 * Cloud). It deletes only the events it holds when the request arrives, so the caller waits `IN_FLIGHT_MS` after
 * the deletion, and asks again later (`delete-account --analytics`).
 *
 * It needs a personal API key, a secret, unlike the project key events use. It never throws, and it never prints
 * the key or PostHog's answer: only the kind of a failure.
 */

/** PostHog's EU Cloud app, which serves its private API (events go to the `i.` host instead). */
export const POSTHOG_API_HOST = 'https://eu.posthog.com';

/** At most this many ids in one call (PostHog's limit). */
export const DELETE_BATCH = 1_000;

/** How long one deletion call may take. */
export const DELETE_TIMEOUT_MS = 30_000;

/**
 * Steps PostHog may list in `deletion_errors` for a person it did delete: its own activity log, and a marker a
 * weekly job cleans up. Any other step means the person was not deleted, and the call should be made again.
 */
const DELETED_ANYWAY = new Set(['log_activity', 'publish_clickhouse_tombstone']);

export interface PersonDeleter {
  /**
   * Asks PostHog to delete each account's person, events and recordings. `deleted` is true once PostHog accepted
   * every id (an id PostHog never saw counts: there is nothing to delete). Otherwise `kind` says why, in a word.
   */
  deletePersons(accountIds: readonly string[]): Promise<{ deleted: true } | { deleted: false; kind: string }>;
}

/**
 * Whether this process can delete at PostHog:
 * - `off`: no `POSTHOG_KEY`, so nothing was ever sent from here.
 * - `missing`: `POSTHOG_KEY` is set but the personal key or the project's number is not (or is not a number), so
 *   an account's data at PostHog could not be deleted. `delete-account` refuses before deleting anything.
 * - `on`: ready.
 */
export type DeleterSetup = { kind: 'off' } | { kind: 'missing'; names: string[] } | { kind: 'on'; deleter: PersonDeleter };

export function deleterFromEnv(env: NodeJS.ProcessEnv = process.env): DeleterSetup {
  if (!env.POSTHOG_KEY?.trim()) return { kind: 'off' };
  const key = env.POSTHOG_PERSONAL_API_KEY?.trim();
  const projectId = env.POSTHOG_PROJECT_ID?.trim();
  const names = [...(key ? [] : ['POSTHOG_PERSONAL_API_KEY']), ...(projectId && /^\d+$/.test(projectId) ? [] : ['POSTHOG_PROJECT_ID'])];
  if (names.length > 0) return { kind: 'missing', names };
  return { kind: 'on', deleter: posthogDeleter({ key: key!, projectId: projectId! }) };
}

export interface DeleterOptions {
  /** A personal API key with `person:write` on this one project. */
  key: string;
  /** The project's number. */
  projectId: string;
  /** Where PostHog's API is: the EU Cloud, or a stand-in in tests. */
  apiHost?: string;
  fetch?: typeof fetch;
  /** How long one call may take; `DELETE_TIMEOUT_MS` by default. */
  timeoutMs?: number;
}

export function posthogDeleter(options: DeleterOptions): PersonDeleter {
  const host = (options.apiHost ?? POSTHOG_API_HOST).replace(/\/+$/, '');
  const doFetch = options.fetch ?? fetch;
  const url = `${host}/api/projects/${encodeURIComponent(options.projectId)}/persons/bulk_delete/`;

  const deleteBatch = async (ids: readonly string[]): Promise<{ deleted: true } | { deleted: false; kind: string }> => {
    let response: Response;
    try {
      response = await doFetch(url, {
        method: 'POST',
        headers: { authorization: `Bearer ${options.key}`, 'content-type': 'application/json' },
        body: JSON.stringify({ distinct_ids: ids, delete_events: true, delete_recordings: true }),
        signal: AbortSignal.timeout(options.timeoutMs ?? DELETE_TIMEOUT_MS),
      });
    } catch (error) {
      return { deleted: false, kind: error instanceof Error ? error.name : 'unknown' };
    }
    if (response.status !== 202 && response.status !== 200) {
      await response.body?.cancel().catch(() => {});
      return { deleted: false, kind: `HTTP ${response.status}` };
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      return { deleted: false, kind: 'unreadable answer' };
    }
    // PostHog answers an object; anything else is not a yes.
    if (typeof body !== 'object' || body === null || Array.isArray(body)) return { deleted: false, kind: 'unreadable answer' };
    const errors = (body as { deletion_errors?: unknown }).deletion_errors;
    if (errors !== undefined && !Array.isArray(errors)) return { deleted: false, kind: 'unreadable answer' };
    const failed = (errors ?? []).filter((entry) => !DELETED_ANYWAY.has(String((entry as { step?: unknown } | null)?.step)));
    if (failed.length > 0) return { deleted: false, kind: `${failed.length} not deleted` };
    return { deleted: true };
  };

  return {
    async deletePersons(accountIds) {
      try {
        for (let at = 0; at < accountIds.length; at += DELETE_BATCH) {
          const result = await deleteBatch(accountIds.slice(at, at + DELETE_BATCH));
          if (!result.deleted) return result;
        }
        return { deleted: true };
      } catch (error) {
        return { deleted: false, kind: error instanceof Error ? error.name : 'unknown' };
      }
    },
  };
}
