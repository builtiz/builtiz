import { GuideSwitch } from '@/components/site/home-example';
import { MessageCircleQuestion } from 'lucide-react';
import { GuideIntro } from '@/components/site/guide-intro';
import { AssistantLogo } from '@/components/site/assistant-logo';
import { HelpRow } from '@/components/site/guide-help';
import type { ReactNode } from 'react';
import { wordsWithCode } from '@/components/command-words';
import { ClosedLine } from '@/components/site/closed-line';
import { CopyText } from '@/components/site/copy-text';
import styles from '@/components/site/draft-example.module.css';
import { Bullets, H2_REFERENCE, LEAD } from '@/components/site/site-pieces';
import { TextLink } from '@/components/site/text-link';
import { CHOICES } from '@/lib/assistants';
import { ASSISTANT_CAN, DISCONNECT_IN_BUILTIZ, type AssistantPage, type ConnectStep } from '@/lib/site-assistant-pages';
import { type Assistant } from '@/lib/site-assistants';
import { GuideImage } from '@/components/site/guide-image';
import { FirstDraftPreview, firstDraftNetworks } from '../first-draft-preview';
import { GuideExamples } from './guide-examples';
import { ALLOW_PICTURES } from './pictures';

type GuideProps = {
  assistant: Assistant;
  page: AssistantPage;
  connect: NonNullable<AssistantPage['connect']>;
  heading: string;
  account: string;
  address: string;
  reviewLinks: { calendar: string; approvals: string } | null;
  renderStep: (step: ConnectStep, number: number) => ReactNode;
  fixes: ReactNode;
  faq: AssistantPage['faq'];
};

function Permissions({ name }: { name: string }) {
  return (
    <>
      <dl className="my-4 space-y-3 border-l-2 border-input-edge/50 pl-4 text-lead leading-6">
        <div>
          <dt className="font-bold">{CHOICES[0].label}</dt>
          <dd className="text-ink-secondary">Choose which accounts {name} can post to.</dd>
        </div>
        <div>
          <dt className="font-bold">{CHOICES[1].label}</dt>
          <dd className="text-ink-secondary">{name} can read posts and edit drafts. You schedule or post them yourself.</dd>
        </div>
      </dl>
      <p className="mb-2 text-lead">New connections start with scheduling enabled. Existing connections use your saved choice.</p>
      <p className="text-lead">Check your choices and press <strong>Allow</strong>.</p>
    </>
  );
}

