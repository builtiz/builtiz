#!/usr/bin/env node
// A PreToolUse hook on Bash (.claude/settings.json). Before a `git push`, it checks three rules that sessions here
// have broken, or nearly broken, and blocks the push with the reason (exit code 2, the reason on stderr):
//   1. Nobody pushes to dev or main directly (CLAUDE.md, "Branches and deploys").
//   2. Every commit carries a GitHub noreply address, never a personal one (docs/public-repo.md, "Commit address").
//   3. Work already in a merged or closed pull request takes no more pushes: late work goes on a fresh branch.
// It also asks the person first (a permission prompt, even where .claude/settings.json allows the command) before a
// push that forces, deletes or prunes a branch on GitHub, and before a `git add` that forces in files .gitignore keeps
// out, such as .env, and before a `gh api` call with a method or fields, which can change or delete things on GitHub.
// The rules in settings.json match text, so they miss these inside bundled or quoted flags (`-uf`, `"-fbody=x"`).
// It runs on every Bash call (about 30 ms) and reads past wrappers (`timeout`, `caffeinate`, `env`, `nice` …) and full
// paths (`/usr/bin/git`).
// It judges only what it can read. When git or gh cannot answer (no repository, no network), or a name is only known
// when the shell runs (`"$BRANCH"`), it lets the push through. A push inside `sh -c "…"` or a script is not seen.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const PROTECTED = new Set(['dev', 'main']);
const NOREPLY = /@users\.noreply\.github\.com$|^noreply@github\.com$/;
const VALUE_OPTIONS = new Set(['-o', '--push-option', '--repo', '--receive-pack', '--exec']);
const KEYWORDS = new Set(['if', 'then', 'elif', 'else', 'do', 'while', 'until', '!', '{', 'time', 'command', 'exec']);
const MAKES_COMMITS = new Set(['commit', 'merge', 'cherry-pick', 'rebase', 'revert', 'am', 'pull']);
const CREATE_FLAGS = new Set(['-c', '-C', '-b', '-B', '--create', '--force-create']);
const asks = [];

/** Whether a word is a bundle of short options (`-uf`) that holds the letter. */
const shortHas = (arg, letter) => /^-[A-Za-z0-9]+$/.test(arg) && arg.includes(letter);

/** Whether `gh api` words set a method or fields. Of its short flags only -i takes no value, so a bundle is read up to
 * the first flag that takes one (`-iXPUT` sets a method; `-qfoo` is a query). */
function ghApiWrites(args) {
  for (const arg of args) {
    if (arg === '--') return false;
    if (/^--(method|field|raw-field|input)(=|$)/.test(arg)) return true;
    const short = /^-([A-Za-z]+)/.exec(arg);
    for (const letter of short ? short[1] : '') {
      if ('fFX'.includes(letter)) return true;
      if (letter !== 'i') break;
    }
  }
  return false;
}

/**
 * The command a wrapper runs (`timeout 30 git push …`, `caffeinate -i …`, `env X=1 nice -n 5 …`), with the program
 * named by its last path part, so `/usr/bin/git` reads as `git`.
 */
function unwrap(words) {
  let w = words;
  const takesValue = { env: ['-u'], timeout: ['-s', '-k'], nice: ['-n'], stdbuf: ['-i', '-o', '-e'], caffeinate: ['-t', '-w'] };
  for (;;) {
    const head = (w[0] ?? '').split('/').pop();
    if (!['env', 'timeout', 'nice', 'stdbuf', 'caffeinate', 'nohup', 'command', 'builtin', 'noglob', 'time', 'exec'].includes(head)) break;
    let k = 1;
    while (w[k] !== undefined && (w[k].startsWith('-') || (head === 'env' && /^[A-Za-z_][A-Za-z0-9_]*=/.test(w[k])))) {
      k += takesValue[head]?.includes(w[k]) ? 2 : 1;
    }
    if (head === 'timeout') k++;
    w = w.slice(k);
  }
  return w.length ? [w[0].split('/').pop(), ...w.slice(1)] : w;
}

/** A destination as git reads it on GitHub: `refs/heads/dev` and `heads/dev` both name dev. */
const branchName = (ref) => ref.replace(/^refs\//, '').replace(/^heads\//, '');

/** Runs a command and returns its output, or null when it fails or takes over 10 seconds. */
function run(cmd, args, cwd) {
  try {
    return execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000 }).trim();
  } catch {
    return null;
  }
}

/**
 * Splits a shell command into simple commands, each a list of words, close to how a shell reads it: quoted text,
 * `$(…)` and backticks stay inside one word; a backslash-newline joins two lines; heredoc bodies are skipped; and
 * redirections (`2>&1`, `> file`) are dropped. Words are only matched here, never run.
 */
