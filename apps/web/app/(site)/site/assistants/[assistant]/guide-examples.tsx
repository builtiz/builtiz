import { CalendarDays, CalendarClock, FilePenLine, Users, ZoomIn } from 'lucide-react';
import Image, { type StaticImageData } from 'next/image';
import type { ReactNode } from 'react';
import { BlueskyMark, DiscordMark } from '@/components/network-mark';
import styles from '@/components/site/draft-example.module.css';
import { H2_REFERENCE } from '@/components/site/site-pieces';
import { TextLink } from '@/components/site/text-link';
import { ASSISTANTS_HREF, type Assistant } from '@/lib/site-assistants';
import captures from '@/lib/site-captures.json';
import { liveNetworks } from '@/lib/site-claims';
import calendarImage from '@/public/site/calendar-week-phone.webp';
import { APPROVALS_PHONE_PICTURES } from './pictures';

// Friday's release post in scripts/site-demo-seed.sql, in the sample account's time zone.
const sampleTime = new Intl.DateTimeFormat('en-US', { hour: 'numeric', timeZone: 'America/Los_Angeles' })
  .format(new Date('2026-12-11T22:00:00Z'));

export function GuideImage({ image, capture, label }: { image: StaticImageData; capture: string; label: string }) {
  const alt = captures.captures.find((item) => item.id === capture)?.alt;
  if (!alt) throw new Error(`Missing capture description for ${capture}`);
  const width = Math.round(image.width / 2);
  return (
    <a href={image.src} className="group/zoom relative mx-auto block w-full cursor-zoom-in rounded-panel bg-card shadow-lift" style={{ maxWidth: width }}>
      <span className="sr-only">{label}</span>
      <Image src={image} width={width} height={Math.round(image.height / 2)} alt={alt} unoptimized className="h-auto w-full rounded-panel" />
      <span className="absolute -right-2 -bottom-2 rounded-full bg-card p-2 shadow-card group-hover/zoom:bg-secondary">
        <ZoomIn aria-hidden="true" className="size-4" />
      </span>
    </a>
  );
}

type Example = {
  id: string;
  label: string;
  icon: typeof CalendarDays;
  prompt: string;
  result: ReactNode;
  note: string;
  visibility: string;
};

// All outcomes are examples. No assistant request, sign-in or clipboard write on selection.
export function GuideExamples({ assistant }: { assistant: Assistant }) {
  const networks = liveNetworks().map(({ name }) => name);
  const approval = APPROVALS_PHONE_PICTURES[assistant.id];
  const examples: Example[] = [];
  if (networks.includes('Bluesky') && networks.includes('Discord')) {
    examples.push({
      id: 'event', label: 'Event', icon: Users,
      prompt: 'Our free photo walk is this Saturday. Invite people on Bluesky and remind our Discord group.',
      result: (
        <div className="mx-auto max-w-[26rem] space-y-3 text-left text-lead leading-6">
          <div className="rounded-2xl bg-card p-4 shadow-card">
            <h3 className="mb-1 flex items-center gap-2 text-title"><BlueskyMark className="size-5" />Bluesky</h3>Join us for a free photo walk this Saturday. All you need is your phone.
          </div>
          <div className="rounded-2xl bg-card p-4 shadow-card">
            <h3 className="mb-1 flex items-center gap-2 text-title"><DiscordMark className="size-5" />Discord</h3>Saturday’s photo walk is on. 📷 Who’s joining us this time?
          </div>
        </div>
      ),
      note: 'One invitation for newcomers and a reminder for regulars.',
      visibility: 'group-has-[[value=event]:checked]:visible group-has-[[value=event]:checked]:block',
    });
  }
  if (approval && networks.includes('Bluesky') && networks.includes('Telegram') && networks.includes('Discord')) {
    examples.push({
      id: 'launch', label: 'Launch', icon: FilePenLine,
      prompt: 'We just added Telegram and Discord. Draft a Bluesky announcement and suggest a time for tomorrow.',
      result: <GuideImage image={approval} capture={`approvals-${assistant.id}-phone`} label="Enlarge the Approvals screenshot" />,
      note: 'The draft is in Approvals. The time is a suggestion. Nothing is scheduled.',
      visibility: 'group-has-[[value=launch]:checked]:visible group-has-[[value=launch]:checked]:block',
    });
  }
  if (networks.includes('Bluesky')) {
    const calendar = <GuideImage image={calendarImage} capture="calendar-week-phone" label="Enlarge the Calendar screenshot" />;
    examples.push({
      id: 'schedule', label: 'Schedule', icon: CalendarClock,
      prompt: `Schedule my Bluesky post for Friday at ${sampleTime}.`,
      result: calendar,
      note: `Check the account, text and time before confirming. Calendar shows the post on Friday at ${sampleTime}.`,
      visibility: 'group-has-[[value=schedule]:checked]:visible group-has-[[value=schedule]:checked]:block',
    }, {
      id: 'upcoming', label: 'Upcoming', icon: CalendarDays,
      prompt: 'What posts do I have scheduled for the rest of the week?',
      result: calendar,
      note: 'The purple dots in Calendar mark upcoming posts. Green dots show what’s already been posted.',
      visibility: 'group-has-[[value=upcoming]:checked]:visible group-has-[[value=upcoming]:checked]:block',
    });
  }
  if (!examples.length) return null;
  return (
    <section id="prompts" aria-labelledby="examples" className="mt-10 scroll-mt-24 border-t border-input-edge/50 pt-7">
      <h2 id="examples" className={H2_REFERENCE}>What you can do with {assistant.name}</h2>
      <fieldset className="group mt-5 grid min-w-0 items-center gap-5 rounded-3xl border border-input-edge/25 bg-card p-4 shadow-card sm:p-7 lg:grid-cols-[1fr_1.1fr] lg:gap-9">
        <legend className="sr-only">Choose an example</legend>
        <div className="min-w-0">
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
            {examples.map(({ id, label, icon: Icon }, index) => (
              <label key={label} className="outline-within flex cursor-pointer rounded-full">
                <input type="radio" name="guide-example" value={id} defaultChecked={index === 0} className="peer sr-only" />
                <span className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-full bg-secondary px-3 text-body font-semibold peer-checked:bg-foreground peer-checked:text-card hover:underline">
                  <Icon aria-hidden="true" className="size-4" />{label}
                </span>
              </label>
            ))}
          </div>
          <div className="mt-5 grid" aria-live="polite">
            {examples.map(({ label, prompt, note, visibility }) => (
              <div key={label} className={`invisible col-start-1 row-start-1 hidden lg:block ${visibility}`}>
                <blockquote className="text-[1.375rem] leading-8 font-semibold text-balance">“{prompt}”</blockquote>
                <p className="mt-3 text-lead leading-6 text-ink-secondary">{note}</p>
              </div>
            ))}
          </div>
          <p className="mt-4 text-lead"><TextLink href={`${ASSISTANTS_HREF}#draft-example`}>See one draft adapted for two networks</TextLink></p>
        </div>
        <div className={`${styles.paper} grid min-w-0 items-center rounded-2xl p-4 sm:p-6`}>
          {examples.map(({ label, result, visibility }) => (
            <div key={label} className={`invisible col-start-1 row-start-1 hidden lg:block ${visibility}`}>{result}</div>
          ))}
        </div>
      </fieldset>
    </section>
  );
}
