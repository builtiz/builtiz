import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { hostPlan } from './site-host';

it.each(['builtiz-bios', 'builtiz-repurpose'])('serves %s as a static text-only skill download on the site host', (name) => {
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
