import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Keyboard focus is one look everywhere in the app (docs/design-system.md, "Measured contrast"): the page's own outline
 * from `app/globals.css`, 2 px of ink with a 2 px gap. An outline survives Windows' high-contrast mode, where a ring
 * drawn as a shadow vanishes. So a component never draws a focus ring of its own and never takes the outline away,
 * except in the places listed here, each with its reason. A new one fails this test: use the outline, or add it here
 * with a reason the design system holds. The public pages (`components/site`, `app/(site)`) keep their own rules.
 */
const web = join(__dirname, '..');

function files(folder: string): string[] {
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.tsx?$/.test(name) && !name.endsWith('.test.ts') ? [path] : [];
  });
}

const scanned = ['app', 'components', 'lib']
  .flatMap((folder) => files(join(web, folder)))
  .map((path) => relative(web, path))
  .filter((path) => !path.startsWith('components/site/') && !path.startsWith('app/(site)/'));

/**
 * A focus look of its own: a ring, border, shadow or underline under a focus variant (`focus-visible:ring-2`,
 * `has-[:focus-visible]:ring-2`, `group-focus-visible/x:ring-ring`), an outline style under one, or the outline taken
 * away (`outline-none`, `outline-hidden`). Moving the outline in or out (`outline-offset`) keeps the look and is allowed.
 */
const OWN_FOCUS = /(?<![\w-])(?:[\w-]+(?:\/[\w-]+)?:)*(?:[\w-]*focus[\w-]*|has-\[:focus[\w-]*\])(?:\/[\w-]+)?:(?:[\w-]+:)*-?(?:ring|border|shadow|underline|outline(?!-offset))[\w\-[\]/.]*|(?<![\w-])outline-(?:none|hidden)\b/g;

/**
 * Where the outline is taken away on purpose, per file and how many times. A field whose caret is its focus mark, a
 * place the keyboard is sent to by the page (never reached with Tab), or a box whose own edge shows the focus. Always
 * `focus:outline-hidden`, never a bare `outline-hidden`: in forced colours a bare one draws a box round the element
 * all the time, while under `focus:` the box shows only while it has the keyboard.
 */
const ALLOWED: Record<string, { token: string; count: number; why: string }[]> = {
  'components/composer.tsx': [
    { token: 'focus:outline-hidden', count: 3, why: 'the words before the editor loads, the left-out list sent the keyboard by the page, and the title: the caret and the line at the left show focus' },
    { token: 'focus-within:border-foreground', count: 1, why: 'the line at the left of a field on a page with no boxes (design system, "A list is one stop")' },
  ],
  'components/post-editor.tsx': [{ token: 'focus:outline-hidden', count: 1, why: 'the words: the caret and the line at the left show focus' }],
  'components/network-rail.tsx': [{ token: 'focus:outline-hidden', count: 1, why: 'the search field: its box draws the outline (`outline-within`)' }],
  'components/rail-divider.tsx': [{ token: 'focus:outline-hidden', count: 1, why: 'the divider draws its 3 px ink line on focus, as on hover and drag (`RailDivider`)' }],
  'components/emoji-picker.tsx': [{ token: 'focus:outline-hidden', count: 1, why: 'the emoji list: the emoji under the keyboard is filled' }],
  'components/approvals.tsx': [{ token: 'focus:outline-hidden', count: 1, why: 'a heading or line the page sends the keyboard to, never reached with Tab' }],
  'components/assistant-allow.tsx': [{ token: 'focus:outline-hidden', count: 1, why: 'a heading or line the page sends the keyboard to, never reached with Tab' }],
  'components/assistant-code.tsx': [{ token: 'focus:outline-hidden', count: 1, why: 'a heading or line the page sends the keyboard to, never reached with Tab' }],
  'components/settings-assistants.tsx': [{ token: 'focus:outline-hidden', count: 1, why: 'a heading or line the page sends the keyboard to, never reached with Tab' }],
  'components/undo-link.tsx': [{ token: 'focus:outline-hidden', count: 1, why: 'a heading or line the page sends the keyboard to, never reached with Tab' }],
  'components/ui/dialog.tsx': [{ token: 'focus:outline-hidden', count: 1, why: 'a dialog, sheet or popover that takes the keyboard when it opens: the control inside shows it' }],
  'components/ui/alert-dialog.tsx': [{ token: 'focus:outline-hidden', count: 1, why: 'a dialog, sheet or popover that takes the keyboard when it opens: the control inside shows it' }],
  'components/ui/sheet.tsx': [{ token: 'focus:outline-hidden', count: 1, why: 'a dialog, sheet or popover that takes the keyboard when it opens: the control inside shows it' }],
  'components/ui/popover.tsx': [{ token: 'focus:outline-hidden', count: 1, why: 'a dialog, sheet or popover that takes the keyboard when it opens: the control inside shows it' }],
  'components/ui/dropdown-menu.tsx': [
    // The menu's highlighted item has an ink inset ring (design system): the item under the pointer or the arrow keys.
    { token: 'focus:outline-hidden', count: 4, why: 'menu items: the highlighted one has the inset ring' },
    { token: 'focus:ring-2', count: 4, why: 'the menu item inset ring' },
    { token: 'focus:ring-ring', count: 4, why: 'the menu item inset ring' },
    { token: 'focus:ring-inset', count: 4, why: 'the menu item inset ring' },
  ],
  'components/calendar/day-columns.tsx': [{ token: 'focus-visible:border-input-edge', count: 1, why: 'a suggested time shows its dashed edge on focus as on hover, beside the outline (`DayColumns`)' }],
  'components/saved-choices.tsx': [{ token: 'focus-visible:outline-card', count: 1, why: 'the × on an ink chip: the same outline in white, as ink on ink would not show' }],
};

