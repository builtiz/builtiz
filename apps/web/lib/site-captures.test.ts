import { existsSync, readdirSync, readFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import manifest from './site-captures.json';
// @ts-expect-error A plain Node helper shared with the capture runner and CI.
import { withCaptureSources } from './capture-sources.mjs';

const captureList = { ...manifest, captures: withCaptureSources(manifest.captures) as (typeof manifest.captures[number] & { sources: string[] })[] };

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
  'apps/web/components/empty-state.tsx': 'shown in empty editor states, covered separately below',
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
  'apps/web/components/composer.tsx': 'hidden in the Calendar until a press; included in editor captures below',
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

// A component hidden in the old calendar or connection pictures can be visible in a full editor viewport.
const EDITOR_DRAWN = new Set([
  'apps/web/components/composer.tsx',
  'apps/web/components/empty-state.tsx',
  'apps/web/lib/draft-images.ts',
  'apps/web/lib/post-targets.ts',
  'apps/web/lib/social-account-choice.ts',
]);

const isComponent = (path: string) => /^apps\/web\/(components|app)\/.+\.tsx?$/.test(path) && !path.endsWith('.test.ts');
const isLib = (path: string) => /^(apps\/web\/lib|packages\/connectors\/src)\/.+\.tsx?$/.test(path) && !path.endsWith('.test.ts');

/** The drawing files a capture's own files reach, listed or not. */
function drawnBy(sources: readonly string[], shared: readonly string[], id = ''): string[] {
  const omitted = (file: string) => NOT_DRAWN[file] && !(id.startsWith('editor-') && EDITOR_DRAWN.has(file));
  const listed = new Set([...shared, ...sources]);
  // From the capture's own files and the shared ones: the app's layout draws the menu around every screen.
  const start = [...new Set([...shared, ...sources])].filter(isComponent);
  const seen = new Set<string>(start);
  const todo = [...start];
  while (todo.length > 0) {
    const file = todo.pop()!;
    if (omitted(file)) continue;
    for (const found of importsOf(file)) {
      // Components and lib files alike are followed through all they import, up to a file left out below.
      if ((isComponent(found) || isLib(found)) && !seen.has(found)) {
        seen.add(found);
        todo.push(found);
      }
    }
  }
  return [...seen].filter((path) => !listed.has(path) && !omitted(path)).sort();
}

const captures = captureList.captures as { id: string; sources: string[] }[];

describe('site-captures.json: the files that draw each picture', () => {
  it('lists every file that draws a picture, so a change to it fails check:captures', () => {
    const missing = Object.fromEntries(
      captures
        .map((capture): [id: string, files: string[]] => [capture.id, drawnBy(capture.sources, captureList.sharedSources, capture.id)])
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

  it('starts full-viewport capture coverage from the routes and layouts they show', () => {
    for (const capture of captures.filter(one => one.id.startsWith('workspace-'))) {
      expect(capture.sources, capture.id).toContain('apps/web/app/(app)/dashboard/page.tsx');
    }
    for (const capture of captures.filter(one => one.id.startsWith('editor-'))) {
      expect(capture.sources, capture.id).toContain('apps/web/app/(app)/(write)/layout.tsx');
      const page = capture.id.startsWith('editor-first') ? 'new' : '[id]';
      expect(capture.sources, capture.id).toContain(`apps/web/app/(app)/(write)/drafts/${page}/page.tsx`);
    }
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
    const editor = drawnBy(['apps/web/app/(app)/(write)/drafts/new/page.tsx'], [], 'editor-first');
    expect(editor).toContain('apps/web/components/composer.tsx');
    expect(editor).toContain('apps/web/components/post-editor.tsx');
    expect(editor).toContain('apps/web/lib/draft-images.ts');
  });
});

describe('responsive capture guard', () => {
  // The guard reads the encoded viewport size from the WebP header, so these fixtures only need the header.
  const webpHeader = (width: number, height: number, format: 'VP8X' | 'VP8L' | 'VP8 ') => {
    const bytes = Buffer.alloc(30);
    bytes.write('RIFF', 0);
    bytes.writeUInt32LE(22, 4);
    bytes.write('WEBP' + format, 8);
    bytes.writeUInt32LE(10, 16);
    if (format === 'VP8X') {
      bytes.writeUIntLE(width - 1, 24, 3);
      bytes.writeUIntLE(height - 1, 27, 3);
    } else if (format === 'VP8L') {
      bytes[20] = 0x2f;
      bytes.writeUInt32LE((width - 1) | ((height - 1) << 14), 21);
    } else {
      bytes.set([0x9d, 0x01, 0x2a], 23);
      bytes.writeUInt16LE(width, 26);
      bytes.writeUInt16LE(height, 28);
    }
    return bytes;
  };
  const hash = (value: Buffer) => createHash('sha256').update(value).digest('hex');
  const widths = [
    { suffix: '', width: 1280, height: 850 },
    { suffix: '-tablet', width: 768, height: 1024 },
    { suffix: '-phone', width: 390, height: 844 },
  ];
  type Fixture = {
    id: string;
    file: string;
    sources: string[];
    viewport: { width: number; height: number };
  };
  type Options = {
    omit?: string;
    manifestViewport?: { width: number; height: number };
    actualViewport?: { width: number; height: number };
    pixels?: { width: number; height: number };
    duplicate?: boolean;
  };
  function check(options: Options = {}) {
    const fixtureRoot = mkdtempSync(join(tmpdir(), 'builtiz-captures-'));
    try {
      mkdirSync(join(fixtureRoot, 'apps/web/lib'), { recursive: true });
      mkdirSync(join(fixtureRoot, 'pictures'));
      const entries: Fixture[] = [];
      for (const screen of ['calendar-week', 'workspace-empty', 'workspace-active', 'editor-first', 'editor-draft', 'editor-delivery']) {
        for (const { suffix, width, height } of widths) {
          const id = screen + suffix;
          if (id === options.omit) continue;
          const selected = id === 'calendar-week-phone';
          const viewport = { width, height };
          const file = `pictures/${id}.webp`;
          const pixels = selected && options.pixels ? options.pixels : { width: width * 2, height: height * 2 };
          const format = suffix === '-phone' ? 'VP8 ' : suffix === '-tablet' ? 'VP8L' : 'VP8X';
          const buffer = webpHeader(pixels.width, pixels.height, format);
          writeFileSync(join(fixtureRoot, file), buffer);
          writeFileSync(join(fixtureRoot, file + '.json'), JSON.stringify({
            sources: hash(Buffer.alloc(0)),
            pixels: hash(buffer),
            webp: hash(buffer),
            viewport: selected && options.actualViewport ? options.actualViewport : viewport,
          }));
          entries.push({ id, file, sources: [], viewport: selected && options.manifestViewport ? options.manifestViewport : viewport });
        }
      }
      if (options.duplicate) entries.push(entries[0]!);
      writeFileSync(join(fixtureRoot, 'apps/web/lib/site-captures.json'), JSON.stringify({ sharedSources: [], captures: entries }));
      return spawnSync(process.execPath, [join(root, 'scripts/check-captures.mjs')], { cwd: fixtureRoot, encoding: 'utf8' });
    } finally {
      rmSync(fixtureRoot, { recursive: true, force: true });
    }
  }

  it('accepts all six complete sets of recorded responsive screen sizes', () => {
    const result = check();
    expect(result.stderr).toEqual('');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('0 errors, 18 pictures');
  });

  it('rejects a missing size or duplicated picture', () => {
    const missing = check({ omit: 'editor-first-tablet' });
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain('Missing responsive picture "editor-first-tablet"');
    const duplicate = check({ duplicate: true });
    expect(duplicate.status).toBe(1);
    expect(duplicate.stderr).toContain('Duplicate picture id');
    expect(duplicate.stderr).toContain('Duplicate picture file');
  });

  it('rejects a desktop viewport labelled as a phone, or a cropped image with matching hashes', () => {
    const desktop = { width: 1280, height: 850 };
    const manifest = check({ manifestViewport: desktop });
    expect(manifest.status).toBe(1);
    expect(manifest.stderr).toContain('must declare its 390×844 viewport');
    const sidecar = check({ actualViewport: desktop });
    expect(sidecar.status).toBe(1);
    expect(sidecar.stderr).toContain('was not recorded at 390×844');
    const cropped = check({ pixels: { width: 940, height: 800 } });
    expect(cropped.status).toBe(1);
    expect(cropped.stderr).toContain('must be a full-viewport 780×1688 WebP');
  });
});
