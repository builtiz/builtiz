import { Suspense } from 'react';
import { NewDraft } from '@/components/new-draft';

export const metadata = { title: 'New post' };

export default function NewDraftPage() {
  return (
    <Suspense>
      <NewDraft />
    </Suspense>
  );
}
