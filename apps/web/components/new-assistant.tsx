'use client';

import { useCallback, useSyncExternalStore } from 'react';
import { Badge } from '@/components/ui/badge';
import { newUntil } from '@/lib/assistant-releases';

const server = () => false;

/** Keep static pages cacheable. Expire the label even if a picker stays open overnight. */
export function NewAssistant({ id, className = '', decorative = false }: {
  id: string;
  className?: string;
  decorative?: boolean;
}) {
  const subscribe = useCallback((notify: () => void) => {
    const now = Date.now();
    const end = newUntil(id, now);
    if (end === null) return () => {};
    const timer = window.setTimeout(notify, end - now);
    window.addEventListener('pageshow', notify);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pageshow', notify);
    };
  }, [id]);
  const recent = useSyncExternalStore(subscribe, () => newUntil(id, Date.now()) !== null, server);
  if (!recent) return null;
  return (
    <Badge variant="secondary" aria-hidden={decorative || undefined}
      className={`h-5 bg-foreground px-1.5 align-middle font-sans leading-4 tracking-normal text-card ${className}`}>
      New
    </Badge>
  );
}
