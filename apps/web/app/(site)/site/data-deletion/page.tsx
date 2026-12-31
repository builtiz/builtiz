import type { Metadata } from 'next';
import { A, LegalPage, List, P, type LegalSection } from '@/components/site/legal-page';
import { Button } from '@/components/ui/button';
import { COUNTING_LINES, HOSTED_NETWORKS, PRIVACY_EMAIL, reviewLine, reviewNetworks } from '@/lib/site-claims';
import { BUILT_NOT_OPEN, connectableBeforeOpen } from '@/lib/site-demo';
import { pageMetadata } from '@/lib/site-map';

/**
 * How to delete your Builtiz data (builtiz.com/data-deletion): the instructions page Meta asks for in place of a
 * callback, linked from the privacy policy. Steps first, at every width (direction of 25 Nov 2026). The clocks are
 * the 25 Nov decision: what came from a network within 24 hours, the rest within 7 days, carried out by the
 * `delete-account` command (docs/account-deletion.md). In-app steps replace step 1 once `FEATURES.inAppDelete`.
 */
export const metadata: Metadata = pageMetadata('/data-deletion');

export default function DataDeletionPage() {
  const bluesky = HOSTED_NETWORKS.bluesky === 'live';
  const linkedin = HOSTED_NETWORKS.linkedin === 'live';
  // Connectable on the hosted copy before the landing page opens it, as on the privacy page.
  const mastodon = HOSTED_NETWORKS.mastodon === 'live' || BUILT_NOT_OPEN.has('mastodon');
  const x = HOSTED_NETWORKS.x === 'live' || BUILT_NOT_OPEN.has('x');
  const threads = HOSTED_NETWORKS.threads === 'live' || BUILT_NOT_OPEN.has('threads');
  const telegram = HOSTED_NETWORKS.telegram === 'live' || BUILT_NOT_OPEN.has('telegram');
  const discord = HOSTED_NETWORKS.discord === 'live' || connectableBeforeOpen('discord');
  // In review (decision 1A, 14 Dec 2026), as on the privacy page.
  const youtube = HOSTED_NETWORKS.youtube !== 'hidden';
  // In review (decision 1A): Meta's App Review reads this page, and the founder's account can connect Instagram.
  const instagram = HOSTED_NETWORKS.instagram !== 'hidden';
  const request = `mailto:${PRIVACY_EMAIL}?subject=Delete%20my%20Builtiz%20data`;
  const mail = <A href={request}>{PRIVACY_EMAIL}</A>;

  const sections: LegalSection[] = [
    {
      id: 'one-network',
      title: 'Disconnect one network',
      body: (
        <P>
          To remove one network and keep your account, sign in and open Social accounts. Press Disconnect on that network. Builtiz deletes its sign-in at
          once. Its name, handle, picture and account ID stay with your posts until you delete your account.
          {youtube ? ' For YouTube, Builtiz also asks Google to end Builtiz’s access. It deletes the channel’s ID, name, handle and picture at once. It keeps only a one-way code of the ID, made with Builtiz’s own key, until you delete your account. A reconnect uses it to find your waiting posts. The links of videos Builtiz already posted stay with your posts, until you delete your account.' : ''}
        </P>
      ),
    },
    {
      id: 'other-address',
      title: 'Writing from another address',
      body: (
        <P>
          Write from any email address. Tell Builtiz the email address you sign in with, and the month you joined. Builtiz then writes to that address, and deletes
          nothing until you answer from it.
        </P>
      ),
    },
    {
      id: 'networks',
      title: 'Remove Builtiz from a network',
      body: (
        <>
          {reviewNetworks().length > 0 ? <P>{reviewNetworks().map(reviewLine).join(' ')}</P> : null}
          <P>Deleting your Builtiz data ends each network sign-in at Builtiz. To remove Builtiz on the network too:</P>
          <List>
            {bluesky ? <li>Bluesky: in Bluesky's settings, open "App passwords" and delete the one you made for Builtiz.</li> : null}
            {linkedin ? <li>LinkedIn: in LinkedIn's settings, open "Data privacy", then "Permitted services", and remove Builtiz.</li> : null}
            {mastodon ? <li>Mastodon: in Mastodon's settings, look for the apps you allowed, and remove Builtiz.</li> : null}
            {x ? <li>X: in X's settings, open "Apps and sessions", choose Builtiz, and remove its access.</li> : null}
            {threads ? <li>Threads: in Threads' settings, open "Website permissions" and remove Builtiz.</li> : null}
            {instagram ? (
              <li>
                Instagram: in Meta Business, open your business portfolio’s settings, then "Integrations", then{' '}
                <A href="https://business.facebook.com/settings/connected-apps">"Connected apps"</A>. Choose Builtiz and remove it. Builtiz then cannot post to your Instagram account. Disconnect in Builtiz too, to delete what it keeps.
              </li>
            ) : null}
            {telegram ? (
              <li>Telegram: in Telegram's settings for your channel or group, open "Administrators" and remove your bot. To stop the bot everywhere, send /token to @BotFather to make a new token. Builtiz then cannot post with the old one.</li>
            ) : null}
            {discord ? <li>Discord: in Discord's settings for your server, open "Integrations", then "Webhooks", and delete the one Builtiz made.</li> : null}
            {youtube ? (
              <li>
                YouTube: in your Google Account, open{' '}
                <A href="https://security.google.com/settings/security/permissions">Google’s page of apps with access to your account</A>. Choose Builtiz and remove its
                access. Builtiz then deletes its sign-in and your channel’s details within 30 days. Links of posted videos stay.
              </li>
            ) : null}
          </List>
        </>
      ),
    },
    {
      id: 'deleted',
      title: 'What Builtiz deletes',
      body: (
        <>
          <List>
            <li>Within 24 hours: everything that came from your networks. That is each network sign-in, and your name, handle, picture and account ID on each network.</li>
            <li>Within 7 days: the rest of your account. That is your drafts, posts, images, videos, times, saved lists, post templates, signed-in devices, AI assistants, and your email address.</li>
            <li>Within 7 days: your email address on the launch email list, if it is there.</li>
            <li>{COUNTING_LINES.deleted}</li>
          </List>
        </>
      ),
    },
    {
      id: 'stays',
      title: 'What stays',
      body: (
        <List>
          <li>Posts already on a network. Builtiz cannot delete them for you. Delete them on the network.</li>
          {youtube ? <li>Videos on YouTube. Deleting your data at Builtiz does not change anything on YouTube. Delete a video in YouTube or YouTube Studio.</li> : null}
          <li>Backups. Builtiz keeps daily backups for 7 days, so the last one with your data is gone within 7 more days.</li>
          <li>{COUNTING_LINES.backups}</li>
          <li>Emails you wrote to Builtiz about the deletion, with your email address on them. Builtiz keeps them 12 months, as the record that it was done.</li>
          <li>A note that an account was deleted, and when, kept for good so a restored backup deletes it again. It holds no name, address or post.</li>
        </List>
      ),
    },
    {
      id: 'questions',
      title: 'Questions',
      body: (
        <P>
          Write to <A href={`mailto:${PRIVACY_EMAIL}`}>{PRIVACY_EMAIL}</A>. The <A href="/privacy">privacy policy</A> says what Builtiz keeps and why.
        </P>
      ),
    },
  ];

  return (
    <LegalPage
      art="deletion"
      title="Delete your Builtiz data"
      effective="2026-12-16"
      summary={{
        title: 'How to delete your data',
        body: (
          <>
            <List numbered>
              <li>Email {mail} from the address you sign in with. Say you want your data deleted.</li>
              <li>Builtiz deletes what came from your networks within 24 hours, and the rest of your account within 7 days.</li>
              <li>Builtiz emails you when it is done.</li>
            </List>
            <P>To keep your account and remove a connection, <A href="#one-network">disconnect that network</A>. For a plan change or a refund, see <A href="/refunds">cancellation and refunds</A>.</P>
            <P>See <A href="#stays">what stays after deletion</A>, including posts already on a network.</P>
          </>
        ),
        // An edge that shows on the white card (`outline`'s own is near white). `max-[20rem]`: at a 20 px browser font on a phone, the address takes a second line, not the page's width.
        action: (
          <Button asChild variant="outline" size="hero" className="border-input-edge/60 transition-colors max-[20rem]:h-auto max-[20rem]:min-h-12 max-[20rem]:py-2 max-[20rem]:text-center max-[20rem]:whitespace-normal">
            <a href={request}>{`Email ${PRIVACY_EMAIL}`}</a>
          </Button>
        ),
      }}
      // "Remove Builtiz from a network" only while a network people can use is open on the hosted copy.
      sections={sections.filter((section) => section.id !== 'networks' || bluesky || linkedin || mastodon || x || threads || telegram || discord || youtube || instagram)}
    />
  );
}
