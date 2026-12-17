import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Keyboard focus is one look everywhere in the app (docs/design-system.md, "Measured contrast"): the page's own outline
 * from `app/globals.css`, 2 px of ink with a 2 px gap. An outline survives Windows' high-contrast mode, where a ring
 * drawn as a shadow vanishes. So a component never draws a focus ring of its own and never takes the outline away,
 * except in the places listed here, each with its reason. A new one fails this test: use the outline, or add it here
 * with a reason the design system holds. The public pages use the same outline (apps/web/DESIGN.md) and are read too.
 */
const web = join(__dirname, '..');

function files(folder: string): string[] {
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(tsx?|css)$/.test(name) && !name.endsWith('.test.ts') ? [path] : [];
  });
}

const scanned = ['app', 'components', 'lib']
  .flatMap((folder) => files(join(web, folder)))
  .map((path) => relative(web, path));

/**
 * A focus look of its own, read class by class: a ring, inset ring, border, shadow, underline or outline style under any
 * variant that names focus (`focus-visible:ring-2`, `has-[input:focus-visible]:ring-2`, `[&:focus-visible]:ring-2`,
 * `data-[focus-visible]:ring-2`, `focus-visible:!ring-2`, `focus-visible:[box-shadow:…]`), or the outline taken away
 * anywhere (`outline-none`, `outline-hidden`, `outline-0`, `outline-transparent`). Moving the outline in or out
 * (`outline-offset`) keeps the look and is allowed. Also an `outline: 'none'` in a style object, and in a CSS file a
 * rule under `:focus…` that draws a shadow or takes the outline away.
 */
