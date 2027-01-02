import { NewAssistant } from '@/components/new-assistant';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowDown, ArrowUp, MessagesSquare } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import { BlueskyMark, DiscordMark } from '@/components/network-mark';
import { AssistantTasks } from '@/components/site/assistant-tasks';
import { AssistantLogo } from '@/components/assistant-logo';
import { ClosedLine } from '@/components/site/closed-line';
import { CopyText } from '@/components/site/copy-text';
import { DraftExample } from '@/components/site/draft-example';
import { GuideSwitch } from '@/components/site/home-example';
import { LaunchReminder, StartFreeLink } from '@/components/site/launch-button';
import { pricingStatus } from '@/lib/site-pricing';
import { sampleChoices } from '@/components/site/draft-pair';
import { DraftSelection } from '@/components/site/draft-selection';
import { AssistantMascot, featuredGuides } from '@/components/site/assistant-mascot';
import { PairPreview } from '@/components/site/pair-preview';
import { FlightArt } from '@/components/flight-art';
import { NetworkIcon } from '@/components/site/network-icon';
import { draftChatInstruction, setupAction } from '@/lib/assistant-step';
import { assistantSample } from '@/lib/site-assistant-stories';
import { preferred } from '@/lib/site-story-drafts';
import { StoryExample, StoryPrompts } from '@/components/site/story-example';
import { Capabilities, NetworkExplorer, PublishingJourney } from '@/components/site/story-sections';
import { TextLink } from '@/components/site/text-link';
import { approvalsHref, isMcpAddress } from '@/lib/site-assistant-pages';
import { assistantHref, ASSISTANTS_WORDS, type Assistant } from '@/lib/site-assistants';
import { ASSISTANT_STATS_NOTICE, emailListOpen, liveNetworks, phaseFrom, X_ASSISTANT_ACCESS } from '@/lib/site-claims';
import { sampleTopics } from '@/lib/site-draft-examples';
import { ExtraExamplePanel } from './extra-example';
import { FirstDraftPreview, firstDraftNetworks } from './first-draft-preview';
import { GuideList } from './guide-list';
import { Setup } from './setup';
import { StoryQuestions } from './story-questions';
import { StoryDisclosure } from './story-disclosure';
import styles from './assistant-story.module.css';

type StoryProps = {
  assistant?: Assistant;
  shown: Assistant[];
  address: string;
  appUrl?: string | null;
};

function Directory({ shown, assistant }: Pick<StoryProps, 'shown' | 'assistant'>) {
  if (!shown.length) return null;
  return (
    <nav className={styles.directory} id="assistants" aria-labelledby="directory-title">
      <div className={styles.wrap}>
        <h2 id="directory-title">{assistant ? 'Where else can you use Builtiz?' : 'Choose your assistant'}</h2>
        <p>Choose where you already work. Your drafts stay in Builtiz.</p>
        <GuideList guides={shown.map((one) => {
          const current = one.id === assistant?.id;
          return {
            id: one.id,
            name: one.name,
            link: (
              <Link prefetch={false} href={current ? '#setup' : assistantHref(one)}>
                <span><AssistantLogo id={one.id} size="directory" /></span>
                <div>
                  <h3>{one.name}<NewAssistant id={one.id} className="ml-2" /></h3>
                  <p>{assistantSample(one.id)?.description ?? 'Connect this assistant to your Builtiz account.'}</p>
                  <strong>{current ? 'See setup ↑' : `Open ${one.name} guide →`}</strong>
                </div>
              </Link>
            ),
          };
        })} />
        <Link className={styles.link} href={assistant ? '/assistants#other-assistants' : '#other-assistants'}>Set up another MCP client →</Link>
      </div>
    </nav>
  );
}

function BrandIcon() {
  return <Image src="/brand/icon.svg" alt="" width={30} height={30} unoptimized />;
}

