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
