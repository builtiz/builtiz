import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { ON_THIS_COMPUTER } from '@builtiz/contracts';
import { describe, expect, it } from 'vitest';
import { CHOICES } from './assistants';
import captureList from './site-captures.json';

/**
 * The files listed beside each capture (site-captures.json) are the ones `pnpm check:captures` watches: a change to
 * one fails CI until the picture is taken again. A file that draws a picture and is not listed can change it unseen,
 * so this test walks what each capture's files import and fails on any file that draws and is not listed.
 *
 * Drawing files: every component (`apps/web/components`, `apps/web/app`), followed through what it imports, and each
 * file of `apps/web/lib` a drawing file imports directly (words, names, times, the week shown). Not the whole import
 * graph: through the stores it reaches 160 files of the app, and the check would fail on nearly every pull request.
 * The files below are left out on purpose, each with why; a new one is added here only with its reason.
 */
const NOT_DRAWN: Record<string, string> = {
  // Shown only after a press or in another view, never in a picture.
  'apps/web/components/calendar/drop-dialog.tsx': 'opens after a drop',
  'apps/web/components/calendar/month-view.tsx': 'the Month view; the pictures are the Week',
  'apps/web/components/calendar/post-panel.tsx': 'opens when a post is pressed',
  'apps/web/components/calendar/drag.ts': 'what a drag moves; nothing drawn until a drag',
  'apps/web/components/calendar/use-drag.tsx': 'what a drag moves; nothing drawn until a drag',
  'apps/web/components/schedule-sheet-lazy.tsx': 'the Schedule sheet, opened by a press',
  'apps/web/components/ui/sheet.tsx': 'the Schedule sheet, opened by a press',
  'apps/web/components/ui/alert-dialog.tsx': 'a question before an action, opened by a press',
  'apps/web/components/approval-previews.tsx': 'the previews under an Approvals row, opened by Show all',
  'apps/web/components/ui/dropdown-menu.tsx': 'a row\'s "…" menu, opened by a press',
  'apps/web/components/empty-state.tsx': 'drawn only when there is nothing to show; every picture has its sample rows',
  // The app's layout: pieces that draw nothing in a picture.
  'apps/web/components/deletion-pending-banner.tsx': 'only shown after a confirmed deletion request, which none of the sample accounts has',
  'apps/web/components/reconnect-banner.tsx': 'drawn only when an account needs reconnecting; none does in the sample data',
  'apps/web/components/email-refused-banner.tsx': 'drawn only when emails to the person do not arrive; they do in the sample data',
  'apps/web/components/session-gate.tsx': 'asks to sign in again only when the session ends',
  'apps/web/components/connect-dialog-host.tsx': 'opens a connect form from the address; the pictures open it with its button',
  'apps/web/components/app-toaster.tsx': 'messages after an action; none in a picture',
  'apps/web/components/error-reports.tsx': 'reports errors; draws nothing',
  'apps/web/components/leaving-announcer.tsx': 'says a page change to screen readers; draws nothing',
  'apps/web/components/network-return.tsx': 'handles the return from a network\'s page; draws nothing',
  'apps/web/components/month-picker-lazy.tsx': 'a month picker, opened by a press',
  'apps/web/components/composer.tsx': 'the composer, in a panel opened by a press',
  // Data: what a screen fetches and keeps. What the pictures show comes from the seed and the API files listed.
  'apps/web/lib/calendar-store.ts': 'keeps the fetched week',
  'apps/web/lib/drafts-api.ts': 'fetches drafts',
  'apps/web/lib/drafts-store.ts': 'keeps the fetched drafts',
  'apps/web/lib/posts-store.ts': 'keeps the fetched posts',
  'apps/web/lib/session-store.ts': 'keeps who is signed in',
  'apps/web/lib/sign-in-api.ts': 'calls the sign-in routes',
  'apps/web/lib/social-accounts-api.ts': 'fetches social accounts',
  'apps/web/lib/social-accounts-store.ts': 'keeps the fetched social accounts',
  'apps/web/lib/owned-work.ts': 'binds unsaved work to its account',
  'apps/web/lib/use-draft-saver.ts': 'saves a draft as it is typed',
  'apps/web/lib/kept-text.ts': 'text kept in the browser after a failed save',
  'apps/web/lib/missed-posts.ts': 'offered after a reconnect',
  'apps/web/lib/post-targets.ts': 'where a new post goes',
  'apps/web/lib/draft-images.ts': 'a draft\'s images as each network takes them; no post in a picture has one',
  'apps/web/lib/social-account-choice.ts': 'the account chosen for a new post',
  'apps/web/lib/draft-saver.ts': 'saves a draft; Approvals reads only which words are formatted, for its check of each row',
  'apps/web/lib/read-on-return.ts': 'reads the menu\'s Approvals count again when the person comes back; draws nothing',
  // Actions: what a press does.
  'apps/web/lib/calendar-moves.ts': 'moves a post on a drop',
  'apps/web/lib/delete-draft.ts': 'deletes a draft on a press, with its Undo',
  'apps/web/lib/post-actions.ts': 'what a post\'s buttons do',
  'apps/web/lib/schedule-actions.ts': 'what Schedule does',
  'apps/web/lib/social-post-actions.ts': 'what a social account\'s buttons do',
  'apps/web/lib/undo-offers.ts': 'Undo after an action',
  'apps/web/lib/network-sign-in-go.ts': 'leaves for a network\'s own page on Connect',
  'apps/web/lib/toasts.ts': 'messages after an action; none in a picture',
  'apps/web/lib/toast-time.ts': 'how long a message stays',
  'apps/web/lib/focus.ts': 'where the cursor goes after an action',
  'apps/web/lib/last-place.ts': 'remembers the last screen for the menu\'s next visit',
  'apps/web/lib/use-last-place.ts': 'remembers the last screen for the menu\'s next visit',
  'apps/web/lib/legal-links.ts': 'links inside the account menu, closed in the pictures',
  'apps/web/lib/site-pages.ts': 'pages linked from the account menu, closed in the pictures',
  'apps/web/lib/posts-api.ts': 'fetches posts',
  'apps/web/lib/current-account.ts': 'reads who is signed in',
  'apps/web/lib/proxy-rules.ts': 'how calls pass through the app\'s own address',
};

