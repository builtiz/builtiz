import { consentParts } from '../lib/tiktok-tab';
import { OutLink } from './out-link';

/**
 * TikTok's declaration, as its Content Sharing Guidelines write it: the policy names link to TikTok's own pages, which
 * open in a new tab so the post stays as it is. Shown above the bar while TikTok is chosen, and in the check before
 * Schedule and Post now, right above the button that agrees (lib/tiktok-tab.ts `consentParts`).
 */
export function TikTokConsent({ branded }: { branded: boolean }) {
  return (
    <>
      {consentParts(branded).map((part) =>
        part.href ? (
          <OutLink key={part.text} href={part.href}>
            {part.text}
          </OutLink>
        ) : (
          <span key={part.text}>{part.text}</span>
        ),
      )}
    </>
  );
}
