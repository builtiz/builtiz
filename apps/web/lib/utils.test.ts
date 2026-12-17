import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TABLES_FILE, tablesSource } from '../scripts/cn-tables.mjs';
import { CN_EXTENSION, TEXT_SIZES } from './cn-config';
import { cn } from './utils';

const webRoot = join(import.meta.dirname, '..');

describe('cn and the named text sizes', () => {
  it('keeps a size when a text colour follows it', () => {
    expect(cn('text-body font-normal', 'bg-primary text-primary-foreground')).toBe('text-body font-normal bg-primary text-primary-foreground');
    expect(cn('text-title', 'text-muted-foreground')).toBe('text-title text-muted-foreground');
  });

  it('lets a later size win over an earlier one', () => {
    expect(cn('text-body', 'text-lead')).toBe('text-lead');
    expect(cn('text-body', 'text-xs')).toBe('text-xs');
    expect(cn('text-hero-phone', 'sm:text-hero', 'text-display')).toBe('sm:text-hero text-display');
  });

  it('keeps a line height written before a named size (Tailwind 4 sets both)', () => {
    expect(cn('font-heading text-base leading-none', 'text-title font-bold')).toBe('font-heading leading-none text-title font-bold');
    expect(cn('leading-7', 'text-body')).toBe('leading-7 text-body');
  });

  it('lets a later colour win over an earlier one', () => {
    expect(cn('text-body text-foreground', 'text-primary')).toBe('text-body text-primary');
  });

  it('knows every size named in globals.css', () => {
    const css = readFileSync(join(webRoot, 'app/globals.css'), 'utf8');
    const named = [...css.matchAll(/^\s*--text-([a-z0-9-]+):/gm)]
      .map((m) => {
        const name = m[1];
        if (name === undefined) throw new Error(`no size name captured in ${m[0]}`);
        return name;
      })
      .filter((name) => !name.includes('--'));
    expect([...new Set(named)].sort()).toEqual([...TEXT_SIZES].sort());
  });

  it('ships tables compiled from cn-config.ts (pnpm --filter @builtiz/web cn-tables)', () => {
    expect(readFileSync(TABLES_FILE, 'utf8')).toBe(tablesSource(CN_EXTENSION));
  });

  it('is the only cn the app imports', () => {
    const direct: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        if (entry === 'node_modules' || entry.startsWith('.')) continue;
        const path = join(dir, entry);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.tsx?$/.test(entry) && !path.endsWith(join('lib', 'utils.ts')) && !path.endsWith('.generated.ts') && /from ['"]cn['"]/.test(readFileSync(path, 'utf8'))) direct.push(path.slice(webRoot.length + 1));
      }
    };
    for (const dir of ['app', 'components', 'lib']) walk(join(webRoot, dir));
    expect(direct).toEqual([]);
  });
});