function commands(text) {
  const out = [];
  let words = [];
  let word = null;
  let dropNext = false;
  let heredocs = [];
  const endWord = () => {
    if (word !== null) {
      if (dropNext) dropNext = false;
      else words.push(word);
    }
    word = null;
  };
  const endCommand = () => {
    endWord();
    if (words.length) out.push(words);
    words = [];
  };
  const add = (s) => {
    word = (word ?? '') + s;
  };
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const next = text[i + 1];
    if (c === '\\') {
      if (next !== '\n') add(next ?? '');
      i += 2;
    } else if (c === "'" || c === '`') {
      const end = text.indexOf(c, i + 1);
      const stop = end === -1 ? text.length : end;
      add(c === '`' ? text.slice(i, stop + 1) : text.slice(i + 1, stop));
      i = stop + 1;
    } else if (c === '"') {
      let j = i + 1;
      let s = '';
      while (j < text.length && text[j] !== '"') {
        if (text[j] === '\\' && j + 1 < text.length) {
          s += text[j + 1];
          j += 2;
        } else s += text[j++];
      }
      add(s);
      i = j + 1;
    } else if (c === '$' && next === '(') {
      let depth = 0;
      let j = i + 1;
      for (; j < text.length; j++) {
        if (text[j] === '(') depth++;
        else if (text[j] === ')' && --depth === 0) break;
      }
      add(text.slice(i, j + 1));
      i = j + 1;
    } else if (c === '<' && next === '<' && text[i + 2] !== '<') {
      // A heredoc: its body starts on the next line and is skipped there.
      let j = i + 2;
      const strip = text[j] === '-';
      if (strip) j++;
      while (text[j] === ' ' || text[j] === '\t') j++;
      let delim = '';
      for (; j < text.length && !/[\s;&|<>()]/.test(text[j]); j++) if (!`"'\\`.includes(text[j])) delim += text[j];
      if (delim) heredocs.push({ delim, strip });
      endWord();
      i = j;
    } else if (c === '>' || c === '<') {
      // A redirection: a file descriptor before it and its target after it are not words of the command.
      if (word !== null && /^\d+$/.test(word)) word = null;
      else endWord();
      let j = i + 1;
      while (text[j] === '>' || text[j] === '&' || text[j] === '|') j++;
      dropNext = true;
      i = j;
    } else if (c === '&' && next === '>') {
      endWord();
      i++;
    } else if (c === '\n') {
      endCommand();
      i++;
      for (const { delim, strip } of heredocs) {
        while (i < text.length) {
          const eol = text.indexOf('\n', i);
          const stop = eol === -1 ? text.length : eol;
          const line = strip ? text.slice(i, stop).replace(/^\t+/, '') : text.slice(i, stop);
          i = stop + 1;
          if (line === delim) break;
        }
      }
      heredocs = [];
    } else if (';&|()'.includes(c)) {
      endCommand();
      i += (c === '&' || c === '|') && next === c ? 2 : 1;
    } else if (c === ' ' || c === '\t') {
      endWord();
      i++;
    } else {
      add(c);
      i++;
    }
  }
  endCommand();
  return out;
}

