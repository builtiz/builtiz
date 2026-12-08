import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The brand's colours, decided 7 Dec 2026 (direction D): the main action is signal orange, links are its darker
 * shade, and the old Airy blue is gone from the app and the public pages alike.
 */
const web = join(__dirname, '..');
const FOLDERS = ['app', 'components', 'lib'];
const OLD_BLUE = /#2563eb|#1d4ed8|\b37[\s,]+99[\s,]+235\b/i;

function files(folder: string): string[] {
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(tsx?|css|svg)$/.test(name) && !name.endsWith('.test.ts') ? [path] : [];
  });
}


describe('brand colours', () => {
  it('never uses the old blue', () => {
    const found = FOLDERS.flatMap((folder) => files(join(web, folder)))
      .filter((path) => OLD_BLUE.test(readFileSync(path, 'utf8')))
      .map((path) => relative(web, path));
    expect(found).toEqual([]);
  });

  it('keeps the main action orange with black text, links dark orange, and focus in ink', () => {
    const css = readFileSync(join(web, 'app', 'globals.css'), 'utf8');
    expect(css).toMatch(/--primary: #ff4f00;/);
    expect(css).toMatch(/--primary-foreground: #111111;/);
    expect(css).toMatch(/--link: #c23800;/);
    expect(css).toMatch(/--ring: #1b1d22;/);
  });

  it('draws the orange only through the main button', () => {
    // A link is \`text-link\`; choosing and focus are ink. Only the base components that draw the main action may name
    // \`primary\`: the Button and the Badge variants, cn-config, which teaches \`cn\` the token names, and the wordmark,
    // whose two dots are the brand's own orange.
    const ALLOWED = new Set(['components/ui/button.tsx', 'components/ui/badge.tsx', 'lib/cn-config.ts', 'components/wordmark.tsx']);
    // A class (`bg-primary`), the variable (`var(--primary)`) or the theme's name for it (`--color-primary`).
    const PRIMARY = /\b[\w:[\]=/-]*-primary\b|var\(\s*--(?:color-)?primary\s*\)|--color-primary\b/;
    const found = FOLDERS.flatMap((folder) => files(join(web, folder)))
      .filter((path) => /\.tsx?$/.test(path) && PRIMARY.test(readFileSync(path, 'utf8')))
      .map((path) => relative(web, path))
      .filter((path) => !ALLOWED.has(path));
    expect(found).toEqual([]);
  });

  it('names the orange in CSS only where globals.css defines it, and for the caret, selection and main button\'s shadow', () => {
    // Every CSS file in the app, not only globals.css: a sheet added later is read too.
    const sheets = FOLDERS.flatMap((folder) => files(join(web, folder))).filter((path) => path.endsWith('.css'));
    expect(sheets.map((path) => relative(web, path))).toContain('app/globals.css');
    // The declarations of globals.css allowed to name it; none of another sheet is.
    const ALLOWED_DECLARATIONS = [/^--primary:/, /^--primary-foreground:/, /^--color-primary:/, /^--color-primary-foreground:/, /^--shadow-main:/, /^caret-color:/, /^background: color-mix\(in oklch, var\(--primary\) 22%, transparent\);$/];
    const found: string[] = [];
    for (const path of sheets) {
      const own = relative(web, path) === 'app/globals.css';
      for (const line of readFileSync(path, 'utf8').split('\n')) {
        const declaration = line.trim();
        if (!/--primary\b|--color-primary\b|\bprimary\b/.test(declaration) || declaration.startsWith('/*')) continue;
        if (own && ALLOWED_DECLARATIONS.some((allowed) => allowed.test(declaration))) continue;
        found.push(`${relative(web, path)}: ${declaration}`);
      }
    }
    expect(found).toEqual([]);
  });

  it('catches the orange however it is named', () => {
    const PRIMARY = /\b[\w:[\]=/-]*-primary\b|var\(\s*--(?:color-)?primary\s*\)|--color-primary\b/;
    for (const text of ['bg-primary', 'hover:text-primary', "style={{ background: 'var(--primary)' }}", 'var(--color-primary)', "['--color-primary']"]) expect(PRIMARY.test(text)).toBe(true);
    expect(PRIMARY.test('text-link')).toBe(false);
  });

  it('underlines a link in text at rest, not only on hover (WCAG 1.4.1)', () => {
    // Every string that colours a link (`text-link`), wherever it is written: a className, cn(), or a constant such as
    // sign-in's `quietLink`. The base Button and Badge `link` variants are left out: they draw a button standing alone
    // ("All", "None"), never a link inside a line of text.
    const found = FOLDERS.flatMap((folder) => files(join(web, folder)))
      .filter((path) => /\.tsx?$/.test(path) && !path.includes(join('components', 'ui')) && !path.endsWith('brand-colours.test.ts'))
      .flatMap((path) => (readFileSync(path, 'utf8').match(/'[^'\n]*'|"[^"\n]*"|`[^`]*`/g) ?? []).map((text) => ({ path, text })))
      .filter(({ text }) => /(^|[\s'"`])text-link\b/.test(text) && /hover:underline\b/.test(text) && !/(^|[\s'"`])underline([\s'"`]|$)/.test(text))
      .map(({ path, text }) => `${relative(web, path)}: ${text}`);
    expect(found).toEqual([]);
  });

  it('never uses the brand orange for a post state', () => {
    const css = readFileSync(join(web, 'app', 'globals.css'), 'utf8');
    const states = css.match(/--(posted|scheduled|needs-you|not-posted)[\w-]*: #[0-9a-f]{6};/gi) ?? [];
    expect(states.length).toBeGreaterThan(0);
    for (const line of states) expect(line.toLowerCase()).not.toMatch(/#ff4f00|#c23800/);
  });
});
