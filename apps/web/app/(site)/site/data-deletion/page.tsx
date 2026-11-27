import type { Metadata } from 'next';
import { A, LegalPage, List, P, type LegalSection } from '@/components/site/legal-page';
import { HOSTED_NETWORKS, PRIVACY_EMAIL } from '@/lib/site-claims';

/**
 * How to delete your Builtiz data (builtiz.com/data-deletion): the instructions page Meta asks for in place of a
 * callback, linked from the privacy policy. Steps first, at every width (direction of 25 Nov 2026). The clocks are
 * the 25 Nov decision: what came from a network within 24 hours, the rest within 7 days, carried out by the
 * `delete-account` command (docs/account-deletion.md). In-app steps replace step 1 once `FEATURES.inAppDelete`.
 */
export const metadata: Metadata = {
  title: 'Delete your Builtiz data',
  description: 'How to delete your Builtiz account and everything in it, how long it takes, and what stays.',
  alternates: { canonical: '/data-deletion' },
};

export default function DataDeletionPage() {
  const bluesky = HOSTED_NETWORKS.bluesky === 'live';
  const linkedin = HOSTED_NETWORKS.linkedin === 'live';
  const mail = <A href={`mailto:${PRIVACY_EMAIL}?subject=Delete%20my%20Builtiz%20data`}>{PRIVACY_EMAIL}</A>;

  const sections: LegalSection[] = [
    {
      id: 'one-network',
      title: 'Only one network',
      body: (
        <P>
          To remove one network and keep your account, sign in and open Social accounts. Press Disconnect on that network. Builtiz deletes its sign-in at
          once.
        </P>
      ),
    },
    {
      id: 'other-address',
      title: 'If you cannot use that address',
      body: (
        <P>
          Write from any address. Tell Builtiz the address you sign in with, and about when you joined. Builtiz then writes to that address, and deletes
          nothing until you answer from it.
        </P>
      ),
    },
    {
      id: 'networks',
      title: 'Remove Builtiz from a network',
      body: (
        <>
          <P>Deleting your Builtiz data ends each network sign-in at Builtiz. To remove Builtiz on the network too:</P>
          <List>
            {bluesky ? <li>Bluesky: in Bluesky's settings, open "App passwords" and delete the one you made for Builtiz.</li> : null}
            {linkedin ? <li>LinkedIn: in LinkedIn's settings, open "Data privacy", then "Permitted services", and remove Builtiz.</li> : null}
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
            <li>Within 24 hours: everything that came from your networks. That is each network sign-in, your names, handles and pictures there.</li>
            <li>Within 7 days: the rest of your account. That is your drafts, posts, times, saved lists, devices, and your email address.</li>
            <li>Your address on the launch email list, if it is there.</li>
          </List>
          <P>Builtiz keeps a note that an account was deleted, and when. The note holds no name, address or post.</P>
        </>
      ),
    },
    {
      id: 'stays',
      title: 'What stays',
      body: (
        <List>
          <li>Posts already on a network. Builtiz cannot delete them for you. Delete them on the network.</li>
          <li>Backups. Builtiz keeps daily backups for 7 days, so the last one with your data is gone within 7 more days.</li>
          <li>Emails you wrote to Builtiz about the deletion, as a record that it was done.</li>
        </List>
      ),
    },
    {
      id: 'questions',
      title: 'Questions',
      body: (
        <P>
          Write to {mail}. The <A href="/privacy">privacy policy</A> says what Builtiz keeps and why.
        </P>
      ),
    },
  ];

  return (
    <LegalPage
      title="Delete your Builtiz data"
      effective="Effective November 26, 2026."
      summary={
        <List numbered>
          <li>Email {mail} from the address you sign in with. Say you want your data deleted.</li>
          <li>Builtiz deletes the data from your networks within 24 hours, and the rest of your account within 7 days.</li>
          <li>Builtiz emails you when it is done.</li>
        </List>
      }
      sections={sections}
    />
  );
}