const LOOK = /^-?(?:ring|inset-ring|border|shadow|inset-shadow|underline|decoration|outline(?!-offset))(?:\b|$)|^\[(?:outline|box-shadow|border|text-decoration)/;
// A zero may carry a unit (`0px`, `0rem`); a colour at 0 opacity (`outline-ring/0`) hides it as well as `none` does.
const ZERO = String.raw`0(?:[a-z]+)?`;
// Transparent may be written as a colour (`#0000`); `[all:unset]` takes the outline with everything else.
const CLEAR = String.raw`transparent|#0{3,4}|#0{6}(?:00)?`;
const GONE = new RegExp(
  String.raw`^outline-(?:none|hidden|0|transparent|\[(?:none|(?:length:)?${ZERO}|${CLEAR})\])$` +
    String.raw`|^outline-[\w-]+\/(?:0|\[0%?\])$` +
    String.raw`|^\[outline(?:-style|-width|-color)?:(?:none|${ZERO}|unset|inherit|initial|revert|${CLEAR})(?:_[^\]]*)?\]$` +
    String.raw`|^\[outline:[^\]]*_(?:none|${CLEAR})(?:_[^\]]*)?\]$|^\[all:(?:unset|initial|revert)\]$`,
);

/** A class split into its variants and its utility, at the last `:` outside brackets. */
function parts(token: string): { variants: string; utility: string } {
  let depth = 0;
  let cut = -1;
  for (let at = 0; at < token.length; at++) {
    const char = token[at];
    if (char === '[' || char === '(') depth++;
    else if (char === ']' || char === ')') depth--;
    else if (char === ':' && depth === 0) cut = at;
  }
  return { variants: token.slice(0, Math.max(cut, 0)), utility: token.slice(cut + 1).replace(/^!|!$/g, '') };
}

function ownFocus(text: string, css = false): string[] {
  if (css) {
    const gone = /outline(?:-style|-width)?\s*:\s*(?:none|unset|initial|inherit|revert(?:-layer)?|0(?:[a-z]+)?(?![.\w]))|outline(?:-color)?\s*:[^;]*(?:\b(?:transparent|none)\b|#0{3,4}\b|#0{6}(?:00)?\b)|\ball\s*:\s*(?:unset|initial|revert)|@apply[^;]*\boutline-(?:none|hidden|0)\b/;
    return [...text.matchAll(/([^{};]*)\{([^{}]*)\}/g)]
      .filter((rule) => gone.test(rule[2]!) || (/:focus/.test(rule[1]!) && /(?:box-shadow|border(?:-[a-z]+)*)\s*:(?!\s*none\s*(?:;|$))/.test(rule[2]!)))
      .map((rule) => `${rule[1]!.trim()} { … }`);
  }
  const styles = [...text.matchAll(/\boutline(?:Style|Width|Color)?\s*:\s*(?:['"`](?:none|unset|inherit|0(?:[a-z]+)?|[^'"`]*\btransparent)['"`]|0(?![.\w]))/g)].map((match) => match[0]);
  // Split at spaces, quotes and braces only: brackets may hold `(`, `)` and `,` (`[&:not(:disabled)]:ring-2`).
  const classes = text.split(/[\s"'`{};]+/).map((token) => token.replace(/^[(,]+|[),]+$/g, '')).filter((token) => {
    const { variants, utility } = parts(token);
    if (GONE.test(utility) && !/:$/.test(token)) return true;
    return /focus/i.test(variants) && LOOK.test(utility);
  });
  return [...classes, ...styles];
}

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
  'components/approvals.tsx': [{ token: 'focus:outline-hidden', count: 2, why: 'the Ready card heading and the empty screen: the page sends the keyboard there, never reached with Tab' }],
  'components/assistant-allow.tsx': [{ token: '[&_h1]:focus:outline-hidden', count: 1, why: 'a heading or line the page sends the keyboard to, never reached with Tab' }],
  'components/assistant-code.tsx': [{ token: '[&_h1]:focus:outline-hidden', count: 1, why: 'a heading or line the page sends the keyboard to, never reached with Tab' }],
  'components/settings-assistants.tsx': [{ token: 'focus:outline-hidden', count: 1, why: 'a heading or line the page sends the keyboard to, never reached with Tab' }],
  'components/undo-link.tsx': [{ token: '[&_h1]:focus:outline-hidden', count: 1, why: 'a heading or line the page sends the keyboard to, never reached with Tab' }],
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
  'components/site/demo.tsx': [{ token: 'focus:outline-hidden', count: 1, why: 'the demo\'s words: its box draws the outline (`outline-within`)' }],
  'components/site/choice-of-two.tsx': [{ token: 'has-focus-visible:outline-2', count: 1, why: 'the page outline drawn on the label round its hidden radio, as the radio itself cannot show it' }],
  'components/site/copy-text.tsx': [{ token: 'focus-visible:outline-card', count: 1, why: 'the Copy button inside an ink command strip needs the page outline in white' }],
  'app/(site)/site/networks/[network]/page.tsx': [{ token: 'focus-visible:outline-card', count: 1, why: 'the tool link inside the ink Post limits panel needs the page outline in white' }],
  'components/saved-choices.tsx': [{ token: 'focus-visible:outline-card', count: 1, why: 'the × on an ink chip: the same outline in white, as ink on ink would not show' }],
};

function found(): { path: string; token: string }[] {
  return scanned.flatMap((path) => ownFocus(readFileSync(join(web, path), 'utf8'), path.endsWith('.css')).map((token) => ({ path, token })));
}

describe('focus style', () => {
  it('keeps the page outline itself, which every control relies on', () => {
    // Without this, deleting the outline from globals.css left every check here green (review of #219).
    const css = readFileSync(join(web, 'app/globals.css'), 'utf8');
    // The rule for every element (`:focus-visible` alone, not under another selector), in a colour that shows.
    expect(css).toMatch(/(?:^|[{}])\s*:focus-visible\s*\{\s*outline:\s*2px solid var\(--ring\);\s*outline-offset:\s*2px;\s*\}/);
    expect(css).toMatch(/--ring:\s*#1b1d22;/);
    expect(css).toMatch(/@utility outline-within\s*\{\s*&:has\(:is\(input, textarea\):focus-visible\)\s*\{\s*outline:\s*2px solid var\(--ring\);\s*outline-offset:\s*2px;/);
  });

  it('reads the app', () => {
    // A check that reads nothing passes for the wrong reason.
    expect(scanned.length).toBeGreaterThan(150);
    expect(scanned).toContain('components/ui/button.tsx');
    expect(scanned).toContain('components/media-strip.tsx');
  });

  it('finds a focus ring of its own', () => {
    const sample = `className="outline-none focus-visible:ring-2 focus-visible:ring-ring has-[:focus-visible]:ring-2 group-focus-visible/stop:ring-ring focus:ring-inset focus-within:border-foreground focus-visible:outline-offset-[-2px] group-focus-within/tile:flex focus:bg-accent"`;
    expect(ownFocus(sample)).toEqual([
      'outline-none',
      'focus-visible:ring-2',
      'focus-visible:ring-ring',
      'has-[:focus-visible]:ring-2',
      'group-focus-visible/stop:ring-ring',
      'focus:ring-inset',
      'focus-within:border-foreground',
    ]);
  });

  it('finds the other ways of writing one, and leaves alone what is not a focus look', () => {
    // Each of these got past the first version of this test (review of T6).
    const sample = `className="[&:focus-visible]:ring-2 has-[input:focus-visible]:ring-2 group-has-[:focus-visible]:ring-2 data-[focus-visible]:ring-2 focus-visible:[outline:none] focus-visible:[box-shadow:0_0_0_2px_red] focus-visible:!ring-2 focus-visible:inset-ring-2 focus-visible:[&>span]:ring-2 outline-0 outline-transparent [&_h1]:focus:outline-hidden" style={{ outline: 'none' }}`;
    expect(ownFocus(sample)).toEqual([
      '[&:focus-visible]:ring-2',
      'has-[input:focus-visible]:ring-2',
      'group-has-[:focus-visible]:ring-2',
      'data-[focus-visible]:ring-2',
      'focus-visible:[outline:none]',
      'focus-visible:[box-shadow:0_0_0_2px_red]',
      'focus-visible:!ring-2',
      'focus-visible:inset-ring-2',
      'focus-visible:[&>span]:ring-2',
      'outline-0',
      'outline-transparent',
      '[&_h1]:focus:outline-hidden',
      "outline: 'none'",
    ]);
    expect(ownFocus('className="focus-visible:-outline-offset-2 focus:bg-accent hover:ring-2 ring-1 border focus-within:flex outline-within"')).toEqual([]);
    expect(ownFocus('.a:focus-visible { box-shadow: 0 0 0 2px red; } .b:focus { outline: none; } :focus-visible { outline: 2px solid var(--ring); }', true)).toEqual(['.a:focus-visible { … }', '.b:focus { … }']);
    // Taking a library's ring away so the page's outline shows is not a look of its own.
    expect(ownFocus('.m:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; box-shadow: none; }', true)).toEqual([]);
    expect(ownFocus('.n:focus-visible { box-shadow: none, 0 0 0 2px red; }', true)).toEqual(['.n:focus-visible { … }']);
    // Second review: brackets holding parentheses or commas, arbitrary outlines with no focus variant, and CSS that
    // takes the outline away outside a :focus rule, or that only looks like it does.
    expect(ownFocus('className={cn("[&:not(:disabled)]:focus-visible:ring-2", "[&:is(:focus-visible,:hover)]:ring-2", "[outline:none] outline-[0px]")} style={{ outline: 0 }}')).toEqual([
      '[&:not(:disabled)]:focus-visible:ring-2',
      '[&:is(:focus-visible,:hover)]:ring-2',
      '[outline:none]',
      'outline-[0px]',
      'outline: 0',
    ]);
    expect(ownFocus('button { outline: none; } .c { @apply outline-none; } .d { outline-width: 0; } .e { outline: 2px solid transparent; }', true)).toHaveLength(4);
    expect(ownFocus('.y:focus { outline: 0.125rem solid red; } * { @apply border-border outline-ring/50; }', true)).toEqual([]);
    // Third review: zeros with a unit, arbitrary values and widths, a colour at 0 opacity, and CSS that unsets it.
    expect(ownFocus('className="outline-[none] [outline-width:0] [outline:0px] outline-[0rem] outline-ring/0 outline-ring/50 outline-2" style={{ outlineWidth: 0, outline: "0px" }}')).toEqual([
      'outline-[none]',
      '[outline-width:0]',
      '[outline:0px]',
      'outline-[0rem]',
      'outline-ring/0',
      'outlineWidth: 0',
      'outline: "0px"',
    ]);
    expect(ownFocus('.x:focus-visible { outline: 0px } .z { outline: unset; }', true)).toEqual(['.x:focus-visible { … }', '.z { … }']);
    // Fourth review: transparent as a colour, a percent, a length type, unset, a transparent shorthand, all: unset.
    expect(ownFocus('className="outline-[#0000] outline-ring/[0%] outline-[length:0px] [outline:unset] [outline:2px_solid_transparent] [all:unset] outline-[3px] outline-ring/50" style={{ outline: \'unset\', outlineColor: \'transparent\', outline: \'2px solid transparent\' }}')).toEqual([
      'outline-[#0000]',
      'outline-ring/[0%]',
      'outline-[length:0px]',
      '[outline:unset]',
      '[outline:2px_solid_transparent]',
      '[all:unset]',
      "outline: 'unset'",
      "outlineColor: 'transparent'",
      "outline: '2px solid transparent'",
    ]);
    expect(
      ownFocus('.a { all: unset; } .b { outline: 2px none; } .c { outline: inherit; } .d { @apply outline-0; } .e { outline-color: #0000; } .f:focus-visible { border-color: red; } .g { outline: 2px solid red; }', true),
    ).toEqual(['.a { … }', '.b { … }', '.c { … }', '.d { … }', '.e { … }', '.f:focus-visible { … }']);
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
