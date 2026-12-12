/**
 * A sentence with a command, a file or a settings line in it is written with that part between backticks ("run
 * `codex mcp login builtiz`", docs/ui-copy.md). `codeParts` splits it: the parts between backticks are code, drawn in
 * the terminal's type by `wordsWithCode` (components/command-words.tsx); the backticks themselves are never shown.
 * Empty parts are dropped, so "`codex` in a folder" starts with its code.
 */
export type CodePart = { code: boolean; text: string };

export function codeParts(text: string): CodePart[] {
  return text
    .split('`')
    .map((part, i) => ({ code: i % 2 === 1, text: part }))
    .filter((part) => part.text !== '');
}

/**
 * A command in a sentence no longer than this stays on one line; a longer one wraps at its spaces. 24 as for a flag in
 * `commandWords`: 28 characters ran past a 320 px phone in "Try it" (review, 12 Dec 2026). The shell sign-ins,
 * `claude mcp login builtiz` and `codex mcp login builtiz`, stay whole.
 */
export const WHOLE_UP_TO = 24;

export function keepsWhole(code: string): boolean {
  return code.length <= WHOLE_UP_TO;
}
