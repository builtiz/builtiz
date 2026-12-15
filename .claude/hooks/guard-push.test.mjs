// Tests for guard-push.mjs. CI runs them: node --test .claude/hooks/guard-push.test.mjs
// Each runs the hook as Claude Code does, with the Bash call on stdin, from a folder that is not a repository, so git
// and gh have nothing to answer and only the words of the command decide.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const hook = new URL('./guard-push.mjs', import.meta.url).pathname;
const outside = mkdtempSync(join(tmpdir(), 'guard-push-'));

/** What the hook decides for one command: blocked, asked or let through, with its words. */
function decide(command) {
  const input = JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: outside });
  const result = spawnSync(process.execPath, [hook], { input, encoding: 'utf8' });
  if (result.status === 2) return { decision: 'block', reason: result.stderr };
  assert.equal(result.status, 0, result.stderr);
  if (!result.stdout.trim()) return { decision: 'through' };
  const out = JSON.parse(result.stdout).hookSpecificOutput;
  assert.equal(out.hookEventName, 'PreToolUse');
  return { decision: out.permissionDecision, reason: out.permissionDecisionReason };
}

test('a push to dev or main is blocked, however the destination is written', () => {
  for (const command of [
    'git push origin dev',
    'git push origin HEAD:dev',
    'git push origin HEAD:refs/heads/main',
    'git push -q origin HEAD:heads/dev',
    'git push origin refs/heads/dev',
    'git push origin +HEAD:main',
  ]) {
    assert.equal(decide(command).decision, 'block', command);
  }
});

test('a force push asks first, in every spelling', () => {
  for (const command of [
    'git push --force origin claude/x',
    'git push origin claude/x --force-with-lease',
    'git push -f origin claude/x',
    'git push -q origin -uf claude/x',
    'git push -q origin -fu claude/x',
    'git push -uqf origin claude/x',
    'git push origin claude/x -uf',
    'git push origin +claude/x',
    'git push origin +HEAD:claude/x',
  ]) {
    const { decision, reason } = decide(command);
    assert.equal(decision, 'ask', command);
    assert.match(reason, /force/i, command);
  }
});

test('deleting a branch on GitHub asks first, in every spelling', () => {
  for (const command of [
    'git push origin --delete claude/x',
    'git push -d origin claude/x',
    'git push -qd origin claude/x',
    'git push origin -qd claude/x',
    'git push origin :claude/x',
    'git push --prune origin',
  ]) {
    assert.equal(decide(command).decision, 'ask', command);
  }
});

test('a forced git add asks first, in every spelling', () => {
  for (const command of ['git add -f .env', 'git add -fA .', 'git add -Af .', 'git add . --force', 'git -c core.x=y add -vf x']) {
    const { decision, reason } = decide(command);
    assert.equal(decision, 'ask', command);
    assert.match(reason, /\.gitignore/, command);
  }
});

test('everyday pushes and adds pass without a question', () => {
  for (const command of [
    'git push',
    'git push -u origin claude/fix-perf',
    'git push -q -u origin claude/fix-feed',
    'git push --set-upstream origin claude/forms',
    'git push -n origin HEAD:refs/heads/claude/defer',
    'git add -A',
    'git add apps/web/lib/site-footer.ts docs/PROGRESS.md',
    'git add -- -file-that-starts-with-a-dash',
    'git commit -m "Ask before git push --force"',
  ]) {
    assert.deepEqual(decide(command), { decision: 'through' }, command);
  }
});

test('a gh api call that can write asks first, in every spelling', () => {
  for (const command of [
    'gh api repos/builtiz/builtiz/issues -f title=x',
    'gh api repos/builtiz/builtiz/issues "-fbody=x"',
    'gh api repos/builtiz/builtiz/issues -F count=1',
    'gh api repos/builtiz/builtiz/pulls/1/merge -X PUT',
    'gh api repos/builtiz/builtiz/pulls/1/merge -iXPUT',
    'gh api repos/builtiz/builtiz/issues --input body.json',
    'gh api repos/builtiz/builtiz/issues --raw-field=body=x',
    'gh api --method DELETE repos/builtiz/builtiz/git/refs/heads/claude/x',
  ]) {
    const { decision, reason } = decide(command);
    assert.equal(decision, 'ask', command);
    assert.match(reason, /gh api/, command);
  }
});