function found(): { path: string; token: string }[] {
  return scanned.flatMap((path) => [...readFileSync(join(web, path), 'utf8').matchAll(OWN_FOCUS)].map((match) => ({ path, token: match[0] })));
}

describe('focus style', () => {
  it('reads the app', () => {
    // A check that reads nothing passes for the wrong reason.
    expect(scanned.length).toBeGreaterThan(150);
    expect(scanned).toContain('components/ui/button.tsx');
    expect(scanned).toContain('components/media-strip.tsx');
  });

  it('finds a focus ring of its own', () => {
    const sample = `className="outline-none focus-visible:ring-2 focus-visible:ring-ring has-[:focus-visible]:ring-2 group-focus-visible/stop:ring-ring focus:ring-inset focus-within:border-foreground focus-visible:outline-offset-[-2px] group-focus-within/tile:flex focus:bg-accent"`;
    expect([...sample.matchAll(OWN_FOCUS)].map((match) => match[0])).toEqual([
      'outline-none',
      'focus-visible:ring-2',
      'focus-visible:ring-ring',
      'has-[:focus-visible]:ring-2',
      'group-focus-visible/stop:ring-ring',
      'focus:ring-inset',
      'focus-within:border-foreground',
    ]);
  });

  it('draws keyboard focus with the page outline only', () => {
    const counts = new Map<string, number>();
    for (const one of found()) counts.set(`${one.path} ${one.token}`, (counts.get(`${one.path} ${one.token}`) ?? 0) + 1);
    const allowed = new Map<string, number>(Object.entries(ALLOWED).flatMap(([path, list]) => list.map((one) => [`${path} ${one.token}`, one.count] as const)));
    const extra = [...counts].filter(([key, count]) => count > (allowed.get(key) ?? 0)).map(([key, count]) => `${key} ×${count}`);
    expect(extra).toEqual([]);
  });

  it('lists only what is still there', () => {
    const counts = new Map<string, number>();
    for (const one of found()) counts.set(`${one.path} ${one.token}`, (counts.get(`${one.path} ${one.token}`) ?? 0) + 1);
    const stale = Object.entries(ALLOWED).flatMap(([path, list]) => list.filter((one) => counts.get(`${path} ${one.token}`) !== one.count).map((one) => `${path} ${one.token}`));
    expect(stale).toEqual([]);
  });
});
