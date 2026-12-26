import { CheckerPage } from '@/components/site/checker-page';
import { LinkChecker } from '@/components/site/link-checker';
import { TextLink } from '@/components/site/text-link';
import { pageMetadata } from '@/lib/site-map';
import { pricingStatus } from '@/lib/site-pricing';

const href = '/tools/social-link-checker';
export const metadata = pageMetadata(href);

export default function SocialLinkCheckerPage() {
  return (
    <CheckerPage
      href={href}
      title="Social media link length checker"
      lead="Paste a link to see how much space it takes on X, Mastodon, Bluesky and LinkedIn. Free, with no sign-in."
      questions={[
        {
          question: 'How many characters does a link use on X?',
          answer: <>
            <p>X counts a web link as 23 characters, even when the address is shorter. A shorter URL won’t make room for more words on X.</p>
            <p>Checking is free. Posting to X through Builtiz requires a <TextLink href="/pricing">paid plan</TextLink>.{pricingStatus() === 'open' ? null : ' Paid plans aren’t available yet.'}</p>
          </>,
        },
        {
          question: 'Why does the same post fit on one network?',
          answer: <p>Bluesky and LinkedIn count the address you paste. Mastodon generally reserves a fixed number of characters per link. If a long address leaves too little space, shorten the surrounding text for that network. <TextLink href="/use-cases#newsletter">See two ways to share a newsletter.</TextLink></p>,
        },
      ]}
    >
      <LinkChecker />
    </CheckerPage>
  );
}
