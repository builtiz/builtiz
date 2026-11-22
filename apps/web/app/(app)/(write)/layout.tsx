import { Suspense, type ReactNode } from 'react';
import { WriteFrame } from '@/components/write-frame';

/** Write is one place with two panes: the list of drafts stays, and the open draft changes beside it. */
export default function WriteLayout({ children }: { children: ReactNode }) {
  // The list's filter is in the address, which is known only in the browser.
  return (
    <Suspense>
      <WriteFrame>{children}</WriteFrame>
    </Suspense>
  );
}
