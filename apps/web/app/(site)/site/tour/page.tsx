import { readSiteSettings } from '@/lib/site-host';
import { FlightArt } from '@/components/flight-art';
import { PublishingDemo } from './publishing-demo';
import band from '@/components/site/public-band.module.css';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowDown, ArrowRight } from 'lucide-react';
import { CalendarPractice } from '@/components/site/calendar-practice';
import { DeliveryExample } from '@/components/site/delivery-example';
import { DeliveryDecision } from './delivery-decision';
import { GuideImage } from '@/components/site/guide-image';
import { ProductTour, type TourStage } from '@/components/site/product-tour';
import { LEAD, STANDALONE_LINK } from '@/components/site/site-pieces';
import { Button } from '@/components/ui/button';
import styles from './tour.module.css';
import calendarWeek from '@/public/site/calendar-week.webp';
import calendarWeekTablet from '@/public/site/calendar-week-tablet.webp';
import calendarWeekPhone from '@/public/site/calendar-week-phone.webp';
import delivery from '@/public/site/editor-delivery.webp';
import deliveryTablet from '@/public/site/editor-delivery-tablet.webp';
import deliveryPhone from '@/public/site/editor-delivery-phone.webp';
import editorFirst from '@/public/site/editor-first.webp';
import editorFirstTablet from '@/public/site/editor-first-tablet.webp';
import editorFirstPhone from '@/public/site/editor-first-phone.webp';
import editorDraft from '@/public/site/editor-draft.webp';
import editorDraftTablet from '@/public/site/editor-draft-tablet.webp';
import editorDraftPhone from '@/public/site/editor-draft-phone.webp';
import workspaceEmpty from '@/public/site/workspace-empty.webp';
import workspaceEmptyTablet from '@/public/site/workspace-empty-tablet.webp';
import workspaceEmptyPhone from '@/public/site/workspace-empty-phone.webp';
import workspaceActive from '@/public/site/workspace-active.webp';
import workspaceActiveTablet from '@/public/site/workspace-active-tablet.webp';
import workspaceActivePhone from '@/public/site/workspace-active-phone.webp';
import approvals from '@/site-pictures/assistants/approvals-chatgpt-phone.webp';
import connectLinkedIn from '@/public/site/captures/connect-linkedin.webp';
import { pageMetadata, siteMap } from '@/lib/site-map';

export const metadata: Metadata = pageMetadata('/tour');

function Stage({ title, children, preview, caption, art, wide = false, practice }: {
  title: string;
  children: ReactNode;
  preview: ReactNode;
  caption: string;
  art: string;
  wide?: boolean;
  practice?: ReactNode;
}) {
  return (
    <div className={`${styles.stage} ${wide ? styles.stageWide : ''}`}>
      <div className="min-w-0 px-1 sm:px-2">
        <Image className={styles.stageArt} src={`/brand/story/${art}.svg`} alt="" width={106} height={89} unoptimized />
        <h2>{title}</h2>
        <div className={`mt-3 max-w-[42rem] space-y-3 ${LEAD}`}>{children}</div>
      </div>
      <div className={styles.preview}>
        {preview}
        <p className={styles.previewCaption}>{caption}</p>
      </div>
      {practice ? <div className={styles.practice}>{practice}</div> : null}
    </div>
  );
}

