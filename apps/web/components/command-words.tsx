import type { ReactNode } from 'react';
import { codeParts, keepsWhole } from '@/lib/code-parts';

/**
 * A one-line command as it is drawn, wrapping at its spaces. A browser may also wrap after any hyphen, so `--scope`
 * broke as "-" over "-scope" on a phone (12 Dec 2026): each short flag stays whole. A flag longer than 24 characters
 * may still wrap anywhere, so it never runs past its box. Copy takes the command itself, never these pieces.
 */
export function commandWords(command: string): ReactNode {
  if (command.includes('\n')) return command;
  return command.split(/( )/).map((part, i) => (part.startsWith('-') && part.length <= 24 ? <span key={i} className="whitespace-nowrap">{part}</span> : part));
}

/**
 * A sentence with a command, a file or a settings line in it, written between backticks in the data ("run
 * `codex mcp login builtiz`"), drawn with those parts in the terminal's monospace and the backticks left out
 * (`codeParts` in lib/code-parts.ts; docs/ui-copy.md; `pnpm check:copy` reads a backticked part as code, not as
 * words). A sentence with none is returned as it is. A part that would never be typed (a label, a button) is quoted,
 * never backticked. A short command stays on one line (`keepsWhole`) except on the narrowest screens; a longer one
 * wraps at its spaces.
 */
export function wordsWithCode(text: string): ReactNode {
  if (!text.includes('`')) return text;
  return codeParts(text).map((part, i) =>
    part.code ? (
      // `max-[20rem]` (a phone under 320 px, or a 20 px browser font under 400 px): a short command wraps at its spaces
      // too, as a longer one does, so it never pushes the page sideways.
      <code key={i} className={`font-mono text-[0.92em] ${keepsWhole(part.text) ? 'whitespace-nowrap max-[20rem]:whitespace-normal' : ''}`}>
        {commandWords(part.text)}
      </code>
    ) : (
      part.text
    ),
  );
}
