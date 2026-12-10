// Tests for check-pr-body.mjs. CI runs them before the check: node --test scripts/check-pr-body.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { isSiteFile, problems, section } from './check-pr-body.mjs';

const template = readFileSync(new URL('../.github/pull_request_template.md', import.meta.url), 'utf8');
const SITE = ['apps/web/components/site/site-bar.tsx'];
const scope = '**Scope:** the site bar only; the footer comes next.';
const complete = `${scope}

## Preview

https://builtiz-git-site-bar.vercel.app

## Audits

- UX: 3 found, 3 fixed
- Design: 1 found, 1 fixed
- Accessibility: 0 found
`;

test('public-page files are told apart from the rest', () => {
  assert.equal(isSiteFile('apps/web/app/(site)/networks/page.tsx'), true);
  assert.equal(isSiteFile('apps/web/components/site/site-footer.tsx'), true);
  assert.equal(isSiteFile('apps/web/lib/site-networks.ts'), true);
  assert.equal(isSiteFile('apps/web/app/(app)/drafts/page.tsx'), false);
  assert.equal(isSiteFile('apps/web/lib/draft-saver.ts'), false);
  assert.equal(isSiteFile('docs/site-guide.md'), false);
});

test('the template as it stands passes nothing: its hints are comments', () => {
  assert.equal(problems({ body: template, files: [] }).length, 1);
  assert.equal(problems({ body: template, files: SITE }).length, 3);
});

test('a pull request with no public page needs only its scope line', () => {
  assert.deepEqual(problems({ body: scope, files: ['apps/api/src/main.ts'] }), []);
  assert.equal(problems({ body: '**Scope:**', files: [] }).length, 1);
  assert.equal(problems({ body: '**Scope:** <!-- One line -->', files: [] }).length, 1);
});

test('a public-page pull request passes with a preview link and the three counts', () => {
  assert.deepEqual(problems({ body: complete, files: SITE }), []);
});

test('a screenshot counts as a preview, and a claude.ai link does not', () => {
  const picture = complete.replace(/https:\/\/builtiz-git\S+/, '![1280 px](https://github.com/user-attachments/assets/abc)');
  assert.deepEqual(problems({ body: picture, files: SITE }), []);
  const html = complete.replace(/https:\/\/builtiz-git\S+/, '<img width="640" alt="390 px" src="https://github.com/user-attachments/assets/abc">');
  assert.deepEqual(problems({ body: html, files: SITE }), []);
  const session = complete.replace(/https:\/\/builtiz-git\S+/, 'https://claude.ai/code/session_123');
  assert.match(problems({ body: session, files: SITE }).join('\n'), /Preview/);
});

test('each lens needs its own line with a number', () => {
  const noAccessibility = complete.replace('- Accessibility: 0 found\n', '- Accessibility: not run\n');
  const found = problems({ body: noAccessibility, files: SITE });
  assert.equal(found.length, 1);
  assert.match(found[0], /a number for accessibility,/);
});

test('a link to a private claude.ai document fails anywhere in the description', () => {
  assert.match(problems({ body: `${scope}\nSee https://claude.ai/artifact/abc`, files: [] }).join('\n'), /artifact or Project/);
  // The session link the attribution adds is allowed (docs/public-repo.md).
  assert.deepEqual(problems({ body: `${scope}\nhttps://claude.ai/code/session_123`, files: [] }), []);
});

test('a section ends at the next heading of level 1 or 2, not at a level 3 one', () => {
  const text = '## Preview\nfirst\n### Phone\nsecond\n## Audits\nthird';
  assert.equal(section(text, 'Preview'), 'first\n### Phone\nsecond');
  assert.equal(section(text, 'Missing'), null);
});
