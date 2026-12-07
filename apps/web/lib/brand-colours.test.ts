import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The brand's colours, decided 7 Dec 2026 (direction D): the main action is signal orange, links are its darker
 * shade, and the old Airy blue is gone. The blue may stay only inside the site pin in app/globals.css, until the
 * public pages are restyled; then that block goes and no blue is allowed anywhere.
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

/** A file's text without the site pin, the one place the old blue may stay for now. */
function withoutSitePin(path: string): string {
  const text = readFileSync(path, 'utf8');
  return text.replace(/\/\* site-pin:start[\s\S]*?\/\* site-pin:end \*\//, '');
}

describe('brand colours', () => {
  it('uses the old blue only inside the site pin', () => {
    const found = FOLDERS.flatMap((folder) => files(join(web, folder)))
      .filter((path) => OLD_BLUE.test(withoutSitePin(path)))
      .map((path) => relative(web, path));
    expect(found).toEqual([]);
  });

  it('keeps the main action orange with black text, links dark orange, and focus in ink', () => {
    const css = withoutSitePin(join(web, 'app', 'globals.css'));
    expect(css).toMatch(/--primary: #ff4f00;/);
    expect(css).toMatch(/--primary-foreground: #111111;/);
    expect(css).toMatch(/--link: #c23800;/);
    expect(css).toMatch(/--ring: #1b1d22;/);
  });

  it('never uses the brand orange for a post state', () => {
    const css = withoutSitePin(join(web, 'app', 'globals.css'));
    const states = css.match(/--(posted|scheduled|needs-you|not-posted)[\w-]*: #[0-9a-f]{6};/gi) ?? [];
    expect(states.length).toBeGreaterThan(0);
    for (const line of states) expect(line.toLowerCase()).not.toMatch(/#ff4f00|#c23800/);
  });
});
