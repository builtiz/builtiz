import { MessagesSquare } from 'lucide-react';
import Image from 'next/image';
import { ASSISTANT_LOGOS } from '@/lib/assistant-logos';

const sizes = {
  footer: 'size-4',
  home: 'size-5',
  picker: 'size-5',
  row: 'size-5',
  page: 'size-7',
  directory: 'size-7',
};

/** Decorative. Always pair this with the curated product name. */
export function AssistantLogo({ id, size = 'row' }: { id: string; size?: keyof typeof sizes }) {
  const logo = Object.hasOwn(ASSISTANT_LOGOS, id) ? ASSISTANT_LOGOS[id] : undefined;
  // The Codex app tile includes a transparent margin around the product mark.
  const className = `shrink-0 object-contain ${sizes[size]}${id === 'codex' ? ' scale-125' : ''}`;
  if (!logo) return <MessagesSquare aria-hidden="true" className={className} />;
  const mark = 'src' in logo ? (
    <Image src={logo.src} alt="" aria-hidden="true" width={28} height={28} unoptimized className={className} />
  ) : (
    <svg aria-hidden="true" viewBox={logo.viewBox ?? '0 0 24 24'} fill={logo.color} className={className}>
      <path d={logo.path} />
    </svg>
  );
  if (size !== 'page' && size !== 'row') return mark;
  const tile = size === 'page' ? 'size-14 rounded-2xl' : 'size-11 rounded-xl';
  return <span aria-hidden="true" className={`flex shrink-0 items-center justify-center bg-card shadow-card ${tile}`}>{mark}</span>;
}
