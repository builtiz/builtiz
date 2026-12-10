import { ASSISTANT_LOGOS, CLAUDE_COLOR } from '@/lib/assistant-logos';

/**
 * An AI assistant's maker's logo on builtiz.com, in a white tile the size of a network's on /networks (Register
 * 10 Dec, 7; the drawings and their rules are in `lib/assistant-logos.ts`). Decoration: the name beside it says
 * which assistant it is. Draws nothing for an assistant without one. Never used in the app: Settings keeps
 * `AssistantMark`.
 */
export function AssistantLogo({ id, size = 'row' }: { id: string; size?: 'row' | 'page' }) {
  const logo = ASSISTANT_LOGOS[id];
  if (!logo) return null;
  const tile = size === 'page' ? 'size-14 rounded-2xl' : 'size-11 rounded-xl';
  const mark = size === 'page' ? 'size-7' : 'size-5';
  return (
    <span aria-hidden="true" className={`flex shrink-0 items-center justify-center bg-card shadow-card ${tile}`}>
      <svg viewBox={logo.viewBox ?? '0 0 24 24'} fill={logo.color === 'claude' ? CLAUDE_COLOR : 'currentColor'} className={`${mark} ${logo.color === 'ink' ? 'text-foreground' : ''}`}>
        <path d={logo.path} />
      </svg>
    </span>
  );
}