const root = join(__dirname, '..', '..', '..');

/** The workspace packages whose code draws: the networks' rules (names, limits, counts), read from their sources. */
const PACKAGES: Record<string, string> = { '@builtiz/connectors/rules': 'packages/connectors/src/rules.ts' };

/** The local file an import names, or null for an outside package. */
function resolveImport(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith('@/')) base = join(root, 'apps/web', spec.slice(2));
  else if (spec.startsWith('.')) base = join(dirname(join(root, from)), spec.replace(/\.js$/, ''));
  else if (PACKAGES[spec]) return PACKAGES[spec];
  else return null;
  for (const ending of ['.ts', '.tsx', '/index.ts', '/index.tsx', '']) {
    const path = base + ending;
    if (/\.\w+$/.test(path) && existsSync(path)) return relative(root, path);
  }
  return null;
}

/** What a file imports for its code (not `import type`), as paths from the repo's root. */
function importsOf(file: string): string[] {
  const text = readFileSync(join(root, file), 'utf8');
  // Static imports and lazy ones (`import('…')`, as `next/dynamic` loads them).
  const found = [...text.matchAll(/^(?:import|export)\s+(?!type\b)(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)/gm)];
  return found
    .map((match) => resolveImport(file, (match[1] ?? match[2])!))
    .filter((path): path is string => path !== null);
}

const isComponent = (path: string) => /^apps\/web\/(components|app)\/.+\.tsx?$/.test(path) && !path.endsWith('.test.ts');
const isLib = (path: string) => /^(apps\/web\/lib|packages\/connectors\/src)\/.+\.tsx?$/.test(path) && !path.endsWith('.test.ts');

/** The drawing files a capture's own files reach, listed or not. */
function drawnBy(sources: readonly string[], shared: readonly string[]): string[] {
  const listed = new Set([...shared, ...sources]);
  // From the capture's own files and the shared ones: the app's layout draws the menu around every screen.
  const start = [...new Set([...shared, ...sources])].filter(isComponent);
  const seen = new Set<string>(start);
  const todo = [...start];
  while (todo.length > 0) {
    const file = todo.pop()!;
    if (NOT_DRAWN[file]) continue;
    for (const found of importsOf(file)) {
      // Components and lib files alike are followed through all they import, up to a file left out below.
      if ((isComponent(found) || isLib(found)) && !seen.has(found)) {
        seen.add(found);
        todo.push(found);
      }
    }
  }
  return [...seen].filter((path) => !listed.has(path) && !NOT_DRAWN[path]).sort();
}

const captures = captureList.captures as { id: string; sources: string[] }[];

describe('Allow screenshot descriptions', () => {
  // Pin each sample redirect independently of the description so a swapped pair cannot pass.
  it.each([
    ['chatgpt', 'ChatGPT', 'https://chatgpt.com/connector_platform_oauth_redirect', 'chatgpt.com'],
    ['claude', 'Claude', 'https://claude.ai/api/mcp/auth_callback', 'claude.ai'],
    ['claude-code', 'Claude Code', 'http://localhost:65453/callback', ON_THIS_COMPUTER],
    ['codex', 'Codex', 'http://127.0.0.1/callback', ON_THIS_COMPUTER],
  ] as const)('matches the %s connection and both permission choices', (id, name, returnTo, address) => {
    const capture = captureList.captures.find(one => one.id === `allow-${id}`);
    expect(capture).toMatchObject({ allow: name, returnTo });
    // Check the whole description. An extra promise of chat approval would contradict the screen.
    expect(capture?.alt).toBe([
      `Allow ${name} to use Builtiz? Sample request through ${address}.`,
      'Allow it only if you asked to connect.',
      `Both options let ${name} see connected accounts, read posts and edit drafts.`,
      `“${CHOICES[1].label}” is selected. With “${CHOICES[0].label}”, ${name} can schedule, post and unschedule only on accounts you choose.`,
      'Builtiz tells it to ask you first but cannot check what you agreed to in chat.',
      `With “${CHOICES[1].label}”, you schedule or post yourself.`,
    ].join(' '));
  });
});

