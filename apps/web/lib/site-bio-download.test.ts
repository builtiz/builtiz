import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { profileLimits } from './profile-length';
import { BIO_DESTINATIONS } from './site-bio-destinations';
import { hostPlan } from './site-host';

it.each(['builtiz-bios', 'builtiz-repurpose', 'builtiz-launch-posts'])('serves %s as a static text-only skill download on the site host', (name) => {
  const plan = hostPlan({
    siteHost: 'builtiz.com', appUrl: 'https://app.builtiz.com',
    host: 'builtiz.com', pathname: `/downloads/${name}.zip`, search: '',
  });
  if (plan.kind !== 'rewrite') throw new Error('Expected a public site file');
  const zip = readFileSync(join(__dirname, '../public', plan.path));
  const entry = `${name}/SKILL.md`;
  const skill = readFileSync(join(__dirname, '../skills', entry), 'utf8').replaceAll('\r\n', '\n');
  expect(skill.startsWith(`---\nname: ${name}\ndescription: `)).toBe(true);
  // One stored file repeats its name in the local and central headers. The three fixed headers total 98 bytes. The builder checks every byte.
  expect(zip.length).toBe(98 + 2 * Buffer.byteLength(entry) + Buffer.byteLength(skill));
  expect(zip.includes(entry)).toBe(true);
  expect(zip.includes(skill), 'Run python3 apps/web/scripts/build-bio-skill.py').toBe(true);
});

it('covers each Profile Kit field in the downloadable bio guide without borrowing limits from other networks', () => {
  const skill = readFileSync(join(__dirname, '../skills/builtiz-bios/SKILL.md'), 'utf8');
  const lines = skill.split('\n');
  for (const { id, name, field } of BIO_DESTINATIONS) {
    const prefix = `- ${name} · ${field} — `;
    const rules = lines.filter(line => line.startsWith(prefix));
    expect(rules, name).toHaveLength(1);
    const rule = rules[0]!.slice(prefix.length);
    if (id === 'mastodon' || id === 'threads' || id === 'tiktok') {
      expect(rule).not.toMatch(/\d/);
      expect(rule).toMatch(/editor|server/);
    } else {
      const max = id === 'discord' ? 1024 : profileLimits[id];
      expect(rule.replaceAll(',', '')).toMatch(new RegExp(`\\b${max}\\b`));
    }
    if (id === 'bluesky') expect(rule).toContain('2,560 UTF-8 bytes');
    if (id === 'discord') expect(rule).toContain('text or announcement');
  }
});