/** One walkthrough for terminal commands, forms and browser setup. The public route still checks test freshness. */
export function ConnectionGuide({ assistant, page, connect, heading, account, address, reviewLinks, renderStep, fixes, faq }: GuideProps) {
  const { id, name } = assistant;
  const { steps, guide, tryIt } = connect;
  const existingConnection = guide.shortcut;
  const draftNetworks = firstDraftNetworks();
  const permissionScreen = steps.some((step) => step.kind === 'allow') && ALLOW_PICTURES[id];
  return (
    <article className="mx-auto max-w-[66rem] pt-4 pb-16 [overflow-wrap:anywhere] sm:pt-6 sm:pb-24">
      <GuideSwitch group="assistants" id={id} linksInExample={draftNetworks ? [draftNetworks.bluesky.href, draftNetworks.discord.href] : []} />
      <GuideIntro source={<AssistantLogo id={id} size="directory" />}>
        <h1 className="text-hero-phone text-balance sm:text-hero">{heading}</h1>
        <p className={`mt-2 ${LEAD}`}>{page.lead}</p>
        <p className="mt-1 text-lead leading-6">Use your existing AI plan. No extra AI fees from Builtiz.</p>
        <ClosedLine />
        {existingConnection ? <p className="mt-2 text-body"><TextLink href="#check">Check your connection first</TextLink></p> : null}
      </GuideIntro>
      <FirstDraftPreview linkToGuides assistant={id} />
      <div className="mt-4 rounded-2xl border border-input-edge/40 px-4 py-3 text-lead leading-6">
        <p><strong>Drafts only</strong> lets you schedule and post each draft yourself.</p>
        <p className="mt-1"><strong>Allow scheduling</strong> lets {name} post to the accounts you select. Builtiz can’t see what you agreed to in chat.</p>
      </div>

      <section id="connect" aria-label={`Connect in ${steps.length} steps`} className="mt-6 scroll-mt-24 overflow-hidden rounded-3xl border border-input-edge/25 bg-card shadow-card sm:mt-8">
        <div className={permissionScreen ? 'grid items-stretch lg:grid-cols-[1.5fr_1fr]' : ''}>
          <div className="min-w-0 p-5 sm:p-8">
            <p className="text-lead leading-6 text-ink-secondary">{account} {page.before}</p>
            {existingConnection ? (
              <p className="mt-1 text-lead leading-6">{existingConnection}</p>
            ) : null}
            <ol role="list" className="mt-6 divide-y divide-input-edge/30">
              {steps.map((step, index) => (
                <li key={step.title} className="grid grid-cols-[2rem_minmax(0,1fr)] items-center gap-x-3 py-6 first:pt-0 last:pb-0">
                  <span aria-hidden="true" className="flex size-8 items-center justify-center rounded-full bg-foreground text-title font-bold text-card">{index + 1}</span>
                  <h2 className="text-step leading-7"><span className="sr-only">{`Step ${index + 1}. `}</span>{step.title}</h2>
                  <div className="col-span-2 min-w-0 sm:col-span-1 sm:col-start-2">
                    {step.kind === 'allow' ? (
                      <>
                        <p className="mt-2 text-lead leading-6">{step.line}</p>
                        <Permissions name={name} />
                        {step.prints || step.see ? <p className="mt-2 text-lead leading-6 text-ink-secondary">{step.see ? wordsWithCode(step.see) : null} {step.prints ? <samp className="font-mono text-body text-foreground">“{step.prints}”</samp> : null}</p> : null}
                      </>
                    ) : renderStep(step, index + 1)}
                  </div>
                </li>
              ))}
            </ol>
          </div>
          {permissionScreen ? (
            <figure className={`${styles.paper} flex flex-col items-center justify-center gap-4 p-5 sm:p-8`}>
              <GuideImage image={permissionScreen} capture={`allow-${id}`} label="Enlarge the permissions screenshot" />
              <figcaption className="text-center text-body leading-5 text-ink-secondary">Sample permission request</figcaption>
            </figure>
          ) : null}
        </div>
        <section aria-labelledby="check" className="bg-foreground p-5 text-card selection:bg-card selection:text-foreground sm:px-8 sm:py-7">
          <h2 id="check" className={`flex scroll-mt-28 items-center gap-3 ${H2_REFERENCE}`}>
            <MessageCircleQuestion aria-hidden="true" className="size-6 shrink-0" />Check your connection
          </h2>
          <div className="mt-3 grid items-center gap-3 lg:grid-cols-[1fr_1.65fr] lg:gap-8">
            <p className="text-lead leading-6">{wordsWithCode(tryIt.line)}</p>
            <div className="min-w-0 text-foreground"><CopyText inCard kind="message" text={tryIt.prompt} joined what="the connection check" /></div>
          </div>
          <p className="mt-3 text-lead leading-6 text-card/85">You’re connected if {name} lists your accounts or says you haven’t connected any yet. This check doesn’t save or post anything.</p>
        </section>
      </section>

      <GuideExamples assistant={assistant} />

      <section aria-labelledby="help" className="mt-10 grid gap-4 border-t border-input-edge/50 pt-7 lg:grid-cols-[1fr_2fr] lg:gap-10">
        <h2 id="help" className={H2_REFERENCE}>Need help?</h2>
        <div className="min-w-0 divide-y divide-input-edge/30 border-b border-input-edge/30 lg:-mt-3">
          <HelpRow title={`Can ${name} post without asking me?`}>
            <p>With “Drafts only”, {name} can’t schedule or post. With scheduling enabled, {name} can post to the accounts you select. Builtiz can’t see your chat.</p>
            <Bullets className="mt-3" lines={[ASSISTANT_CAN[0], ASSISTANT_CAN[3]]} />
          </HelpRow>
          {fixes ? <HelpRow title="Having trouble connecting?">{fixes}</HelpRow> : null}
          {faq.map(({ q, a, lines }) => (
            <HelpRow key={q} title={q}>
              <p>{wordsWithCode(a)}</p>
              {lines ? <CopyText kind="lines" text={lines} what="the settings lines" /> : null}
            </HelpRow>
          ))}
          {steps[0]?.kind === 'command' && !faq.some((item) => item.lines) ? (
            <HelpRow title="What is the Builtiz MCP address?"><CopyText kind="address" text={address} what="the Builtiz MCP address" /></HelpRow>
          ) : null}
          {id === 'claude' ? (
            <HelpRow title={`Can ${name} write launch posts without Builtiz?`}>
              <p>Yes. Add the free <TextLink href="/tools/claude-launch-post-skill">launch post skill</TextLink> to {name} and copy the posts from your chat.</p>
            </HelpRow>
          ) : null}
          <HelpRow title={`How do I disconnect ${name}?`}>
            <p>{DISCONNECT_IN_BUILTIZ}</p>
            <p className="mt-3">
              Review scheduled posts in {reviewLinks ? <TextLink href={reviewLinks.calendar}>Calendar</TextLink> : 'Calendar'} and unfinished assistant drafts in{' '}
              {reviewLinks ? <TextLink href={reviewLinks.approvals}>Approvals</TextLink> : 'Approvals'} before disconnecting.
            </p>
            <p className="mt-3">{wordsWithCode(page.disconnect)}</p>
          </HelpRow>
        </div>
      </section>
    </article>
  );
}