describe('site-captures.json: the files that draw each picture', () => {
  it('lists every file that draws a picture, so a change to it fails check:captures', () => {
    const missing = Object.fromEntries(
      captures
        .map((capture): [id: string, files: string[]] => [capture.id, drawnBy(capture.sources, captureList.sharedSources)])
        .filter(([, files]) => files.length > 0),
    );
    expect(missing).toEqual({});
  });

  it('lists the files that draw every screen once, among the shared ones: the fonts, the root layout and cn', () => {
    for (const file of ['apps/web/app/layout.tsx', 'apps/web/app/app-font.ts', 'apps/web/app/(app)/layout.tsx', 'apps/web/app/globals.css', 'apps/web/lib/utils.ts']) {
      expect(captureList.sharedSources).toContain(file);
    }
  });

  it('lists the capture job for every picture: it sets the window, the clock and the data', () => {
    for (const capture of captures) expect(capture.sources, capture.id).toContain('apps/e2e/tests/captures.capture.ts');
  });

  it('lists the API code whose answers the pictures show', () => {
    const calendar = captures.filter((capture) => capture.id.startsWith('calendar-'));
    for (const capture of calendar) for (const file of ['apps/api/src/posts.ts', 'apps/api/src/posts.controller.ts', 'apps/api/src/drafts.ts']) expect(capture.sources, capture.id).toContain(file);
    for (const capture of captures.filter((one) => one.id.startsWith('approvals-'))) for (const file of ['apps/api/src/approvals.ts', 'apps/api/src/approvals.controller.ts']) expect(capture.sources, capture.id).toContain(file);
    for (const capture of captures.filter((one) => /^connect-(linkedin|x)$/.test(one.id))) expect(capture.sources, capture.id).toContain('apps/api/src/social-accounts.controller.ts');
  });

  it('lists the seed of the sample week for every picture taken on it, and the assistant\'s seed for its pictures', () => {
    const all = captureList.captures as { id: string; sources: string[]; assistant?: string }[];
    for (const capture of all.filter((one) => one.id.startsWith('calendar-') || one.assistant)) expect(capture.sources, capture.id).toContain('scripts/site-demo-seed.sql');
    for (const capture of all.filter((one) => one.assistant)) expect(capture.sources, capture.id).toContain('scripts/site-assistant-seed.sql');
  });

  it('lists only pictures a page draws, so no retake makes one nobody sees', () => {
    const files = ['apps/web/app/(site)', 'apps/web/components/site'].flatMap((folder) =>
      readdirSync(join(root, folder), { recursive: true, encoding: 'utf8' }).filter((name) => /\.tsx?$/.test(name)).map((name) => join(folder, name)));
    const sources = files.map((path) => ({ path, text: readFileSync(join(root, path), 'utf8') }));
    for (const { id, file } of captureList.captures) {
      const from = file.replace('apps/web/', '@/');
      const found = sources.flatMap(({ path, text }) => {
        const name = [...text.matchAll(/^import (\w+) from '([^']+)';$/gm)].find(([, , path]) => path === from)?.[1];
        return name ? [{ path, text, name }] : [];
      });
      // Drawn where it is imported, or through a map (pictures.ts) that another file of the site reads.
      const drawn = found.some(({ path, text, name }) => {
        if (path.endsWith('.tsx')) return text.match(new RegExp(`\\b${name}\\b`, 'g'))!.length > 1;
        const map = [...text.matchAll(/^export const (\w+)[^=]*= \{([\s\S]*?)^\};/gm)].find(([, , body]) => new RegExp(`\\b${name}\\b`).test(body!))?.[1];
        return Boolean(map) && sources.some((one) => one.path !== path && one.text.includes(map!));
      });
      expect(drawn, id).toBe(true);
    }
  });

  it('leaves out only files that exist, and lists each source once', () => {
    for (const path of Object.keys(NOT_DRAWN)) expect(existsSync(join(root, path)), path).toBe(true);
    for (const capture of captures) expect(new Set(capture.sources).size, capture.id).toBe(capture.sources.length);
  });

  it('finds a drawing file that is not listed', () => {
    // The walk itself: a capture listing only the Calendar's screen is told about its cards and its columns.
    const found = drawnBy(['apps/web/components/calendar/calendar-screen.tsx'], []);
    // From the shared files too: the app's layout draws the menu.
    expect(drawnBy([], ['apps/web/app/(app)/layout.tsx'])).toContain('apps/web/components/side-menu.tsx');
    // And a piece loaded lazily, by `import('…')`.
    expect(importsOf('apps/web/components/connect-dialog-host.tsx')).toContain('apps/web/components/connect-dialog.tsx');
    expect(found).toContain('apps/web/components/calendar/post-card.tsx');
    expect(found).toContain('apps/web/lib/use-now.ts');
    expect(found).not.toContain('apps/web/components/calendar/post-panel.tsx');
  });
});
