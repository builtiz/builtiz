import { Composer } from '@/components/composer';

export const metadata = { title: 'Draft' };

export default async function EditDraft({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ at?: string | string[] }> }) {
  const { id } = await params;
  const { at } = await searchParams;
  const asked = typeof at === 'string' ? Date.parse(at) : NaN;
  // The key gives each draft its own composer, so one draft's text never shows under another's address.
  return <Composer key={id} draftId={id} startAt={Number.isFinite(asked) ? asked : undefined} />;
}
