import assert from 'node:assert/strict';
import test from 'node:test';
import { ESLint } from 'eslint';

// Parse virtual web files with the same config as pnpm lint. These examples must fail on the rule, not on TSX syntax.
const eslint = new ESLint();
async function errors(source, filePath) {
  const [result] = await eslint.lintText(source, { filePath });
  return result.messages.map(({ ruleId, severity }) => [ruleId, severity]);
}

test('a component cannot call a hook conditionally', async () => {
  const component = 'function Badge({ active }: { active: boolean }) { if (active) useState(0); return <span />; }';
  assert.deepEqual(await errors(component, 'apps/web/components/badge.tsx'), [['react-hooks/rules-of-hooks', 2]]);
});

test('a web hook needs the values its effect reads, including in tests', async () => {
  const hook = 'function useTitle(title: string) { useEffect(() => { document.title = title; }, []); }';
  const path = 'apps/web/lib/use-title.test.ts';
  assert.deepEqual(await errors(hook, path), [['react-hooks/exhaustive-deps', 2]]);
  assert.deepEqual(await errors(hook.replace('[]', '[title]'), path), []);
});