/** The folder a `cd` or `git -C` leads to; the current one when the path is only known at run time or missing. */
function moveTo(dir, path) {
  if (path === undefined) return process.env.HOME ?? dir;
  if (/[$`]/.test(path) || path === '-') return dir;
  const target = resolve(dir, path.replace(/^~(?=\/|$)/, process.env.HOME ?? '~'));
  return existsSync(target) ? target : dir;
}

/** The problems with one `git push`, given the words after `push`, its folder and what earlier commands did. */
function check(args, cwd, earlier) {
  const problems = [];
  const inRepo = run('git', ['rev-parse', '--git-dir'], cwd) !== null;
  const switched = earlier.switched;
  const branch = switched?.branch ?? (inRepo ? run('git', ['rev-parse', '--abbrev-ref', 'HEAD'], cwd) : null);
  const head = switched?.start ?? 'HEAD';

  let deleting = false;
  const positional = [];
  for (let k = 0; k < args.length; k++) {
    const arg = args[k];
    if (arg === '--all' || arg === '--mirror') problems.push(`\`git push ${arg}\` would push dev and main too.`);
    else if (VALUE_OPTIONS.has(arg)) k++;
    else if (arg.startsWith('--de') || shortHas(arg, 'd')) deleting = true;
    else if (arg.startsWith('--forc') || shortHas(arg, 'f')) asks.push('It force-pushes, which can overwrite commits on GitHub.');
    else if (arg.startsWith('--pru')) asks.push('`--prune` deletes branches on GitHub that are not on this computer.');
    else if (!arg.startsWith('-')) positional.push(arg);
  }
  const refspecs = positional.slice(1);
  for (const spec of refspecs) {
    // A pattern refspec (`refs/heads/zz*:refs/heads/*`) maps branches by name, so its target can be dev or main.
    if (spec.includes('*')) problems.push(`\`${spec}\` is a pattern: it can push to dev or main. Push one claude/… branch by name.`);
    // A name the shell fills in later (`${X:-dev}`, `$(…)`) cannot be read here, so a person decides.
    else if (/[$`]/.test(spec)) asks.push(`Where \`${spec}\` pushes is only known when the shell runs it, so it could be dev or main.`);
  }
  if (!refspecs.length && !branch) return problems;
  const targets = (refspecs.length ? refspecs : ['HEAD']).map((spec) => {
    const plain = spec.replace(/^\+/, '');
    const colon = plain.indexOf(':');
    let src = deleting ? '' : colon === -1 ? plain : plain.slice(0, colon);
    let dst = deleting || colon === -1 ? plain : plain.slice(colon + 1);
    if (src === 'HEAD' || (switched && src === switched.branch)) src = head;
    if (dst === 'HEAD') dst = branch ?? '';
    if (spec.startsWith('+')) asks.push(`It force-pushes ${dst || 'a branch'}, which can overwrite commits on GitHub.`);
    return { src, dst: branchName(dst) };
  });

  if (earlier.commitEmails.some((email) => !NOREPLY.test(email))) {
    problems.push(
      'A commit made earlier in this command would carry an address that is not GitHub\'s noreply one. ' +
        'Pass it on that commit: `git -c user.email=<noreply address> commit …`, taking the address from ' +
        '`git log origin/dev -1 --format=%ae` (docs/public-repo.md).',
    );
  }
  const hasDev = inRepo && run('git', ['rev-parse', '--verify', '--quiet', 'origin/dev'], cwd) !== null;
  for (const { src, dst } of targets) {
    if (PROTECTED.has(dst)) {
      problems.push(`It ${deleting ? 'deletes' : 'pushes to'} ${dst}. Nobody pushes to dev or main: push a claude/… branch and open a pull request.`);
      continue;
    }
    if (!src && dst) asks.push(`It deletes the branch ${dst} on GitHub.`);
    if (!inRepo || !src || !dst || /[$`]/.test(src + dst)) continue;
    if (hasDev) {
      const log = run('git', ['log', '--format=%h %ae %ce', `origin/dev..${src}`], cwd);
      const bad = (log ?? '').split('\n').filter(Boolean).filter((line) => {
        const [, author, committer] = line.split(' ');
        return !NOREPLY.test(author) || !NOREPLY.test(committer);
      });
      if (bad.length) {
        problems.push(
          `${bad.length} commit(s) on it carry an address that is not GitHub's noreply one: ` +
            `${bad.map((line) => line.split(' ')[0]).join(', ')}. Make them again with ` +
            '`git -c user.email=<noreply address> commit --amend --reset-author --no-edit` (or a rebase), taking the ' +
            'address from `git log origin/dev -1 --format=%ae` (docs/public-repo.md).',
        );
      }
    }
    const json = run('gh', ['pr', 'list', '--head', dst, '--state', 'all', '--json', 'number,state,headRefOid', '--limit', '20'], cwd);
    const prs = json ? JSON.parse(json) : [];
    if (!prs.length || prs.some((pr) => pr.state === 'OPEN')) continue;
    // Only work that already went into a finished pull request: a fresh branch that reuses the name passes.
    const finished = prs.filter((pr) => run('git', ['merge-base', '--is-ancestor', pr.headRefOid, src], cwd) !== null);
    if (finished.length) {
      const last = finished.reduce((a, b) => (a.number > b.number ? a : b));
      problems.push(
        `It holds the work of pull request #${last.number} (${dst}), which is ${last.state.toLowerCase()}, so this ` +
          'push would reach no one. Put the new commits on a fresh branch from origin/dev and open a new pull request.',
      );
    }
  }
  return problems;
}

