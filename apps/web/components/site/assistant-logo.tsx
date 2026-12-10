import { ASSISTANT_LOGOS, CLAUDE_COLOR } from '@/lib/assistant-logos';

/**
 * An AI assistant's maker's logo on builtiz.com (Register 10 Dec, 7 and 8; the drawings and their rules are in
 * `lib/assistant-logos.ts`): in a white tile the size of a network's on /networks for a list's row or a page's title,
 * bare and the size of the footer's network marks beside its name there. Decoration: the name beside it says which
 * assistant it is. Draws nothing for an assistant without one. Never used in the app: Settings keeps `AssistantMark`.
 */
export function AssistantLogo({ id, size = 'row' }: { id: string; size?: 'footer' | 'row' | 'page' }) {
  const logo = ASSISTANT_LOGOS[id];
  if (!logo) return null;
  const drawing = (mark: string) => (
    <svg aria-hidden="true" viewBox={logo.viewBox ?? '0 0 24 24'} fill={logo.color === 'claude' ? CLAUDE_COLOR : 'currentColor'} className={`shrink-0 ${mark} ${logo.color === 'ink' ? 'text-foreground' : ''}`}>
      <path d={logo.path} />
    </svg>
  );
  if (size === 'footer') return drawing('size-4');
  const tile = size === 'page' ? 'size-14 rounded-2xl' : 'size-11 rounded-xl';
  return (
    <span aria-hidden="true" className={`flex shrink-0 items-center justify-center bg-card shadow-card ${tile}`}>
      {drawing(size === 'page' ? 'size-7' : 'size-5')}
    </span>
  );
}
