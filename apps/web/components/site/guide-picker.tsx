import { NewAssistant } from '@/components/new-assistant';
import type { ReactNode } from 'react';
import { ASSISTANT_CATEGORIES, assistantCategory } from '@/lib/assistant-categories';
import type { FooterLink } from '@/lib/site-map';
import { BarLink } from './bar-link';
import { SiteMark } from './site-mark';

const row = 'flex min-h-11 min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 text-lead font-medium [overflow-wrap:anywhere] hover:bg-accent hover:text-foreground aria-[current=page]:bg-muted aria-[current=page]:font-semibold aria-[current=page]:text-foreground';

function isPaidNetwork({ mark }: FooterLink) {
  return mark && 'network' in mark && mark.network === 'x';
}

/** Render the same marks and paid status wherever a person chooses a guide. */
export function GuidePickerMarks({ item }: { item: FooterLink }) {
  return (
    <>
      {item.mark && <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center [&>*]:size-full"><SiteMark mark={item.mark} /></span>}
      {item.mark && 'assistant' in item.mark && <NewAssistant id={item.mark.assistant} decorative className="order-last ml-auto" />}
      {isPaidNetwork(item) && <span aria-hidden="true" className="order-last ml-auto shrink-0 rounded-md bg-[#fff0cf] px-1.5 py-0.5 text-xs font-semibold text-[#78450a]">Paid</span>}
    </>
  );
}

/** All the eligible choices are links, including when scripts are unavailable. */
export function GuidePickerList<T extends FooterLink>({ items, grouped = false, wide = false, renderLink }: {
  items: readonly T[];
  grouped?: boolean;
  wide?: boolean;
  renderLink?: (item: T, marks: ReactNode, className: string) => ReactNode;
}) {
  const sections = grouped
    ? [...ASSISTANT_CATEGORIES.filter(category => category !== 'All'), 'All'].map(category => ({
        title: category === 'All' ? 'Other assistants' : category,
        items: items.filter(({ mark }) => (mark && 'assistant' in mark ? assistantCategory(mark.assistant) : 'All') === category),
      })).filter(section => section.items.length > 0)
    : [{ title: '', items }];
  return (
    <div className="space-y-2">
      {sections.map(section => (
        <div key={section.title}>
          {section.title && <h3 className="px-2 pt-2 pb-1 text-sm font-semibold text-ink-secondary">{section.title}</h3>}
          <ul role="list" className={`grid grid-cols-2 gap-x-1 max-[19.5rem]:grid-cols-1 sm:gap-x-3 ${wide ? 'sm:grid-cols-3' : ''}`}>
            {section.items.map(item => {
              const marks = <GuidePickerMarks item={item} />;
              const className = row + ' h-full max-sm:px-1 sm:min-h-12 sm:gap-3';
              return (
                <li key={item.href} className="min-w-0">
                  {renderLink ? renderLink(item, marks, className) : (
                    <BarLink directory href={item.href} label={item.label} description={isPaidNetwork(item) ? 'Requires a paid plan' : undefined} className={className}>
                      {marks}
                    </BarLink>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}