function HeroArt() {
  const networks = liveNetworks();
  return (
    <div className={styles.heroArt}>
      <FlightArt scene="assistant" />
      <div className={styles.heroNetworkRow} role="group" aria-label="Jump to a network example">
        {preferred.map((network) => {
          const item = networks.find((one) => one.network === network);
          return item ? (
            <a key={item.network} href={`#draft-${item.network}`}
              aria-label={`Preview the ${item.name} draft${network === 'x' ? ' (paid plan)' : ''}`}>
              <NetworkIcon network={item.network} />
              <span>{item.name}</span>
            </a>
          ) : null;
        })}
      </div>
    </div>
  );
}

function Permissions({ assistant }: Pick<StoryProps, 'assistant'>) {
  const name = assistant?.name ?? 'your assistant';
  return (
    <>
      <section className={styles.permissions} id="permissions">
        <div className={styles.wrap}>
          <h2>Can {name} post for me?</h2>
          <p>Only if you allow it. Start with drafts, then decide which accounts {name} can post to.</p>
          <p className={styles.permissionScope}>Both choices let your assistant see connected accounts, read posts and drafts in Builtiz and edit drafts.</p>
          <div className={styles.modes}>
            <article>
              <div><Image src="/brand/story/approval.svg" alt="" loading="eager" width={78} height={66} unoptimized /><small>Default for new connections</small></div>
              <h3>Drafts only</h3>
              <p>Review the saved drafts in Approvals and choose when to post yourself. Your assistant can’t schedule or post with this permission.</p>
            </article>
            <article>
              <div><Image src="/brand/story/calendar.svg" alt="" loading="eager" width={78} height={66} unoptimized /><small>Optional per account</small></div>
              <h3>Allow scheduling</h3>
              <p>{assistant?.name ?? 'Your assistant'} can schedule, post and unschedule only on the accounts you select. Builtiz can’t see what you agreed to in chat.</p>
              <p>Unschedule in Calendar before posting starts.</p>
            </article>
          </div>
          <dl className={styles.accessNotes}>
            <div><dt>X accounts</dt><dd>{X_ASSISTANT_ACCESS}</dd></div>
            <div><dt>Public stats</dt><dd>{ASSISTANT_STATS_NOTICE}</dd></div>
          </dl>
          <details className={styles.more}>
            <summary>Access to templates and groups</summary>
            <p className={styles.note}>Turn on access under AI assistants in Settings. It starts off and resets when you approve the connection again. It doesn’t grant posting access.</p>
          </details>
        </div>
      </section>
      <StoryDisclosure title="How does the connection work?" summary="MCP and delivery">
        <section className={styles.protocol} id="how">
          <div className={styles.wrap}>
            <div>
              <h2>How does {name} talk to Builtiz?</h2>
              <p>{assistant?.name ?? 'Your assistant'} writes the words. Builtiz saves the draft, checks each network’s rules and handles scheduled delivery.</p>
              <details>
                <summary>What does MCP mean?</summary>
                <p>MCP is a shared standard that lets an assistant use tools in another app. The server address tells {name} where to send requests. You sign in to Builtiz and choose what to allow.</p>
              </details>
              <a className={styles.link} href="#main">Back to the guide ↑</a>
            </div>
            <div className={styles.flow}>
              <div>
                {assistant ? <AssistantLogo id={assistant.id} size="directory" /> : <MessagesSquare aria-hidden="true" />}
                <span><strong>{assistant?.name ?? 'Your assistant'}</strong><small>Writes versions from your request</small></span>
              </div>
              <p>↓ MCP connection</p>
              <div><BrandIcon /><span><strong>Builtiz</strong><small>Saves drafts and checks each version</small></span></div>
              <p>↓ Only when scheduled</p>
              <div><Image src="/brand/story/calendar.svg" alt="" loading="eager" width={46} height={39} unoptimized /><span><strong>Your social accounts</strong><small>Receive the versions you selected</small></span></div>
            </div>
          </div>
        </section>
      </StoryDisclosure>
    </>
  );
}

