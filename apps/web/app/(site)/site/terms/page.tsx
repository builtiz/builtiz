import type { Metadata } from 'next';
import { A, LegalPage, List, P, type LegalSection } from '@/components/site/legal-page';
import { CONTACT_EMAIL, FEATURES, HOSTED_NETWORKS, reviewLine, reviewNetworks } from '@/lib/site-claims';
import { CANCEL_CONSEQUENCES, CANCEL_FALLBACK, CANCEL_PLAN_DETAILS, CANCEL_PLAN_PATH, CANCEL_ROUTE_LABEL, CANCEL_ROUTE_PREFIX, CANCEL_ROUTE_SUFFIX, CANCEL_TIMING } from '@/lib/site-cancellation';
import { ASSISTANT_REQUEST_DETAILS, dailyAssistantExample } from '@/lib/site-pricing';
import { pageMetadata } from '@/lib/site-map';
import { readSiteSettings } from '@/lib/site-host';

/**
 * The terms of service (builtiz.com/terms), drafted 26 Nov 2026 under the 25 Nov decisions: no personal name, the
 * governing law (its section is the only place the country is named), and Paddle's reseller lines only once
 * plans can be paid for (`FEATURES.billing`). The AI assistants section came with posting from the chat (4 Dec 2026); its email notices sentence changed 5 Dec 2026. If Paddle's review asks for the legal name, it comes from a server
 * setting, never from the repo.
 */
export const metadata: Metadata = pageMetadata('/terms');

const { appUrl } = readSiteSettings(process.env);

