import { Composer } from '../../../components/composer';

export const metadata = { title: 'Draft' };

export default async function EditDraft({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // The key gives each draft its own composer, so one draft's text never shows under another's address.
  return <Composer key={id} draftId={id} />;
}