export default function TourPage() {
  const assistantsShown = siteMap().some(page => page.href === '/assistants');
  const stages: readonly TourStage[] = [
    {
      id: 'start', label: 'First sign-in',
      content: <Stage art="draft" title="Start writing from your first sign-in" wide caption="The Builtiz editor with no drafts or social accounts."
        preview={<GuideImage image={editorFirst} capture="editor-first" label="Enlarge the first sign-in screenshot" cuts={{
          tablet: { image: editorFirstTablet, capture: 'editor-first-tablet' },
          phone: { image: editorFirstPhone, capture: 'editor-first-phone' },
        }} />}>
        <p>For a new account, Write opens New post automatically. Write in the editor or choose a starting example. You can connect your accounts when you’re ready.</p>
        <p>Select Dashboard in the navigation whenever you want to see your workspace.</p>
      </Stage>,
    },
    {
      id: 'empty', label: 'Empty dashboard',
      content: <Stage art="groups" title="Set up your workspace at your own pace" wide caption="The Builtiz dashboard before connecting an account or saving any posts."
        preview={<GuideImage image={workspaceEmpty} capture="workspace-empty" label="Enlarge the empty dashboard screenshot" cuts={{
          tablet: { image: workspaceEmptyTablet, capture: 'workspace-empty-tablet' },
          phone: { image: workspaceEmptyPhone, capture: 'workspace-empty-phone' },
        }} />}>
        <p>Open Dashboard to write your first post, try an example or connect an account directly. Only the networks available to your account appear here.</p>
      </Stage>,
    },
    {
      id: 'accounts', label: 'Connect accounts',
      content: <Stage art="groups" title="Know which account you’re connecting" caption="Sample account picker in Builtiz. Account access depends on the network."
        preview={<GuideImage image={connectLinkedIn} capture="connect-linkedin" label="Enlarge the LinkedIn account picker screenshot" />}>
        <p>Connect the social accounts you plan to use. The account picker explains what Builtiz can read and post. Review the permissions before continuing to the network.</p>
        <Link href="/networks" className={STANDALONE_LINK}>Explore the network guides</Link>
      </Stage>,
    },
    {
      id: 'editor', label: 'Write a post',
      content: <Stage art="draft" title="Shape one draft for each audience" wide caption="The Builtiz editor with a saved sample draft for Bluesky."
        preview={<GuideImage image={editorDraft} capture="editor-draft" label="Enlarge the editor screenshot" cuts={{
          tablet: { image: editorDraftTablet, capture: 'editor-draft-tablet' },
          phone: { image: editorDraftPhone, capture: 'editor-draft-phone' },
        }} />}>
        <p>Write once, choose the accounts and tailor each version. Check the wording and time before you schedule. Your draft saves as you write.</p>
        <Link href="/#write" className={STANDALONE_LINK}>Try writing a post</Link>
      </Stage>,
    },
    {
      id: 'drafts', label: 'Review drafts',
      content: <Stage art="approval" title="Review an assistant’s proposed draft" caption="Approvals in Builtiz with a sample Bluesky draft."
        preview={<GuideImage image={approvals} capture="approvals-chatgpt-phone" label="Enlarge the Approvals screenshot" />}>
        <p>Using an AI assistant? Choose “Drafts only” to review its suggestions in Approvals and decide when to post.</p>
        {assistantsShown ? <Link href="/assistants" className={STANDALONE_LINK}>See how to connect an AI assistant</Link> : null}
      </Stage>,
    },
    {
      id: 'calendar', label: 'See the calendar',
      content: <Stage art="calendar" title="See the week at a glance" wide caption="The Builtiz calendar with sample Bluesky posts. Tap or click to enlarge."
        preview={<GuideImage image={calendarWeek} capture="calendar-week" label="Enlarge the calendar screenshot" cuts={{
          tablet: { image: calendarWeekTablet, capture: 'calendar-week-tablet' },
          phone: { image: calendarWeekPhone, capture: 'calendar-week-phone' },
        }} />}
        practice={<CalendarPractice />}>
        <p>See upcoming posts and drafts together. On smaller screens, tap a date to jump to that day’s posts. Open a scheduled post to check its details or change its time.</p>
        <Link href="/use-cases#event" className={STANDALONE_LINK}>See an event and reminder example</Link>
      </Stage>,
    },
    {
      id: 'delivery', label: 'Check delivery',
      content: <Stage art="approval" title="Know what happened to each post" wide caption="A failed Bluesky post in a sample workspace. Nothing was posted."
        preview={<GuideImage image={delivery} capture="editor-delivery" label="Enlarge the delivery screenshot" cuts={{
          tablet: { image: deliveryTablet, capture: 'editor-delivery-tablet' },
          phone: { image: deliveryPhone, capture: 'editor-delivery-phone' },
        }} />}
        practice={<div className="mx-auto max-w-[36rem]"><DeliveryExample /></div>}>
        <p>A failed post and a missing confirmation need different actions. Check the network before trying again so that people don’t see duplicate messages.</p>
        <p>Open the sample Discord channel to see how you can resolve the uncertain result.</p>
      </Stage>,
    },
    {
      id: 'workspace', label: 'Dashboard with posts',
      content: <Stage art="calendar" title="See your workspace as your work grows" wide caption="The Builtiz dashboard with sample drafts and posts for one Bluesky account."
        preview={<GuideImage image={workspaceActive} capture="workspace-active" label="Enlarge the dashboard with posts screenshot" cuts={{
          tablet: { image: workspaceActiveTablet, capture: 'workspace-active-tablet' },
          phone: { image: workspaceActivePhone, capture: 'workspace-active-phone' },
        }} />}>
        <p>Return to Dashboard to see upcoming posts, results and posts that need your attention. Open an item to pick up where you left off.</p>
        <p>As you write and schedule, your workspace fills with your own work.</p>
      </Stage>,
    },
  ];
  return (
    <article className={styles.page}>
      <header className={`${band.band} ${styles.hero}`}>
        <div>
          <h1>Explore the Builtiz workspace</h1>
          <p>Write a post, tailor it for your networks and follow it through delivery. Try it with sample accounts, no sign-in needed.</p>
          <div className={styles.actions}>
            <Button asChild data-main="" size="hero"><a href="#demo">Try the full demo <ArrowDown aria-hidden="true" /></a></Button>
            <Link href="#workspace-tour" className={STANDALONE_LINK}>Explore the app screens <ArrowRight aria-hidden="true" className="ml-2 size-4" /></Link>
          </div>
        </div>
        <FlightArt scene="calendar" className="mx-auto w-full max-w-[29rem] max-sm:max-w-[14rem]" />
      </header>
      <PublishingDemo appUrl={readSiteSettings(process.env).appUrl} />
      <ProductTour stages={stages} />
      <noscript><p className="mt-4 text-body text-ink-secondary">Enable JavaScript to explore the other screens. You can still visit the network guides and compare plans.</p></noscript>
      <DeliveryDecision />
      <section className={styles.reuse} aria-labelledby="reuse-workspace">
        <h2 id="reuse-workspace">Keep your work ready for next time</h2>
        <p>Bring the same formats, photos and audiences into your next draft.</p>
        <div className={styles.reuseGrid}>
          {[
            { art: 'templates', name: 'Start with a template', description: 'Save a format you like and turn it into a new draft whenever you have news.', prompt: 'weekly', label: 'See a template example' },
            { art: 'media', name: 'Reuse a photo', description: 'Find a photo from an earlier post and use it again if it’s still available.', prompt: 'reuse', label: 'See a media request' },
            { art: 'groups', name: 'Choose an account group', description: 'Group accounts you often post to together so you can select them at once.', prompt: 'group', label: 'See an account group example' },
          ].map(({ art, name, description, prompt, label }) => (
            <article key={art}>
              <Image src={`/brand/story/${art}.svg`} alt="" width={106} height={89} unoptimized />
              <h3>{name}</h3>
              <p>{description}</p>
              {assistantsShown ? <Link href={`/assistants#${prompt}`} className={STANDALONE_LINK}>{label} <ArrowRight aria-hidden="true" className="ml-2 size-4 shrink-0" /></Link> : null}
            </article>
          ))}
        </div>
      </section>
      <section aria-labelledby="tour-next" className={styles.finish}>
        <div>
          <h2 id="tour-next">See what fits your accounts</h2>
          <p>Try two versions of your own post, then compare the plans for the accounts you want to connect.</p>
          <div className={styles.actions}>
            <Button asChild data-main="" size="hero"><Link href="/tools/social-post-checker">Check a post for free <ArrowRight aria-hidden="true" /></Link></Button>
            <Link href="/pricing" className={STANDALONE_LINK}>Compare plans <ArrowRight aria-hidden="true" className="ml-2 size-4" /></Link>
          </div>
        </div>
        <Image src="/brand/story/signup.webp" alt="" width={960} height={640} unoptimized />
      </section>
    </article>
  );
}