function ExtraExample({ assistant }: Pick<StoryProps, 'assistant'>) {
  const pair = firstDraftNetworks();
  const chat = draftChatInstruction(assistant?.id);
  const networks = liveNetworks();
  return (
    <ExtraExamplePanel>
      {!pair ? (
        <section>
          <h2 id="first-draft-title" className="text-step">Your first draft request</h2>
          {chat ? <p>After connecting, {chat} and send this message.</p> : null}
          <CopyText inCard joined kind="message" text="Save a draft in Builtiz about my next product update. Don’t schedule or post." what="the example draft request" />
          <p>Find your saved draft in Approvals.</p>
        </section>
      ) : assistant ? (
        <FirstDraftPreview linkToGuides assistant={assistant.id} heading="Your first draft request" copyPrompt />
      ) : (
        <div id="first-draft-title">
          <DraftExample topics={sampleTopics(networks.map(({ name }) => name))} bluesky={pair.bluesky.name}
            discord={pair.discord.name} blueskyMark={<BlueskyMark className="size-5" />} discordMark={<DiscordMark className="size-5" />} />
        </div>
      )}
    </ExtraExamplePanel>
  );
}

export function AssistantStory({ assistant, address, appUrl, shown }: StoryProps) {
  const sample = assistantSample(assistant?.id);
  const configured = isMcpAddress(address);
  const shortcut = setupAction(assistant, address);
  const prelaunch = phaseFrom(process.env.SIGNUPS) === 'prelaunch';
  const app = prelaunch ? null : appUrl;
  const launch = prelaunch && emailListOpen();
  const approvals = approvalsHref({ prelaunch, appUrl });
  const pair = firstDraftNetworks();
  const guides = shown.map((one) => ({ id: one.id, name: one.name, href: assistantHref(one) }));
  const featured = assistant ? [] : featuredGuides(guides);
  const choices = sampleChoices(assistant ? guides.filter(one => one.id === assistant.id) : guides);
  const setup = !configured ? '#unavailable' : !assistant && shown.length ? '#assistants' : '#setup';
  return (
    <DraftSelection {...choices} guide>
    <article className={styles.story}>
      <header className={styles.hero} data-assistant={assistant?.id}>
        <div className={styles.intro}>
          <div className={styles.copy}>
            <div className={styles.pair}>
              {assistant ? <><AssistantLogo id={assistant.id} size="directory" />{assistant.name}</> : <><MessagesSquare aria-hidden="true" /> AI assistants</>}
              <span>+</span><BrandIcon /> Builtiz
            </div>
            <h1>{sample?.title ?? (assistant ? 'Turn one prompt into social posts' : ASSISTANTS_WORDS.title)}</h1>
            <p>{sample?.lead ?? (assistant ? `Ask ${assistant.name} for a draft for each network. Review and schedule in Builtiz.` : ASSISTANTS_WORDS.lead)}</p>
            <div className={styles.actions}>
              <a data-slot="button" data-main="" className={`${buttonVariants()} ${styles.exampleLink}`} href="#example">Try an example <ArrowDown size={19} aria-hidden="true" /></a>
              {assistant?.id === 'claude' && shortcut?.prefilled ? (
                <a className={styles.link} href={shortcut.href} target="_blank" rel="noopener noreferrer">
                  {shortcut.label} <span aria-hidden="true">↗</span><span className="sr-only"> (opens in a new tab)</span>
                </a>
              ) : <a className={styles.link} href={setup}>{!assistant && shown.length ? 'Choose an assistant' : 'See setup steps'}</a>}
            </div>
            {configured && assistant ? <p className={styles.returning}>Already connected? <a href="#first-draft-title">Copy a draft request</a>.</p> : null}
            <div className={styles.free}>No sign-up needed to try the example. {assistant ? <Link href="/pricing">No extra AI fees from Builtiz.</Link> : null}<ClosedLine /></div>
          </div>
          {featured.length > 0 ? <AssistantMascot guides={featured} eager /> : assistant && choices.clients.length && choices.networks.length
            ? <PairPreview mode="guide" paidAvailable={pricingStatus() === 'open'} />
            : <HeroArt />}
        </div>
      </header>
      {assistant ? (
        <div className={styles.switcher}>
          <GuideSwitch group="assistants" id={assistant.id} guides={guides} linksInExample={pair ? [pair.bluesky.href, pair.discord.href] : []} />
        </div>
      ) : <Directory shown={shown} />}
      <nav className={styles.jumps} aria-label="In this guide">
        <a href="#example">Example</a>
        <a href={configured ? '#setup' : '#unavailable'}>{assistant?.id === 'claude' && shortcut?.prefilled ? 'See setup steps' : 'Setup'}</a>
        <a href="#permissions">Permissions</a>
        <a href="#questions">FAQ</a>
      </nav>
      <div id="draft-example">
        <StoryExample assistant={assistant} />
        <AssistantTasks />
      </div>
      <p className="mx-auto mt-5 w-[90%] text-center">
        <Link href="/use-cases" className={styles.link}>See examples for different audiences →</Link>
      </p>
      {configured ? (
        <>
          {assistant || !shown.length ? (
            <div id={assistant ? undefined : 'other-assistants'}><Setup assistant={assistant} address={address} /></div>
          ) : (
            <StoryDisclosure id="other-assistants" title="Set up another assistant" summary="General MCP setup"><Setup address={address} /></StoryDisclosure>
          )}
          <div className={styles.try} id="try">
            <p>Choose “Drafts only” when you connect. Find your saved draft in {approvals ? <TextLink href={approvals}>Approvals</TextLink> : 'Approvals'}.</p>
            {!assistant ? <p>You need a Builtiz account to save drafts. No social account needed. {prelaunch ? null : 'Choose Create account when you connect.'}</p> : null}
            <ExtraExample assistant={assistant} />
          </div>
        </>
      ) : <p id="unavailable" className={styles.try}>Setup is unavailable right now. <TextLink href="/support">Get help</TextLink>.</p>}
      <Permissions assistant={assistant} />
      <StoryDisclosure title="What you can ask your assistant" summary="Draft, reuse media and work with templates">
        <Capabilities assistant={assistant} guide />
      </StoryDisclosure>
      {liveNetworks().length ? (
        <StoryDisclosure title="Social network details" summary="Account types and individual guides"><NetworkExplorer assistant={assistant} guide /></StoryDisclosure>
      ) : null}
      <StoryDisclosure title="Prompts to copy" summary="Practical requests to start a draft"><StoryPrompts assistant={assistant} /></StoryDisclosure>
      {liveNetworks().some(({ network }) => network === 'linkedin') && liveNetworks().some(({ network }) => network === 'discord') ? (
        <StoryDisclosure title="Follow a sample delivery" summary="Draft, scheduling and posting results">
          <PublishingJourney assistant={assistant} guide />
        </StoryDisclosure>
      ) : null}
      <p className={styles.tour}><Link href="/tour#demo" className={styles.link}>Try the full demo →</Link></p>
      {assistant ? (
        <StoryDisclosure title="Other AI assistant guides"><Directory shown={shown} assistant={assistant} /></StoryDisclosure>
      ) : null}
      <StoryDisclosure title="Common questions and help"><StoryQuestions assistant={assistant} address={address} app={app} /></StoryDisclosure>
      <section className={styles.finish} id="finish">
        <div className={styles.wrap}>
          <div>
            <h2>Ready to try your own idea?</h2>
            <p>{launch ? 'Try a post in the editor today. Leave your email to hear when Builtiz opens.' : 'Try your first post in the editor and check how it reads on each network.'}</p>
            <div className={styles.actions}>
              {app ? <StartFreeLink main href={`${app}/create-account`} className={buttonVariants()} /> : null}
              <Link data-slot="button" data-main="" className={app ? styles.link : buttonVariants()} href="/#write">Try the editor →</Link>
              {launch ? <LaunchReminder className={styles.link} /> : null}
            </div>
          </div>
          <Image src="/brand/story/signup.webp" alt="" width={960} height={640} unoptimized />
        </div>
      </section>
      <a className={styles.back} href="#main">Back to top <ArrowUp size={16} aria-hidden="true" /></a>
    </article>
    </DraftSelection>
  );
}
