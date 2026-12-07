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
    const found = FOLDERS.flatMap((folder) => files(join(web, folder)))
      .filter((path) => /\.tsx?$/.test(path) && /\b[\w:[\]=/-]*-primary\b/.test(readFileSync(path, 'utf8')))
      .map((path) => relative(web, path))
      .filter((path) => !ALLOWED.has(path));
    expect(found).toEqual([]);
  });

  it('never uses the brand orange for a post state', () => {
    const css = readFileSync(join(web, 'app', 'globals.css'), 'utf8');
    const states = css.match(/--(posted|scheduled|needs-you|not-posted)[\w-]*: #[0-9a-f]{6};/gi) ?? [];
    expect(states.length).toBeGreaterThan(0);
    for (const line of states) expect(line.toLowerCase()).not.toMatch(/#ff4f00|#c23800/);
  });
});