export default function TermsPage() {
  const hello = <A href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</A>;

  const sections: LegalSection[] = [
    {
      id: 'agreement',
      title: 'This agreement',
      body: (
        <>
          <P>These terms are the agreement between you and Builtiz, for builtiz.com and app.builtiz.com. When you create an account, you agree to them.</P>
          <P>
            The <A href="/privacy">privacy policy</A> says what Builtiz does with your data. The <A href="/refunds">refund policy</A> says when you get your
            money back.
          </P>
        </>
      ),
    },
    {
      id: 'account',
      title: 'Your account',
      body: (
        <List>
          <li>You must be 18 or over.</li>
          <li>An account is for one person. Keep your password to yourself.</li>
          <li>Give a real email address, so Builtiz can reach you about your account and your posts.</li>
          <li>You are responsible for what is done with your account. Tell Builtiz at once if someone else uses it.</li>
        </List>
      ),
    },
    {
      id: 'posts',
      title: 'Your posts',
      body: (
        <>
          <P>Your words are yours. Builtiz does not own what you write.</P>
          <P>
            You let Builtiz store your words, show them to you, and post them on the networks you choose. Builtiz does this only to run the service for you.
          </P>
          <P>Builtiz posts what you schedule or post now and what an assistant schedules with the access you gave it. The AI assistants section below explains how that access works. You are responsible for what you post.</P>
        </>
      ),
    },
    {
      id: 'assistants',
      title: 'AI assistants',
      body: (
        <>
          <P>
            You can connect an AI assistant to your account. It acts for you, so you are responsible for what it does in Builtiz, as for anything you do
            there.
          </P>
          <P>
            An assistant may post only if you allowed it to, and only to the social accounts you chose for it. Builtiz tells every assistant to post
            only after you say yes in the chat. Builtiz cannot see your chat. If you keep email notices on, Builtiz emails you before an assistant
            posts now or within the hour. You can undo anything an assistant schedules before it posts.
          </P>
          <P>{dailyAssistantExample()} {ASSISTANT_REQUEST_DETAILS}</P>
          <P>
            You can disconnect an assistant at any time in Settings, under AI assistants. Builtiz may disconnect one that breaks these terms or makes
            Builtiz slow for others, and tells you why.
          </P>
        </>
      ),
    },
    {
      id: 'networks',
      title: 'The networks',
      body: (
        <>
          <P>Each network has its own rules. When Builtiz posts for you, you must follow that network's rules too.</P>
          <P>
            A network can refuse a post, limit how often you post, or end a sign-in. Builtiz does not control the networks, and is not part of any of them.
          </P>
          {reviewNetworks().length > 0 ? <P>{reviewNetworks().map(reviewLine).join(' ')}</P> : null}
          {/* YouTube's Developer Policies, III.A.1: a link to YouTube's terms, and that people agree to them (14 Dec 2026). */}
          {HOSTED_NETWORKS.youtube !== 'hidden' ? (
            <P>
              Builtiz posts to YouTube through YouTube API Services. If you connect YouTube, you agree to be bound by the{' '}
              <A href="https://www.youtube.com/t/terms">YouTube Terms of Service</A>.
            </P>
          ) : null}
          {HOSTED_NETWORKS.instagram !== 'hidden' ? (
            <P>
              Builtiz posts to Instagram through Meta's own tools for apps. If you connect Instagram, you agree to{' '}
              <A href="https://help.instagram.com/581066165581870">Instagram's Terms of Use</A>, and your business portfolio follows{' '}
              <A href="https://www.facebook.com/legal/commercial_terms">Meta's Commercial Terms</A>.
            </P>
          ) : null}
        </>
      ),
    },
    {
      id: 'not-allowed',
      title: 'What you may not do',
      body: (
        <List>
          <li>Post spam, or post the same thing again and again to many people.</li>
          <li>Post anything against the law, or that harms, threatens or deceives other people.</li>
          <li>Pretend to be someone else.</li>
          <li>Break a network's rules through Builtiz.</li>
          <li>Try to reach another person's account or data.</li>
          <li>Attack Builtiz, or make it slow on purpose.</li>
          <li>Sell or share your access to Builtiz.</li>
        </List>
      ),
    },
    {
      id: 'paying',
      title: 'Paying for Builtiz',
      body: FEATURES.billing ? (
        <>
          <P>Our order process is conducted by our online reseller Paddle.com. Paddle.com is the Merchant of Record for all our orders.</P>
          <P>A plan renews each month or each year, at the price shown before you pay, until you cancel.</P>
          <P>
            The price of your plan stays the same for as long as you keep it. The X limits of a plan can change if X changes its prices. Builtiz tells you at
            least 30 days before they do.
          </P>
          <P>
            {CANCEL_ROUTE_PREFIX}<A href={`${appUrl ?? ''}${CANCEL_PLAN_PATH}`}>{CANCEL_ROUTE_LABEL}</A>{CANCEL_ROUTE_SUFFIX} {CANCEL_FALLBACK}
          </P>
          <P>{CANCEL_TIMING} The <A href="/refunds">refund policy</A> says when you get your money back.</P>
          <P>{CANCEL_CONSEQUENCES} {CANCEL_PLAN_DETAILS}</P>
        </>
      ) : FEATURES.plansShown ? (
        <>
          <P>
            <A href="/pricing">Pricing</A> shows the plans and their prices. Plans cannot be paid for yet, and nothing is charged until they can.
          </P>
          <P>When plans start, Paddle.com sells them and takes the payment. A plan renews each month or each year, at the price shown before you pay, until you cancel.</P>
          <P>
            The price of your plan stays the same for as long as you keep it. The X limits of a plan can change if X changes its prices. Builtiz tells you at
            least 30 days before they do.
          </P>
          <P>
            {CANCEL_ROUTE_PREFIX}<A href={`${appUrl ?? ''}${CANCEL_PLAN_PATH}`}>{CANCEL_ROUTE_LABEL}</A>{CANCEL_ROUTE_SUFFIX} {CANCEL_FALLBACK}
          </P>
          <P>{CANCEL_TIMING} The <A href="/refunds">refund policy</A> says when you get your money back.</P>
          <P>{CANCEL_CONSEQUENCES} {CANCEL_PLAN_DETAILS}</P>
        </>
      ) : (
        <P>Builtiz has no paid plans yet. Before any plan costs money, these terms will say its price and how payment works.</P>
      ),
    },
    {
      id: 'ending',
      title: 'Ending your account',
      body: (
        <>
          <P>
            You can delete your account at any time. <A href="/data-deletion">Delete your Builtiz data</A> says how.
          </P>
          <P>
            Builtiz may pause or close an account that breaks these terms. Builtiz tells you why, unless the law does not allow that. If Builtiz ends the service, it
            emails you at least 30 days before.
          </P>
        </>
      ),
    },
    {
      id: 'service',
      title: 'Promises and limits',
      body: (
        <>
          <P>
            Builtiz tries to post every post once, at its time. Networks and the internet can fail, so Builtiz cannot promise that every post is posted on
            time.
          </P>
          <P>Builtiz gives the service as it is today. It does not promise that it fits your purpose, or that it always works.</P>
          <P>
            Builtiz is not responsible for losses it could not expect, such as lost profit or a lost chance. The most Builtiz owes you is what you paid
            it in the 12 months before the problem. If that is less than 100 US dollars, it is 100 US dollars.
          </P>
          <P>These terms do not remove any right that the law says you always keep.</P>
        </>
      ),
    },
    {
      id: 'changes',
      title: 'Changes to these terms',
      body: (
        <P>
          When these terms change, the date at the top changes. Before a change that affects your rights, Builtiz emails you at least 30 days before. If you do
          not agree, you can delete your account before the change starts.
        </P>
      ),
    },
    {
      id: 'law',
      title: 'Which law applies',
      body: (
        <P>
          These terms are under the laws of India. The courts of India decide any dispute. If you are a consumer, you also keep the right to go to the courts
          where you are.
        </P>
      ),
    },
    {
      id: 'contact',
      title: 'Contact',
      body: <P>Write to {hello}.</P>,
    },
  ];

  return (
    <LegalPage
      art="terms"
      title="Terms of service"
      effective="2026-12-15"
      summary={{
        title: 'In short',
        body: (
          <List>
          <li>Your words are yours. Choose Drafts only to review and post each update yourself. If you allow scheduling, your assistant can post to the accounts you choose. Builtiz cannot confirm what you agreed to in chat. See <A href="#assistants">AI assistants</A>.</li>
          <li>Follow the law and each network's rules.</li>
          <li>You can <A href="/data-deletion">delete your account</A> at any time.</li>
          </List>
        ),
      }}
      sections={sections}
    />
  );
}
