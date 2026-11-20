import type { ReactNode } from 'react';
import { WriteFrame } from '@/components/write-frame';

/** Write is one place with two panes: the list of drafts stays, and the open draft changes beside it. */
export default function WriteLayout({ children }: { children: ReactNode }) {
  return <WriteFrame>{children}</WriteFrame>;
}
