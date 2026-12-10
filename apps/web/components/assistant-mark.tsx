import { Globe, Laptop } from 'lucide-react';
import type { RowWords } from '@/lib/assistants';

/**
 * Beside an AI assistant's name: a globe for one that signs in through a web address, a laptop for an app on this
 * computer. Never a company's logo: an assistant names itself, and a
 * logo would vouch for a name nobody checked. Decoration: the address beside it says the same in words. Same circle
 * as a social account's picture (`AccountPicture`, `row`), so both lists line up.
 */
export function AssistantMark({ mark }: { mark: RowWords['mark'] }) {
  const Icon = mark === 'computer' ? Laptop : Globe;
  return (
    <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-card ring-1 ring-border">
      <Icon className="size-[18px] text-ink-secondary" />
    </span>
  );
}
