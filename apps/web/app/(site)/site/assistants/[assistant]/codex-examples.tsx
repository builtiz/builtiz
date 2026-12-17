import { CalendarDays, FilePenLine, ZoomIn } from 'lucide-react';
import Image, { type StaticImageData } from 'next/image';
import calendarImage from '@/public/site/calendar-week-phone.webp';
import { APPROVALS_PHONE_PICTURES } from './pictures';
import styles from '@/components/site/draft-example.module.css';
import captures from '@/lib/site-captures.json';

const calendar = captures.captures.find((capture) => capture.id === 'calendar-week-phone')!;
const draft = captures.captures.find((capture) => capture.id === 'approvals-codex-phone')!;

// Friday's release post in scripts/site-demo-seed.sql, in the sample account's time zone.
const sampleTime = new Intl.DateTimeFormat('en-US', { hour: 'numeric', timeZone: 'America/Los_Angeles' })
  .format(new Date('2026-12-11T22:00:00Z'));

// Keep the screenshot legible even when the whole example is narrower than a phone.
function ExampleImage({ image, alt, label }: { image: StaticImageData; alt: string; label: string }) {
  const width = Math.round(image.width / 2);
  return (
    <a href={image.src} className="group/zoom relative mx-auto mt-4 block cursor-zoom-in rounded-panel bg-card shadow-lift" style={{ maxWidth: width }}>
      <span className="sr-only">{label}</span>
      <Image src={image} width={width} height={Math.round(image.height / 2)} alt={alt} unoptimized loading="eager" className="h-auto w-full rounded-panel" />
      <span className="absolute -right-2 -bottom-2 rounded-full bg-card p-2 shadow-card group-hover/zoom:bg-secondary">
        <ZoomIn aria-hidden="true" className="size-4" />
      </span>
    </a>
  );
}

// Two examples, not a live assistant. Native radios keep this usable before hydration.
// The figures share a grid cell so switching examples keeps the setup steps in place.
export function CodexExamples() {
  return (
    <fieldset className={`${styles.paper} group mx-auto w-full min-w-0 max-w-[35rem] rounded-3xl p-4 sm:p-6`}>
      <legend className="sr-only">Choose a Codex example</legend>
      <div className="mx-auto flex w-fit rounded-full bg-card p-1 shadow-card">
        {[
          { value: 'schedule', label: 'Scheduled', icon: CalendarDays },
          { value: 'draft', label: 'Draft for review', icon: FilePenLine },
        ].map(({ value, label, icon: Icon }) => (
          <label key={value} className="outline-within flex cursor-pointer rounded-full">
            <input type="radio" name="codex-example" value={value} defaultChecked={value === 'schedule'} className="peer sr-only" />
            <span className="flex min-h-11 items-center gap-2 rounded-full px-3 text-body font-semibold peer-not-checked:hover:bg-secondary peer-checked:bg-foreground peer-checked:text-card sm:px-5 sm:text-lead">
              <Icon aria-hidden="true" className="hidden size-4 min-[23rem]:block" />{label}
            </span>
          </label>
        ))}
      </div>
      <div className="mt-4 grid items-center text-center" aria-live="polite">
        <figure className="col-start-1 row-start-1 group-has-[[value=draft]:checked]:invisible">
          <blockquote className="mx-auto max-w-[26rem] text-title leading-6 font-semibold text-balance">
            “Schedule my release post on Bluesky for Friday at {sampleTime}.”
          </blockquote>
          <ExampleImage image={calendarImage} alt={calendar.alt} label="Enlarge the Calendar screenshot" />
          <figcaption className="mt-4 text-body text-ink-secondary">Builtiz Calendar shows the release post on Friday at {sampleTime}.</figcaption>
        </figure>
        <figure className="invisible col-start-1 row-start-1 group-has-[[value=draft]:checked]:visible">
          <blockquote className="mx-auto max-w-[26rem] text-title leading-6 font-semibold text-balance">
            “Draft a Bluesky post about our new Telegram and Discord support. Suggest a time for tomorrow.”
          </blockquote>
          <ExampleImage image={APPROVALS_PHONE_PICTURES.codex!} alt={draft.alt} label="Enlarge the Approvals screenshot" />
          <figcaption className="mx-auto mt-4 max-w-[22rem] text-body text-balance text-ink-secondary">
            In Approvals, the time is a suggestion. Nothing is scheduled.
          </figcaption>
        </figure>
      </div>
    </fieldset>
  );
}
