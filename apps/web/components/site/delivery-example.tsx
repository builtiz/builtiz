import { ChevronDown } from 'lucide-react';
import { StateBadge } from '@/components/post-state';
import { NetworkIcon } from '@/components/site/network-icon';
import { SAMPLE_POST } from '@/lib/site-demo';
import { schedulePosts } from '@/lib/site-demo-schedule';

const crewReminder = schedulePosts(SAMPLE_POST, {}, ['discord'])[0]!.text;

/** Show the channel check without opening Discord or suggesting a second send. */
export function DeliveryExample() {
  return (
    <figure className="m-0 rounded-panel bg-card text-body shadow-lift ring-1 ring-input-edge/40">
      <figcaption className="px-4 py-3 font-semibold text-ink-secondary sm:px-5">Sample delivery results</figcaption>
      <ul className="divide-y border-t">
        <li className="flex items-start gap-2.5 px-4 py-4 sm:gap-3 sm:px-5">
          <NetworkIcon network="linkedin" className="mt-0.5 size-5 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="font-semibold">LinkedIn</p>
            <p className="text-ink-secondary">Photo walk invitation</p>
          </div>
          <StateBadge state="posted" />
        </li>
        <li className="px-4 py-4 sm:px-5">
          <div className="flex items-start gap-2.5 sm:gap-3">
            <NetworkIcon network="discord" className="mt-0.5 size-5 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="font-semibold">Discord #crew</p>
              <p className="text-ink-secondary">Crew reminder</p>
            </div>
            <StateBadge state="checking" needsYou />
          </div>
          <p className="mt-3 text-ink-secondary">Discord didn’t confirm delivery. Check #crew before sending again.</p>
          <details className="group mt-2">
            <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-md border border-input-edge bg-card px-3 font-semibold hover:bg-muted [&::-webkit-details-marker]:hidden">
              Check the sample Discord channel
              <ChevronDown aria-hidden="true" className="size-4 shrink-0 group-open:rotate-180" />
            </summary>
            <div className="mt-3 rounded-lg border bg-muted/40 px-3 py-3">
              <p className="font-semibold">Sample Discord #crew</p>
              <blockquote className="mt-1 text-ink-secondary">{crewReminder}</blockquote>
              <p className="mt-3 font-semibold">The reminder is in #crew. There’s no need to send it again.</p>
            </div>
          </details>
        </li>
      </ul>
    </figure>
  );
}
