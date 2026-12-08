/**
 * The AI assistants the public site names (docs/site-guide.md, "AI assistants"; the list page picked 7 Dec 2026,
 * Register 7 Dec 5). An assistant is shown only once its steps were tested on the real assistant against the hosted
 * copy, within the last 90 days (decided 2 Dec 2026). While none is shown, `/assistants` answers the site's
 * not-found and is in no link, footer or sitemap: built, hidden and unlinked.
 *
 * To show one: test its steps on the real assistant, set `state: 'shown'` and `lastTested` to that day in UTC (the build
 * counts days in UTC, and a day ahead of it hides the assistant until the next build), and build its
 * own page (`/assistants/{id}`, with the assistant connection slice) in the same pull request. The site is static, so a
 * test that lapses hides the assistant at the next build.
 */

export type AssistantState = 'shown' | 'hidden';

export interface Assistant {
  /** Its address under /assistants, lowercase with hyphens. */
  id: string;
  /** Its name as its maker writes it, confirmed on the maker's site the day it is shown. */
  name: string;
  state: AssistantState;
  /** The day its steps were last tested on the real assistant, as `YYYY-MM-DD`, or null when never. */
  lastTested: string | null;
}

/** How long a test stays good: past this, the assistant is hidden again until tested again. */
export const TEST_GOOD_DAYS = 90;

/** The first six, decided 2 Dec 2026, in that order. None is tested on the hosted copy yet. */
export const ASSISTANTS: readonly Assistant[] = [
  { id: 'claude', name: 'Claude', state: 'hidden', lastTested: null },
  { id: 'claude-code', name: 'Claude Code', state: 'hidden', lastTested: null },
  { id: 'codex', name: 'Codex', state: 'hidden', lastTested: null },
  // Its own site names it differently now: the name is confirmed on the day it is shown.
  { id: 'cursor', name: 'Cursor', state: 'hidden', lastTested: null },
  { id: 'vs-code', name: 'VS Code', state: 'hidden', lastTested: null },
  { id: 'antigravity', name: 'Antigravity', state: 'hidden', lastTested: null },
];

/** The address of the list. */
export const ASSISTANTS_HREF = '/assistants';

const DAY_MS = 86_400_000;

/** The assistants shown on `day`: marked shown, and tested within the last 90 days, never in the future. */
export function shownAssistants(day: Date = new Date(), all: readonly Assistant[] = ASSISTANTS): Assistant[] {
  return all.filter((one) => {
    if (one.state !== 'shown' || !one.lastTested) return false;
    const tested = Date.parse(`${one.lastTested}T00:00:00Z`);
    if (Number.isNaN(tested)) return false;
    // Whole days, by the calendar in UTC: a test on 8 Dec still counts on 8 Mar, the 90th day after.
    const today = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate());
    const age = (today - tested) / DAY_MS;
    return age >= 0 && age <= TEST_GOOD_DAYS;
  });
}

/** The addresses of the assistant part of the site: none while no assistant is shown. */
export function assistantPaths(day: Date = new Date(), all: readonly Assistant[] = ASSISTANTS): { href: string }[] {
  return shownAssistants(day, all).length > 0 ? [{ href: ASSISTANTS_HREF }] : [];
}

/**
 * The page's words, said only once an assistant is shown. The answer is the assistant connection's promise as the
 * app and the terms make it (apps/web/PRODUCT.md): a yes in the chat, only allowed accounts, 10 a day, Undo.
 */
export const ASSISTANTS_WORDS = {
  title: 'Draft posts from your AI assistant',
  lead: 'Connect Builtiz to the AI assistant you already use. Ask it to draft a post about what you shipped, and approve it in Builtiz.',
  asks: {
    q: 'Will it post without asking me?',
    a: 'No. An assistant schedules or posts only after your yes in the chat. It posts only to the social accounts you allowed for it. All your assistants together post at most 10 times a day. You can undo anything an assistant schedules before it posts.',
  },
} as const;
