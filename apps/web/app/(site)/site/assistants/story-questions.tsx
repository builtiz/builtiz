import { wordsWithCode } from '@/components/command-words';
import { CopyText } from '@/components/site/copy-text';
import { HelpRow } from '@/components/site/guide-help';
import { TextLink } from '@/components/site/text-link';
import { MCP_REDISCOVER, MCP_REQUIREMENTS, MCP_SAVED_ACCESS, withAddress } from '@/lib/assistant-step';
import { ASSISTANT_CAN, DISCONNECT_IN_BUILTIZ, isMcpAddress } from '@/lib/site-assistant-pages';
import { SIGN_IN_ADDRESS, type Assistant } from '@/lib/site-assistants';
import { liveNetworks, networksAnswer, X_ASSISTANT_ACCESS } from '@/lib/site-claims';
import { NETWORKS_HREF } from '@/lib/site-networks';
import { pricingStatus } from '@/lib/site-pricing';
import styles from './assistant-story.module.css';

type Props = { assistant?: Assistant; address: string; app?: string | null };

export function StoryQuestions({ assistant, address, app }: Props) {
  const name = assistant?.name ?? 'my assistant';
  const networks = liveNetworks();
  const needsSignIn = assistant?.step.copy?.includes(SIGN_IN_ADDRESS);
  const recoveryAddress = needsSignIn ? withAddress(SIGN_IN_ADDRESS, address) : address;
  return (
    <section className={styles.questions} id="questions" aria-labelledby="help">
      <div>
        <h2 id="help">Common questions</h2>
        <p>Still need help?</p>
        <TextLink href="/support">Get support from Builtiz →</TextLink>
      </div>
      <div>
        <HelpRow title="Can I try it without a Builtiz account?">
          <p>Yes. <a href="#example">Try a draft</a> or <a href="#journey">follow a sample delivery</a>. Nothing is sent to a social account.</p>
          <p>You can also use the <TextLink href="/tools/social-media-bio-generator#skills">free AI writing skills</TextLink> in your own chat.</p>
          {needsSignIn ? (
            <p>Sign in to Builtiz to preview, save or schedule posts from {name}.</p>
          ) : (
            <p>If your assistant supports it, you can preview a post without signing in to Builtiz. Ask “Use Builtiz to preview the post ‘Hello’.”
              Sign in to Builtiz to save drafts or schedule posts.</p>
          )}
        </HelpRow>
        <HelpRow title="Does Builtiz charge extra for AI?">
          <p>No extra AI fees from Builtiz. You use your own assistant and your usual AI plan limits apply. You can also write each version yourself.</p>
          <p><TextLink href="/pricing">See Builtiz plans and posting limits →</TextLink></p>
        </HelpRow>
        {assistant ? (
          <HelpRow title={`What do I need to use ${name}?`}>
            <p>{assistant.method === 'command' ? 'You need access to the command line tool.' : 'Your plan and workspace must allow custom connections.'} Check <TextLink href={assistant.source.url}>{name}’s current requirements</TextLink> before you connect.</p>
          </HelpRow>
        ) : (
          <HelpRow title="What if my assistant isn’t listed?">
            <p>{MCP_REQUIREMENTS} Check your assistant’s instructions for plan or workspace restrictions. {isMcpAddress(address) ? <a href="#other-assistants">Use the general MCP setup.</a> : null}</p>
          </HelpRow>
        )}
        {isMcpAddress(address) ? (
          <HelpRow title="Having trouble connecting?">
            <p>{MCP_REDISCOVER}</p>
            {assistant?.recovery ? <p>{wordsWithCode(assistant.recovery)}</p> : null}
            <p>Check the <a href="#setup">setup steps</a>, finish signing in and repeat the <a href="#check">connection check</a>. A free preview alone doesn’t confirm a connection.</p>
            {assistant?.method ? <CopyText kind="address" text={recoveryAddress} what="the Builtiz MCP address" /> : null}
          </HelpRow>
        ) : null}
        <HelpRow title="Why does the check say I have no accounts?">
          <p>An empty list means the connection worked. Open Social accounts in Builtiz, connect a social account and repeat the check.</p>
        </HelpRow>
        {networks.length ? (
          <HelpRow title="Which networks does Builtiz support?">
            <p>{networksAnswer(networks.map(({ name }) => name), pricingStatus() === 'open')} <TextLink href={NETWORKS_HREF}>See network guides</TextLink>.</p>
          </HelpRow>
        ) : null}
        <HelpRow title={`Can ${name} see my social passwords?`}>
          <p>Connect each network in Builtiz. Your assistant uses the permissions you approve. Never paste a social password or access key into a chat.</p>
        </HelpRow>
        <HelpRow title={`Can ${name} post without asking me?`}>
          <p>With “Drafts only”, your assistant can’t schedule or post. If you allow scheduling, your assistant can post to the accounts you select. Builtiz tells your assistant to ask first but can’t confirm your answer in chat. {X_ASSISTANT_ACCESS} <a href="#permissions">Compare permissions</a>.</p>
        </HelpRow>
        <HelpRow title="Why can’t my assistant read templates or account groups?">
          <p>{MCP_SAVED_ACCESS}</p>
          {app ? <p><TextLink href={`${app}/settings#ai-assistants`}>Open AI assistant settings →</TextLink></p> : null}
        </HelpRow>
        <HelpRow title="Can I reuse a file from another post?">
          <p>Yes, if the file still exists in your account and is eligible for reuse. Ask your assistant to add it to an unscheduled draft. If the file is gone, upload a new copy in Builtiz.</p>
        </HelpRow>
        <HelpRow title="How many requests can my assistants make?"><p>{ASSISTANT_CAN[3]} Plan limits on posts still apply.</p></HelpRow>
        <HelpRow title="Can I undo a post?">
          {assistant?.id === 'gemini' ? <p>Closing Gemini doesn’t cancel a scheduled post. If Gemini asks to unschedule it, check the request and choose “Allow once”. If the post is still in Scheduled, open its menu in Builtiz and choose “Move to drafts”.</p> : null}
          {assistant?.id === 'mistral-vibe' ? <p>Review each request to schedule or unschedule and choose “Allow once”. If Vibe can’t confirm the cancellation, check Scheduled in Builtiz. If the post is still there, open its menu and choose “Move to drafts”.</p> : null}
          {assistant?.id === 'opencode' ? <p>If OpenCode can’t confirm the cancellation, check Scheduled in Builtiz. If the post is still there, open its menu and choose “Move to drafts”.</p> : null}
          <p>When an assistant uses Post now, Builtiz waits five minutes. Unschedule it in Calendar during that window. For a later time, unschedule before it posts. You can’t recall a delivered post.</p>
        </HelpRow>
        <HelpRow title="What if one network fails?">
          <p>Check each destination in Calendar. Leave confirmed deliveries alone. If you’re unsure whether a post was delivered, check that network before trying again to avoid a duplicate.</p>
        </HelpRow>
        {assistant?.id === 'claude' ? (
          <HelpRow title="Can Claude write launch posts without Builtiz?">
            <p>Yes. Add the free <TextLink href="/tools/claude-launch-post-skill">launch post skill</TextLink> to Claude and copy the posts from your chat.</p>
          </HelpRow>
        ) : null}
        <HelpRow title={`How do I disconnect ${name}?`}>
          <p>{DISCONNECT_IN_BUILTIZ}</p>
          <p>Review scheduled posts in {app ? <TextLink href={`${app}/calendar`}>Calendar</TextLink> : 'Calendar'} and unfinished assistant drafts in{' '}
            {app ? <TextLink href={`${app}/approvals`}>Approvals</TextLink> : 'Approvals'} before disconnecting.</p>
        </HelpRow>
      </div>
    </section>
  );
}