test('gh api reads pass without a question', () => {
  for (const command of [
    "gh api 'repos/builtiz/builtiz/pulls?state=open&per_page=100' --jq '.[] | \"#\\(.number) -f\"'",
    'gh api repos/builtiz/builtiz/pulls/1/files --paginate -q .[].filename',
    "gh api repos/builtiz/builtiz/pulls/1 -H 'Accept: application/vnd.github.diff'",
    'gh api repos/builtiz/builtiz/pulls/1 -i',
    'gh api repos/builtiz/builtiz/contents/README.md -qfoo',
  ]) {
    assert.deepEqual(decide(command), { decision: 'through' }, command);
  }
});

test('a wrapper or a full path in front changes nothing', () => {
  for (const [command, decision] of [
    ['timeout 30 gh api repos/builtiz/builtiz/issues "-fx=y"', 'ask'],
    ['timeout -k 5 30 git push origin claude/x -uf', 'ask'],
    ['caffeinate -i git push origin -qd claude/x', 'ask'],
    ['/opt/homebrew/bin/gh api repos/builtiz/builtiz/issues -X POST', 'ask'],
    ['env GIT_TRACE=0 nice -n 5 git add -f .env', 'ask'],
    ['nohup stdbuf -o L /usr/bin/git push origin HEAD:dev', 'block'],
    ['gh "api" repos/builtiz/builtiz/issues -fx=y', 'ask'],
    ['caffeinate -i pnpm test', 'through'],
    ['timeout 60 git push -u origin claude/fix-feed', 'through'],
  ]) {
    assert.equal(decide(command).decision, decision, command);
  }
});

test('a push with a wildcard refspec is blocked: it can land on dev or main', () => {
  for (const command of [
    "git push origin 'refs/heads/zz*:refs/heads/*'",
    'git push origin refs/heads/*:refs/heads/*',
    'git push origin HEAD:refs/heads/d*',
  ]) {
    assert.equal(decide(command).decision, 'block', command);
  }
});

test('a push whose branch is only known when the shell runs asks first', () => {
  for (const command of ['git push origin HEAD:${X:-dev}', 'git push origin $(echo HEAD:dev)', 'git push origin "HEAD:$B"', 'git push origin HEAD:`echo dev`']) {
    const { decision } = decide(command);
    assert.notEqual(decision, 'through', command);
  }
});

test('a commit message read from a file asks first; from stdin or -m it runs', () => {
  for (const command of ['git commit --allow-empty -F apps/api/.env', 'git commit --file=.env', 'git commit -t .env', 'git commit --template .env', 'git commit -aF .env']) {
    assert.equal(decide(command).decision, 'ask', command);
  }
  for (const command of ['git commit -m "fix"', 'git commit -m "-t is a flag"', 'git commit -am "x"', 'git commit -F -', 'git commit --file=-']) {
    assert.equal(decide(command).decision, 'through', command);
  }
});

test('a gh body file the shell names later asks first: a glob or a variable can name a secret', () => {
  for (const command of ['gh pr comment 1 --body-file .e?v', 'gh pr create --draft --title t --body-file=.e*', 'gh pr comment 1 -F "$F"', 'gh issue create -F .en[v]', 'gh issue create -F.e?v', 'gh pr comment 1 --body-file - < .e?v', 'cat .e?v | gh pr comment 1 --body-file -', 'gh pr comment 1 -F /dev/stdin < x']) {
    assert.equal(decide(command).decision, 'ask', command);
  }
  for (const command of ['gh pr comment 1 --body-file /tmp/note.md', 'gh pr create --draft --title t --body-file body.md', "gh pr comment 1 --body-file - <<'EOF'\nhi\nEOF"]) {
    assert.equal(decide(command).decision, 'through', command);
  }
});