let input = '';
for await (const chunk of process.stdin) input += chunk;
let event;
try {
  event = JSON.parse(input);
} catch {
  process.exit(0);
}
let dir = event?.cwd ?? process.cwd();
const earlier = { switched: null, commitEmails: [] };
const problems = [];
for (const all of commands(event?.tool_input?.command ?? '')) {
  const env = {};
  let k = 0;
  for (; k < all.length; k++) {
    const assignment = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s.exec(all[k]);
    if (assignment) env[assignment[1]] = assignment[2];
    else if (!KEYWORDS.has(all[k])) break;
  }
  const words = unwrap(all.slice(k));
  if (words[0] === 'cd') dir = moveTo(dir, words[1]);
  if (words[0] === 'gh' && words[1] === 'api' && ghApiWrites(words.slice(2))) {
    asks.push('`gh api` with a method or fields can change or delete things on GitHub.');
  }
  if (words[0] === 'gh' && words[1] !== 'api') {
    // A body file posts a file's text under the founder's name. A name the shell fills in (`.e?v`, `"$F"`) can be
    // .env, which the deny rules cannot see, so a person decides.
    for (let i = 2; i < words.length; i++) {
      const flag = /^(--body-file|-F)(?:=?(.*))?$/.exec(words[i]);
      if (!flag) continue;
      let file = flag[2] || words[i + 1] || '';
      // Stdin is posted as it is: only a heredoc in this command is plain text the person can read. A pipe or a
      // redirect (`cat .e?v |`, `< .e?v`) can carry a secret, so a person decides.
      if (['-', '/dev/stdin', '/dev/fd/0'].includes(file)) {
        if (!(event?.tool_input?.command ?? '').includes('<<')) asks.push(`\`${words[i]} ${file}\` posts what reaches stdin, which is not a heredoc here.`);
        continue;
      }
      if (/[*?[$`]/.test(file)) asks.push(`\`${words[i]}\` names its file through the shell (${file}), so it could be a secret.`);
    }
  }
  if (words[0] !== 'git') continue;

  let gitDir = dir;
  const config = {};
  let w = 1;
  while (words[w]?.startsWith('-')) {
    if (words[w] === '-C') gitDir = moveTo(dir, words[++w]);
    else if (words[w] === '-c') {
      const [key, ...value] = (words[++w] ?? '').split('=');
      config[key.toLowerCase()] = value.join('=');
    }
    w++;
  }
  const sub = words[w];
  const args = words.slice(w + 1);
  if (sub === 'push') problems.push(...check(args, gitDir, earlier));
  if (sub === 'commit') {
    // A message read from a file (`-F .env`, `--template`) goes into history, which goes public: a person decides.
    // From stdin (`-F -`) or `-m` it runs.
    for (let k = 0; k < args.length && args[k] !== '--'; k++) {
      const arg = args[k];
      if (['-m', '--message', '-c', '-C', '--author', '--date'].includes(arg)) { k++; continue; }
      const long = /^--(file|template)(?:=(.*))?$/.exec(arg);
      let from;
      if (long) from = long[2] ?? args[k + 1];
      else if (/^-[A-Za-z]+/.test(arg) && !arg.startsWith('--')) {
        const at = arg.search(/[Ft]/);
        if (at === -1 || /[mcC]/.test(arg.slice(1, at))) continue; // after -m, -c or -C the rest is their value
        from = arg.slice(at + 1) || args[k + 1];
      } else continue;
      if (from !== '-') asks.push(`\`git commit ${arg}\` reads the message from a file (${from ?? 'none named'}), and history goes public.`);
    }
  }
  else if (sub === 'add') {
    const end = args.indexOf('--');
    if ((end === -1 ? args : args.slice(0, end)).some((arg) => arg.startsWith('--forc') || shortHas(arg, 'f'))) {
      asks.push('`git add -f` stages files that .gitignore keeps out of the repository, such as .env.');
    }
  }
  else if ((sub === 'switch' || sub === 'checkout') && !args.includes('--')) {
    const flag = args.findIndex((arg) => CREATE_FLAGS.has(arg));
    if (flag !== -1 && args[flag + 1]) {
      const start = args.slice(flag + 2).find((arg) => !arg.startsWith('-')) ?? 'HEAD';
      earlier.switched = { branch: args[flag + 1].replace(/^refs\/heads\//, ''), start };
    } else {
      const names = args.filter((arg) => !arg.startsWith('-'));
      if (names.length === 1 && run('git', ['rev-parse', '--verify', '--quiet', `${names[0]}^{commit}`], gitDir) !== null) {
        earlier.switched = { branch: names[0], start: names[0] };
      }
    }
  } else if (MAKES_COMMITS.has(sub) && !args.includes('--ff-only') && !args.includes('--abort')) {
    const own = config['user.email'] ?? run('git', ['config', 'user.email'], gitDir);
    for (const email of [env.GIT_AUTHOR_EMAIL ?? process.env.GIT_AUTHOR_EMAIL ?? own, env.GIT_COMMITTER_EMAIL ?? process.env.GIT_COMMITTER_EMAIL ?? own]) {
      if (email) earlier.commitEmails.push(email);
    }
  }
}

if (problems.length) {
  process.stderr.write(`Push blocked by .claude/hooks/guard-push.mjs:\n- ${[...new Set(problems)].join('\n- ')}\n`);
  process.exit(2);
}
if (asks.length) {
  const reason = `Asked by .claude/hooks/guard-push.mjs: ${[...new Set(asks)].join(' ')}`;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: reason } }));
}
