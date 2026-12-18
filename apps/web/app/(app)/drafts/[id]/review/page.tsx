import type { Metadata } from 'next';
import { TopBar } from '@/components/top-bar';
import { ReviewPost } from '@/components/review-post';
import { reviewRequest } from '@/lib/review-request';

export const metadata: Metadata = { title: 'Review post', referrer: 'no-referrer', robots: { index: false } };

export default async function ReviewPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const input = reviewRequest((await params).id, await searchParams);
  return (
    <>
      <TopBar title="Review post" illustration="approvals" />
      {input ? <ReviewPost key={JSON.stringify(input)} input={input} /> : (
        <p role="alert" className="max-w-column rounded-2xl bg-card p-6 shadow-card">
          This review link is incomplete. Ask your assistant for a new one.
        </p>
      )}
    </>
  );
}
