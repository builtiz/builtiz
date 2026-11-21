import { Section, SectionBody } from '@/components/section';
import { Skeleton } from '@/components/ui/skeleton';

/** What a sign-in screen shows before its own code has loaded: the card, in the shape of what is coming. */
export function CardFallback() {
  return (
    <Section aria-busy="true">
      <SectionBody className="gap-4 py-6">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </SectionBody>
    </Section>
  );
}
