import type { ReactNode } from 'react';

/**
 * A one-line command as it is drawn, wrapping at its spaces. A browser may also wrap after any hyphen, so `--scope`
 * broke as "-" over "-scope" on a phone (12 Dec 2026): each short flag stays whole. A flag longer than 24 characters
 * may still wrap anywhere, so it never runs past its box. Copy takes the command itself, never these pieces.
 */
export function commandWords(command: string): ReactNode {
  if (command.includes('\n')) return command;
  return command.split(/( )/).map((part, i) => (part.startsWith('-') && part.length <= 24 ? <span key={i} className="whitespace-nowrap">{part}</span> : part));
}

/** A command in a sentence no longer than this stays on one line; a longer one wraps at its spaces, as `commandWords`. */
const WHOLE_UP_TO = 28;

/**
 * A sentence with a command, a file or a settings line in it, written between backticks in the data ("run
 * `codex mcp login builtiz`"), drawn with those parts in the terminal's monospace and the backticks left out
 * (docs/ui-copy.md; `pnpm check:copy` reads a backticked part as code, not as words). A sentence with none is
 * returned as it is. A part that would never be typed (a label, a button) is quoted, never backticked.
 */
export function wordsWithCode(text: string): ReactNode {
  if (!text.includes('`')) return text;
  return text.split('`').map((part, i) =>
    i % 2 === 0 ? (
      part
    ) : (
      <code key={i} className={`font-mono text-[0.92em] ${part.length <= WHOLE_UP_TO ? 'whitespace-nowrap' : ''}`}>
        {part.length <= WHOLE_UP_TO ? part : commandWords(part)}
      </code>
    ),
  );
}
