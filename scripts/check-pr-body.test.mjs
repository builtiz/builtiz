// Tests for check-pr-body.mjs. CI runs them before the check: node --test scripts/check-pr-body.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { isSiteFile, problems, readable, section } from './check-pr-body.mjs';
import { withoutNames } from './check-names.mjs';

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
const withPreview = (link) => complete.replace('https://builtiz-git-site-bar.vercel.app', link);
const withAudits = (lines) => complete.replace(/## Audits[\s\S]*$/, `## Audits\n\n${lines}\n`);

test('public-page files are told apart from the rest, and their tests are not one', () => {
  assert.equal(isSiteFile('apps/web/app/(site)/networks/page.tsx'), true);
  assert.equal(isSiteFile('apps/web/components/site/site-footer.tsx'), true);
  assert.equal(isSiteFile('apps/web/lib/site-networks.ts'), true);
  assert.equal(isSiteFile('apps/web/lib/site-networks.test.ts'), false);
  assert.equal(isSiteFile('apps/web/app/(app)/drafts/page.tsx'), false);
  assert.equal(isSiteFile('apps/web/lib/draft-saver.ts'), false);
  assert.equal(isSiteFile('docs/site-guide.md'), false);
  assert.equal(isSiteFile('apps/web/public/site/networks/bluesky.png'), true);
  assert.equal(isSiteFile('apps/web/site-pictures/home.html'), true);
  assert.equal(isSiteFile('apps/web/app/(site)/site/robots.txt/route.ts'), false);
  assert.equal(isSiteFile('apps/web/app/(site)/site/sitemap.xml/route.ts'), false);
});

test('the template as it stands passes nothing: its hints are comments', () => {
  assert.equal(problems({ body: template, files: [] }).length, 1);
  assert.equal(problems({ body: template, files: SITE }).length, 3);
});

test('a pull request with no public page needs only its scope line', () => {
  assert.deepEqual(problems({ body: scope, files: ['apps/api/src/main.ts'] }), []);
  assert.deepEqual(problems({ body: '- **Scope**: the API only', files: [] }), []);
  assert.equal(problems({ body: '**Scope:**', files: [] }).length, 1);
  assert.equal(problems({ body: '**Scope:** <!-- One line -->', files: [] }).length, 1);
  assert.equal(problems({ body: '```\n**Scope:** in a code block\n```', files: [] }).length, 1);
  assert.equal(problems({ body: '<!-- never closed\n**Scope:** hidden on GitHub', files: [] }).length, 1);
  // A comment marker inside code hides nothing on GitHub.
  assert.deepEqual(problems({ body: 'Hints are `<!--` comments.\n\n**Scope:** x', files: [] }), []);
  assert.deepEqual(problems({ body: '```html\n<!-- unclosed\n```\n\n**Scope:** x', files: [] }), []);
  // A fence closes only on its own marker.
  assert.equal(problems({ body: '```\n~~~\n**Scope:** still in code\n```', files: [] }).length, 1);
});

test('a public-page pull request passes with a preview link and the three counts', () => {
  assert.deepEqual(problems({ body: complete, files: SITE }), []);
  assert.deepEqual(problems({ body: withAudits('| Lens | Found |\n|---|---|\n| UX | 3 |\n| Design | 1 |\n| a11y | 0 |'), files: SITE }), []);
  assert.deepEqual(problems({ body: withAudits('- **UX:** 2 found\n- **Design:** 0\n- **Accessibility:** 1 found, 1 fixed'), files: SITE }), []);
});

test('an uploaded screenshot counts as a preview; claude.ai and localhost do not', () => {
  assert.deepEqual(problems({ body: withPreview('![1280 px](https://github.com/user-attachments/assets/abc)'), files: SITE }), []);
  assert.deepEqual(problems({ body: withPreview('<img width="640" alt="390 px" src="https://github.com/user-attachments/assets/abc">'), files: SITE }), []);
  assert.match(problems({ body: withPreview('https://claude.ai/code/session_123'), files: SITE }).join('\n'), /Preview/);
  for (const local of ['http://localhost:3000/networks', 'http://192.168.1.5:3000', 'http://10.0.0.4', 'http://[::1]:3000', 'http://127.0.0.2:3000', 'http://user@localhost:3000', 'http://my-mac.local:3000']) {
    assert.match(problems({ body: withPreview(local), files: SITE }).join('\n'), /Preview/, local);
  }
  assert.deepEqual(problems({ body: withPreview('HTTPS://builtiz-git-site-bar.vercel.app'), files: SITE }), []);
});

test('a heading inside fenced code does not end the preview', () => {
  const fenced = withPreview('```bash\n# open it\npnpm dev\n```\n\nhttps://builtiz-git-site-bar.vercel.app');
  assert.deepEqual(problems({ body: fenced, files: SITE }), []);
});

test('each lens needs its own line that starts with the lens and gives a number', () => {
  const noAccessibility = problems({ body: complete.replace('- Accessibility: 0 found\n', '- Accessibility: not run\n'), files: SITE });
  assert.equal(noAccessibility.length, 1);
  assert.match(noAccessibility[0], /for accessibility,/);
  const oneSentence = problems({ body: withAudits('UX, design and accessibility audits not run, see pull request 12'), files: SITE });
  assert.match(oneSentence.join('\n'), /for UX, design, accessibility,/);
  const noCounts = problems({ body: withAudits('- UX: not run (1280 px only)\n- Design: 0\n- a11y: skipped, WCAG 2.2'), files: SITE });
  assert.match(noCounts.join('\n'), /for UX, accessibility,/);
});

test('a claude.ai link other than a session link fails anywhere in the title or the description', () => {
  for (const link of [
    'https://claude.ai/artifact/abc',
    'https://claude.ai/code/artifact/abc',
    'https://claude.ai/public/artifacts/abc',
    'https://claude.ai/project/abc',
    'https://claude.ai/chat/abc',
    'https://claude.ai/share/abc',
  ]) {
    assert.match(problems({ body: `${scope}\nSee ${link}`, files: [] }).join('\n'), /No claude\.ai link/, link);
  }
  assert.match(problems({ body: scope, title: 'See https://claude.ai/artifact/abc', files: [] }).join('\n'), /No claude\.ai link/);
  assert.match(problems({ body: `${scope}\nhttps://claude.ai:443/artifact/abc`, files: [] }).join('\n'), /No claude\.ai link/);
  // The session link the attribution adds, claude.ai itself and the bare claude.ai/code are allowed
  // (docs/public-repo.md), with any punctuation or markup around them.
  for (const allowed of [
    'https://claude.ai/code/session_123',
    'https://claude.ai/code/session_123.',
    'the session (https://claude.ai/code/session_123), then',
    '`https://claude.ai/code/session_123`;',
    '**https://claude.ai/code/session_123**:',
    '[Claude Code](https://claude.ai/code)',
    'visit claude.ai/ today',
  ]) {
    assert.deepEqual(problems({ body: `${scope}\n${allowed}`, files: [] }), [], allowed);
  }
});

test("the founder's name fails in the title and in the description, comments included", () => {
  // Stand-in words: the real ones are in no file (docs/public-repo.md).
  const names = ['Zorbulan', 'Quettle'];
  for (const name of names) {
    assert.match(problems({ body: scope, title: `Fix from ${name}`, files: [], names }).join('\n'), /No personal name/);
    assert.match(problems({ body: `${scope}\n<!-- ${name.toUpperCase()} -->`, files: [], names }).join('\n'), /No personal name/);
  }
  assert.deepEqual(problems({ body: `${scope}\nZorbulan`, files: [], names: [] }), []);
});

test('a section ends at the next heading of level 1 or 2, not at a level 3 one', () => {
  const text = '## Preview\nfirst\n### Phone\nsecond\n  ## Audits\nthird';
  assert.equal(section(text, 'Preview'), 'first\n### Phone\nsecond');
  assert.equal(section(text, 'Missing'), null);
  assert.equal(readable('a\r\n<!-- b -->c\n```\nd\n```\ne'), 'a\nc\ne');
});

test("Dependabot's pull request needs no scope line; a person's still does", () => {
  const body = 'Bumps the minor-and-patch group with 3 updates.';
  assert.deepEqual(problems({ body, title: 'Bump the minor-and-patch group with 3 updates', author: 'dependabot[bot]' }), []);
  assert.equal(problems({ body, title: 'Bump x', author: 'someone' }).length, 1);
  assert.equal(problems({ body, title: 'Bump x' }).length, 1);
  // A name close to it is a person.
  assert.equal(problems({ body, title: 'Bump x', author: 'dependabot' }).length, 1);
});

test("Dependabot's pull request is still read for private links and names, and for public-page files", () => {
  const author = 'dependabot[bot]';
  assert.equal(problems({ body: 'See https://claude.ai/artifact/abc', author }).length, 1);
  assert.equal(problems({ body: 'By Blocked Person', names: ['blocked person'], author }).length, 1);
  assert.equal(problems({ body: 'Bumps x.', files: ['apps/web/app/(site)/page.tsx'], author }).length, 2);
});

test('with no blocked names: skipped locally, a warning for a fork or Dependabot, a failure anywhere else in CI', () => {
  assert.equal(withoutNames({ inCi: false, env: {} }), 'skip');
  assert.equal(withoutNames({ inCi: true, env: {} }), 'fail');
  assert.equal(withoutNames({ inCi: true, env: { PR_FROM_FORK: 'true' } }), 'warn');
  assert.equal(withoutNames({ inCi: true, env: { PR_AUTHOR: 'dependabot[bot]' } }), 'warn');
  assert.equal(withoutNames({ inCi: true, env: { PR_FROM_FORK: 'false', PR_AUTHOR: 'someone' } }), 'fail');
  assert.equal(withoutNames({ inCi: true, env: { PR_AUTHOR: 'dependabot' } }), 'fail');
});
