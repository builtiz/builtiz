import type { Metadata } from 'next';
import { A, H3, LegalPage, LegalTable, List, P, type LegalSection } from '@/components/site/legal-page';
import { CONTACT_EMAIL, COUNTING_LINES, HOSTED_NETWORKS, HOSTED_SIGN_IN, PRIVACY_EMAIL, reviewLine, reviewNetworks } from '@/lib/site-claims';
import { BUILT_NOT_OPEN, connectableBeforeOpen } from '@/lib/site-demo';
import { pageMetadata } from '@/lib/site-map';

/**
 * The privacy policy (builtiz.com/privacy), drafted 26 Nov 2026 and checked line by line against the lists of Meta,
 * Google, X, LinkedIn, Paddle, GDPR Article 13 and the other privacy laws on the study's list (the 25 Nov decision: no
 * personal name). Every sentence says what Builtiz does today: a network's block shows while it is live on the hosted
 * copy (lib/site-claims.ts), or built and connectable there before the landing page opens it (`BUILT_NOT_OPEN`,
 * lib/site-demo.ts: Mastodon from #45 until it went live on 28 Nov 2026, X from #46 until 29 Nov; Threads from #44; Telegram from #92), or in `review`
 * (YouTube, 14 Dec 2026: its block and "YouTube and Google", checked line by line against YouTube's Developer Policies
 * III.A.2 and III.D.2 of 6 Nov 2026 and Google's API Services User Data Policy), so the page covers an account before anyone can connect it. Paddle's lines (the reseller that handles payment details as its own controller, and
 * the billing records it keeps by law) join it in the pull request that turns `FEATURES.billing` on. Its text is read by the copy
 * check with the legal key, where the names of the services Builtiz runs on are allowed.
 */
export const metadata: Metadata = pageMetadata('/privacy');

const signInWith = HOSTED_SIGN_IN.join(' or ');
// The saved stats use the same fixed hour boundary for all accounts, regardless of display zone.
const statsTimeZone = 'UTC';

export default function PrivacyPage() {
  const bluesky = HOSTED_NETWORKS.bluesky === 'live';
  const linkedin = HOSTED_NETWORKS.linkedin === 'live';
  const mastodon = HOSTED_NETWORKS.mastodon === 'live' || BUILT_NOT_OPEN.has('mastodon');
  const x = HOSTED_NETWORKS.x === 'live' || BUILT_NOT_OPEN.has('x');
  const threads = HOSTED_NETWORKS.threads === 'live' || BUILT_NOT_OPEN.has('threads');
  const telegram = HOSTED_NETWORKS.telegram === 'live' || BUILT_NOT_OPEN.has('telegram');
  const discord = HOSTED_NETWORKS.discord === 'live' || connectableBeforeOpen('discord');
  // In review (decision 1A, 14 Dec 2026): Google's reviewer reads this page, and the founder's account can connect it.
  const youtube = HOSTED_NETWORKS.youtube !== 'hidden';
  // In review (decision 1A): Meta's App Review reads this page, and the founder's account can connect Instagram.
  const instagram = HOSTED_NETWORKS.instagram !== 'hidden';
  const mail = <A href={`mailto:${PRIVACY_EMAIL}`}>{PRIVACY_EMAIL}</A>;
  const hello = <A href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</A>;

  const sections: LegalSection[] = [
    {
      id: 'who',
      title: 'Who runs Builtiz',
      body: (
        <>
          <P>
            Builtiz schedules and posts what you write, for people who build a product. It runs at builtiz.com and app.builtiz.com. This policy says what Builtiz does
            with your data there.
          </P>
          <P>
            Builtiz decides what happens to the data this policy names. In privacy law, that makes Builtiz the data controller. For anything about your data, write
            to {mail}. Builtiz answers every message.
          </P>
          <P>Builtiz has not named a data protection officer, or a representative in the EU or the UK. Write to the same address instead.</P>
        </>
      ),
    },
    {
      id: 'what',
      title: 'What Builtiz keeps',
      body: (
        <>
          <H3>Your account</H3>
          <List>
            <li>Your email address. You need one to have an account.</li>
            <li>
              When an email from Builtiz last arrived, and when your address last refused one or you marked one as spam. If emails stop arriving,
              Builtiz tells you in the app.
            </li>
            <li>
              Which emails Builtiz sent you about failed posts, your plan, and changes to the terms or this policy. That way you get each one
              once.
            </li>
            <li>
              Before your account exists: the email you gave to create it, so the link Builtiz sends can finish it. If you do not choose a password,
              Builtiz deletes it within about 1 day.
            </li>
            <li>Your password, stored only as a one-way code. Builtiz cannot read your password.</li>
            <li>
              If you sign in with {signInWith}: your name, email address and picture there, and an ID that links the two accounts. Also the
              sign-in that service gives Builtiz, stored encrypted. Builtiz uses these only to sign you in.
            </li>
            <li>Each device you sign in on: its browser, its IP address, and when you signed in. You can sign out of each one.</li>
            <li>Your time zone, so each post is posted at the time you chose.</li>
          </List>

          <H3>What you write</H3>
          <P>Your drafts, the words you give each network, your posts and their times. Also the groups of social accounts you save.
            When you save a post template, Builtiz keeps its name and text in your account. You can use it on your signed-in devices.</P>
          <P>If you save preferred posting times, Builtiz keeps the days and times in your account. For a posting setup, it saves the name,
            which template and account group you chose, and any times you added. You can change or remove these choices. Saving them never schedules a post.</P>
          <P>When a post has a link, Builtiz opens that page to show a preview: its title, description and picture.</P>
          <P>
            The images you add, and their descriptions. Builtiz removes from each image where and when it was taken and the camera that took it. It keeps
            only that copy, and deletes the file you sent once it is checked. It sends an image only to the networks you post it on.
          </P>
          <P>
            The videos you add, and their descriptions. Builtiz keeps one copy of each with only its picture and sound. It removes where and when it
            was filmed, the device and every other detail in the file. It deletes the file you sent once that copy is made, or within 1 day if it
            can't make one. It keeps one frame of the video as a small picture, to show it to you. It sends a video only to the networks you post it on.
          </P>
          {bluesky || mastodon ? (
            <P>
              {bluesky && mastodon
                ? 'In a post to Bluesky or Mastodon, typing @ and 2 letters sends them to find people to name. Bluesky gets them without your name. Your Mastodon server gets them with your sign-in.'
                : bluesky
                  ? 'In a post to Bluesky, typing @ and 2 letters sends them to Bluesky to find people to name. It gets them without your name.'
                  : 'In a post to Mastodon, typing @ and 2 letters asks your Mastodon server for people to name. It gets them with your sign-in.'}{" Builtiz doesn't keep these letters or write them to its logs."}
            </P>
          ) : null}

          <H3>AI assistants you connect</H3>
          <P>You can connect an AI assistant to your account. Builtiz then keeps:</P>
          <List>
            <li>The name the assistant gives itself, and the address its sign-in returns to.</li>
            <li>What you allowed it to do, and the social accounts you chose for it.</li>
            <li>When you connected it, and when it last used Builtiz.</li>
            <li>A record of each change it made: what it did, to which draft, and when.</li>
            <li>Its sign-in with Builtiz, stored only as a one-way code, so it cannot be read.</li>
          </List>
          <P>
            An assistant can find files still available on a draft or the posts made from it. To use them again, it can read their file IDs,
            descriptions, width and height, and the length of videos. It can add those files to another draft. It never gets the image or the video itself.
          </P>
          <P>
            You can allow an assistant to read saved templates and account groups in Settings under AI assistants. It can then read the template names and
            text, and the names and accounts of your saved groups. Access starts off for new and existing connections. You can turn it off at any time.
            If you choose Allow again to reconnect an assistant, this access turns off. You can turn it back on in Settings.
            Automatic renewals keep your choice. This choice does not give an assistant permission to schedule or post.
          </P>
          <P>Builtiz uses what an assistant sends only to do what it asks. It never sends those words to PostHog. PostHog gets only what “How you use the app” lists.</P>
          <P>An assistant registers itself with Builtiz before you connect it. Builtiz keeps what it sends: its name, its return addresses, and details of the app and its makers.</P>
          <P>If nobody connects it within 1 day, Builtiz deletes it.</P>

          {bluesky || linkedin || mastodon || x || threads || telegram || discord || youtube || instagram ? (
            <>
              <H3>The networks you connect</H3>
              {/* A network in review is named here before it opens (decision 1A): each says so, never that it is open. */}
              {reviewNetworks().length > 0 ? <P>{reviewNetworks().map(reviewLine).join(' ')}</P> : null}
              <List>
                {bluesky ? (
                  <li>
                    Bluesky: your handle, display name, picture and account ID, and the sign-in Bluesky gives Builtiz for your app password. Builtiz does
                    not keep the app password itself. You can delete the app password on Bluesky at any time. When you post, Builtiz sends Bluesky your words and any images and descriptions you add.
                    When you ask for stats, Builtiz sends the public post ID to Bluesky without your sign-in. It shows the current likes, replies, reposts and quotes.
                  </li>
                ) : null}
                {linkedin ? (
                  <li>
                    LinkedIn: your name, picture and member ID, and the sign-in LinkedIn gives Builtiz when you allow it there. That sign-in lets
                    Builtiz read those details and post on your personal profile, and nothing more. Builtiz sends LinkedIn only the images you add to a post, with their descriptions.
                  </li>
                ) : null}
                {mastodon ? (
                  <li>
                    Mastodon: your Mastodon address, display name, picture and account ID. Also the sign-in Mastodon gives Builtiz when you allow it
                    there. That sign-in lets Builtiz read those details and your posts, post as you and upload images. Builtiz reads your newest
                    posts to check that a post it sent arrived. When you ask for stats, Builtiz sends the post ID to your Mastodon server
                    without your sign-in. It shows counts only for public posts.
                    It uploads only the images you add to a post, with their descriptions. To let you connect, Builtiz
                    registers itself as an app on Mastodon. It does so once for each part after the last @, such as mastodon.social. It does so
                    again when it needs a new permission. It keeps that app's details, which name Builtiz, not you.
                  </li>
                ) : null}
                {x ? (
                  <li>
                    X: your username, display name, picture and account ID. Also the sign-in X gives Builtiz when you allow it there.
                    Builtiz uses that sign-in only to read those details, read your newest posts, post as you and upload images. It reads your
                    newest posts only to check that a post it sent arrived. It uploads only the images you add to a post, with their
                    descriptions. Builtiz renews the sign-in itself, so you stay connected.
                  </li>
                ) : null}
                {threads ? (
                  <li>
                    Threads: your Threads username, name, picture and account ID. Also the sign-in Threads gives Builtiz when you allow it there, and
                    the day that sign-in ends. That sign-in lets Builtiz read those details, read your posts and post as you, and nothing more. Builtiz sends Threads only the images you add to a post, with their descriptions.
                    Builtiz reads only your newest posts, to check that a post it sent arrived.
                  </li>
                ) : null}
                {instagram ? (
                  <li id="instagram">
                    Instagram: your Instagram username, name, picture and account ID. Also the ID of the business portfolio you picked on Meta's
                    page. And the sign-in Meta gives Builtiz when you allow it there. That sign-in lets Builtiz read those details and your posts,
                    and post photos, carousels and Reels as you. Builtiz sends Instagram only the images and videos you add to a post, with the images' descriptions. Builtiz reads only your newest posts, to check that a post it
                    sent arrived. Meta fetches the pictures of a post from Builtiz by a link that works only while Builtiz sends that post. Builtiz uploads a
                    Reel's video to Meta itself. The sign-in works until you remove Builtiz from your business portfolio. To do that, open your business
                    portfolio's settings in Meta Business, then "Integrations", then "Connected apps".
                  </li>
                ) : null}
                {telegram ? (
                  <li>
                    Telegram: your bot's token, and the name, @name and ID of the channel or group your bot posts to. Builtiz has no sign-in of
                    your own Telegram account. The token lets Builtiz post as your bot, only where you made it an admin or a member. Builtiz
                    uses it only to check the bot and post. When you ask Builtiz to find your channels, it reads your bot's recent updates once.
                    It shows you the channels and groups your bot was added to, and keeps none of them. It keeps only the one you connect. Builtiz sends Telegram only the images you add to a post.
                  </li>
                ) : null}
                {discord ? (
                  <li>
                    Discord: your channel's ID, its server's ID and the name you give the channel in Builtiz. Also the link Discord makes so
                    Builtiz can post there, when you allow it. That link lets Builtiz post in that one Discord channel, and nothing more. It
                    can't read the Discord channel or anything about you. Builtiz sends Discord only the images you add to a post, with their descriptions. When you disconnect, Builtiz asks Discord to delete that link. If it is
                    still there, delete it in your Discord server's settings, under "Integrations", then "Webhooks".
                  </li>
                ) : null}
                {youtube ? (
                  <li>
                    YouTube: your channel's ID, name, handle and picture, and the ID of its uploads list. Whether the channel may upload long
                    videos. Also the sign-in Google gives Builtiz when you allow it there. That sign-in lets Builtiz upload videos to your channel and see
                    your YouTube account, and nothing more. Builtiz uploads only the videos you schedule, with the title, the description and
                    who can watch, as you chose. It reads your newest uploads only to check that a video it sent arrived. It reads your channel's name,
                    handle and picture again each time it renews the sign-in. It deletes them if it has not read them again for 30 days. The section
                    “YouTube and Google” below says more.
                  </li>
                ) : null}
                <li>For each post: its link on the network, and whether it was posted.</li>
                {bluesky || mastodon ? (
                  <li>
                    When you or a connected assistant check public stats on {bluesky && mastodon ? 'Bluesky or Mastodon' : bluesky ? 'Bluesky' : 'Mastodon'},
                    Builtiz can save the counts and the time of the check so you can compare them later. It saves at most one set of counts per post
                    in each hour of the day, measured in <abbr title="Coordinated Universal Time">{statsTimeZone}</abbr>.
                  </li>
                ) : null}
              </List>
              <P>
                Builtiz stores each network sign-in encrypted. It reads nothing else from your networks. It never reads your feed, your messages, or who
                reads your posts.
              </P>
            </>
          ) : null}

          <H3>The launch email list</H3>
          <P>If you join the launch list, Builtiz keeps your email address and the time you joined. It also keeps the sentence you agreed to.</P>

          <h3 id="website-analytics" className="mt-8 scroll-mt-24 text-step font-bold">Visits to the public pages</h3>
          <P>
            Builtiz can use PostHog to count visits to the public pages at builtiz.com without cookies.
          </P>
          <P>When the public pages count a visit, they send PostHog only these details:</P>
          <List>
            <li>The address of the page and the site you came from, without its page. From anything after a question mark, only campaign tags.</li>
            <li>Your browser and its version, system, kind of device, screen and window size, language and time zone.</li>
            <li>The description your browser gives of itself, which PostHog needs to count visitors. PostHog does not keep it.</li>
            <li>The time of the visit, and a number that stops it being counted twice.</li>
            <li>The project code Builtiz has at PostHog, and the version of the PostHog code on the page.</li>
            <li>Whether you typed in the demo, pressed Start free or Email me at launch, or joined the launch list.</li>
          </List>
          <P>
            They never include what you type, your email address, or anything from the app. Counting keeps nothing in your browser, and PostHog makes
            no profile of you.
          </P>
          <P>
            PostHog counts visitors with a code it makes from your IP address and browser. The code changes each day, so nobody can link one day to the
            next. PostHog reads your IP address to make that code, then does not keep it. Builtiz skips visit counting if your browser sends Do Not Track or Global Privacy Control.
          </P>

          <H3>The free tools</H3>
          <P>
            {`The post, link and image checkers work in your browser. Your words, links, photos and descriptions stay in this tab. The character counter, link checker and Mastodon tool can restore recent edits when you go back. Builtiz receives the Mastodon server address you look up and asks that Mastodon server for its limit. The Mastodon server name appears in the share link. Builtiz remembers the limit for 10 minutes. To limit lookups, Builtiz counts them by IP address. It keeps that address only in a scrambled form, for about 2 days.`}
          </P>

          <h3 id="app-analytics" className="mt-8 scroll-mt-24 text-step font-bold">How you use the app</h3>
          <P>
            If you share usage, Builtiz can count how you use the app with PostHog in the European Union.
          </P>
          <P>When Builtiz counts app usage, it sends PostHog only these details:</P>
          <List>
            <li>What you did, such as saving a new draft, connecting a social account or scheduling a post. Builtiz also counts posts that posted or failed.</li>
            <li>Whether you or an AI assistant made a post, whether it was Post now, and how many tries it took.</li>
            <li>Whether a connection was a reconnect, and whether a failed post can be tried again as it is.</li>
            <li>The network, and the post’s ID, a code that holds none of its words.</li>
            <li>Why a post or a connection failed, as one reason from a fixed list.</li>
            <li>How far ahead a post was scheduled, and how late it posted, as ranges such as “1 to 5 minutes”.</li>
            <li>What an AI assistant you connected did: which tool it used, how that ended, and how long it took.</li>
            <li>Whether you let an assistant post, and how many of its drafts you approved at once.</li>
            <li>Which kind of assistant it is, from a fixed list of names. Never the name it gives itself.</li>
            <li>How many social accounts and AI assistants you have connected.</li>
            <li>Whether you tried to open checkout, saw it open or close, had trouble paying or waited for confirmation.</li>
            <li>When a subscription starts, changes or ends, the plan and how often you pay, and whether a payment was refunded.</li>
            <li>The day you signed up, and how you sign in.</li>
            <li>The time, and your account’s ID, a code. PostHog cannot tell who you are from it.</li>
          </List>
          <P>
            {COUNTING_LINES.never} Your browser can tell Builtiz which checkout steps you reached. Builtiz checks your sharing setting before
            sending details to PostHog. The app does not load PostHog in your browser. PostHog keeps one record for your account.
          </P>
          <P>
            When app usage counting is available, it starts on for accounts created under this policy and off for older accounts.
            To stop sharing, open Settings, then Privacy, and turn off “Share how I use Builtiz”. Builtiz stops counting and asks PostHog to delete your usage data.
            If you can’t find the switch, contact {mail}.
          </P>

          <H3>When something breaks</H3>
          <P>
            When part of Builtiz stops working, Builtiz sends reports to Sentry in the European Union.
          </P>
          <P>
            A report says what broke, its code, and where: the part of Builtiz, and the screen or the request. It never holds what you write or the
            fault’s own words. Nor the page’s address, your account or your email address. If Builtiz turns on reports for the app’s screens, your browser sends the report itself. Sentry then sees your IP address and which browser you use, as with any request. Builtiz asks Sentry not to keep your IP address. The public pages at builtiz.com send Sentry nothing.
          </P>

          <H3>Emails you send</H3>
          <P>When you write to Builtiz, it keeps your message and its answer. That way it can help you, and remember what you asked.</P>

          <H3>Logs</H3>
          <P>
            The services that run Builtiz keep logs of each request: its IP address, time and page. They help keep Builtiz working and safe. To
            limit sign-in tries, Builtiz keeps your IP address and the time of your last try. A later try clears it. The launch
            list keeps your IP address only in a scrambled form, for about 2 hours. Builtiz also counts requests by IP address, to limit
            them. It keeps that address only in a scrambled form, for about 2 days. It counts sign-in and security emails by email address the same way. It keeps
            that scrambled form for about 1 hour, or about 1 day for security emails.
          </P>

          <H3>Cookies and your browser</H3>
          <P>
            The app sets cookies only to sign you in. One keeps you signed in. Another lasts the few minutes a sign-in with {signInWith} takes. The
            public pages at builtiz.com set no cookies. Builtiz uses no tracking or advertising cookies, and counts visits without any.
          </P>
          <P>
            The pricing page remembers your estimate and your monthly or yearly choice in this browser tab. This includes the networks and numbers you chose.
            The estimate stays in your browser, so you can return to the page without entering the numbers again.
          </P>
          <P>The app keeps text it has not saved yet in your browser, so you do not lose it. It also keeps a few choices there, such as the social accounts you chose. These stay on your device, and unsaved text is removed after 30 days.</P>
          <P>
            When you create an account, your browser keeps your email and the Builtiz page you were going to. The screen where you choose your
            password then takes you back there. They are kept for 1 day. Asking for the link again within 3 days keeps them 1 more day, so 4 days
            at most. They are removed when you sign in or sign out. This copy stays in your browser and is never sent
            to Builtiz.
          </P>
        </>
      ),
    },
    {
      id: 'why',
      title: 'Why Builtiz uses it',
      body: (
        <>
          <P>Builtiz uses your data only for these reasons. Each one names the reason privacy law allows it.</P>
          <List>
            <li>
              To give you the service you asked for: your account, your drafts, posting at your times, and your AI assistants. The law calls this a contract with you.
            </li>
            <li>
              To email you about your account: your address, your password, a new sign-in, or an AI assistant you connected. Also when your account
              is ready or deleted, and before this policy or the terms change. Builtiz also emails you about your posts, a network to reconnect, your plan and
              your payments. All of this is part of the contract too.
            </li>
            <li>
              To keep Builtiz and your account safe: limits on sign-in tries, logs, and checks against misuse. The law calls this a legitimate interest. You can object
              to it at any time.
            </li>
            <li>
              To email the launch list. Builtiz sends you only what the sentence you agreed to says. That is the email when Builtiz opens and, if
              the sentence says so, up to 3 short questions. You gave your consent for it, and you can take it back at any time.
            </li>
            <li>
              To count visits to the public pages, so Builtiz knows which pages people read. The law calls this a legitimate interest. You can object to it at
              any time.
            </li>
            <li>
              To count how the app is used, so Builtiz knows what helps people post. The law calls this a legitimate interest. To object, turn off
              “Share how I use Builtiz” in Settings.
            </li>
            <li>To follow the law, when it asks Builtiz to keep or share something.</li>
          </List>
          <P>
            Where the law asks for your consent, Builtiz asks first. Taking consent back is as simple as giving it. Write to {mail}, or to {hello}.
          </P>
          <P>Builtiz never sells your data, never shows ads, and never uses your posts to train AI.</P>
          <P>No decision about you is made by a computer alone.</P>
        </>
      ),
    },
    {
      id: 'posting',
      title: 'Posting for you',
      body: (
        <>
          <P>Builtiz posts only what you schedule, or what you post with Post now. Connecting a network does not by itself let Builtiz post anything.</P>
          <P>An AI assistant you connect can do only what you allowed, with the social accounts you chose for it.</P>
          <P>You can change this, or disconnect it, at any time in Settings.</P>
          <P>Builtiz never sends private messages for you, and never replies as you in other people's conversations.</P>
          <P>Once a network has your post, that network keeps it under its own privacy policy.</P>
        </>
      ),
    },
    ...(youtube
      ? [
          {
            id: 'youtube',
            title: 'YouTube and Google',
            body: (
              <>
                <P>
                  Builtiz uses YouTube API Services to upload the videos you schedule and to read your YouTube channel. When you connect YouTube,
                  you agree to the <A href="https://www.youtube.com/t/terms">YouTube Terms of Service</A>. What Google does with your data is in
                  the <A href="https://www.google.com/policies/privacy">Google Privacy Policy</A>.
                </P>
                <P>
                  Builtiz’s use and transfer to any other app of information received from Google APIs will adhere to the{' '}
                  <A href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</A>, including the
                  Limited Use requirements. Builtiz uses what it reads from YouTube only to post your videos and show your channel to you. It
                  never sells it and never uses it for ads. It shares it only with the services that run Builtiz, listed below. An AI assistant
                  sees your channel's name and handle only if you connect one. Builtiz also shares it when the law requires. Nobody at Builtiz reads it
                  unless you ask for help with it. Builtiz may also read it to keep Builtiz safe, or when the law requires.
                </P>
                <P>
                  To end Builtiz’s access, press Disconnect on your YouTube channel in Builtiz, under Social accounts. Builtiz then asks Google at
                  once to end Builtiz’s access. It deletes its sign-in and your channel’s ID, name, handle and picture. It keeps only a one-way code of the ID, made with Builtiz’s own key, until you delete your account. A reconnect uses it to find your waiting posts. The links of videos Builtiz already posted stay with your posts, until you delete your account. You can also remove Builtiz on{' '}
                  <A href="https://security.google.com/settings/security/permissions">Google’s page of apps with access to your account</A>. Builtiz
                  then deletes its sign-in and your channel’s details within 30 days. Links of posted videos stay.
                </P>
                <P>
                  Deleting your data at Builtiz does not delete anything on YouTube. To delete a video, use YouTube or YouTube Studio. Questions
                  about how Builtiz uses your YouTube data go to {mail}.
                </P>
              </>
            ),
          } satisfies LegalSection,
        ]
      : []),
    {
      id: 'who-else',
      title: 'Who else sees your data',
      body: (
        <>
          <P>Builtiz uses these services to run. Each one handles your data only for the work it does for Builtiz.</P>
          <LegalTable
            caption="The services that handle your data for Builtiz"
            columns={['Service', 'What it does for Builtiz', 'Where']}
            rows={[
              ['Vercel', 'Shows the public pages and the app in your browser', 'United States, and a location near you'],
              ['Render', 'Runs the code that saves your work and posts for you', 'United States (Oregon)'],
              ['Supabase', 'Stores your account and your work', 'United States (Oregon)'],
              ['Cloudflare', 'Stores the images and videos you add', 'Western North America'],
              ['Resend', 'Sends the emails Builtiz writes to you, and tells Builtiz whether they arrive', 'United States'],
              ['Google Workspace', 'Receives the emails you write to Builtiz', 'United States and other countries'],
              ['PostHog', 'Counts visits to the public pages and use of the app when you share usage', 'European Union (Germany)'],
              ['Sentry', 'Receives reports when part of Builtiz stops working, with none of your words', 'European Union (Germany)'],
            ]}
          />
          <P>
            The networks you connect get your posts. {signInWith} get only the fact that you signed in to Builtiz with them. An AI assistant you connect gets
            only what you allowed it to use. Each follows its own privacy policy.
          </P>
          <P>Builtiz shares data with the police or a court only when the law requires it.</P>
          <H3>Data sent outside the EU and the UK</H3>
          <P>
            Your account and your work are stored in the United States. Your images and videos are stored in Western North America. Builtiz uses each service under its data terms. These include the standard contractual clauses of
            the EU and the UK for data sent there.
          </P>
        </>
      ),
    },
    {
      id: 'how-long',
      title: 'How long Builtiz keeps it',
      body: (
        <List>
          <li>Your account and your work: until you delete your account.</li>
          {bluesky || mastodon ? (
            <li>Saved counts stay with the post record in Builtiz. Builtiz removes them when it deletes that record or your account.</li>
          ) : null}
          <li>
            A saved post template stays until you remove it or delete your account. Removing a template erases its name and text.
            Builtiz keeps its ID and removal time until you delete your account. This keeps an interrupted save from bringing it back.
            Any drafts or posts you made with the template stay in your account.
          </li>
          <li>
            An image or a video stays while a draft or a post that still needs it uses it. Builtiz also keeps unused files after an upload,
            a draft removal or a post that recently finished. It removes them once those 30-day periods have passed. You can use the files again while
            they are available. You can remove them sooner if no draft or post still needs them. An upload that never finished stays for 1 day.
          </li>
          <li>
            A network you disconnect: Builtiz deletes its sign-in at once. Its name, handle, picture and account ID stay with your posts until you
            delete your account.{youtube ? ' For YouTube, Builtiz deletes the ID, name, handle and picture at once too. It keeps only a one-way code of the ID, made with Builtiz’s own key, until you delete your account. A reconnect uses it to find your waiting posts. The links of videos Builtiz already posted stay with your posts, until you delete your account.' : ''}
          </li>
          <li>
            An AI assistant you connect: until you delete your account. When you disconnect it, its sign-in ends at once, and Builtiz deletes the one-way
            code about 1 day later. Its name, address, times and what it was allowed stay, as the record of what it did.
          </li>
          <li>
            After you ask Builtiz to delete your account: it deletes what came from your networks within 24 hours. It deletes the rest within 7 days.
          </li>
          <li>Backups: Builtiz keeps daily backups for 7 days. After a deletion, the last backup that holds your data is gone within 7 more days.</li>
          <li>The launch email list: until you ask to leave it. Either address works.</li>
          <li>Emails you write to Builtiz: 12 months. Emails about a deletion: 12 months, as the record that it was done.</li>
          <li>The note that an account was deleted, and when: for good, so a restored backup deletes the account again. It holds no name, address or post.</li>
          <li>Logs: up to 30 days.</li>
          <li>Reports of what broke: up to 90 days.</li>
          <li>Details of visits to the public pages: up to 1 year.</li>
          <li>
            What Builtiz counts in the app: up to 1 year. When you turn off “Share how I use Builtiz” or delete your account, Builtiz asks PostHog
            to delete it. It asks again every hour until PostHog confirms, then for 7 more days. Copies in PostHog’s backups expire within 30
            days.
          </li>
        </List>
      ),
    },
    {
      id: 'delete',
      title: 'Delete your data',
      body: (
        <>
          <P>
            Write to {mail} from the address you sign in with. The steps, the times and what stays are on <A href="/data-deletion">Delete your Builtiz data</A>.
          </P>
          <P>
            Deleting removes your account, your work, your images and videos, your signed-in devices, your AI assistants and your network sign-ins. It does not remove posts already on a network. Delete those on
            the network.
          </P>
        </>
      ),
    },
    {
      id: 'rights',
      title: 'Your rights',
      body: (
        <>
          <P>Wherever you are, you can ask Builtiz to do these things.</P>
          <List>
            <li>Show you the data it keeps about you, and send you a copy in a file you can use elsewhere.</li>
            <li>Correct data that is wrong.</li>
            <li>Delete your data.</li>
            <li>Stop using your data for a while, or use it for fewer things.</li>
          </List>
          <P>
            <strong className="font-semibold">You can also object</strong> to Builtiz using your data to keep the service safe. Builtiz then stops, unless it
            has a strong reason the law accepts.
          </P>
          <P>You can also object to counting: turn off “Share how I use Builtiz” in Settings, or write to {mail}.</P>
          <P>
            Write to {mail}. Builtiz answers within 30 days. If you write from another address, Builtiz first writes to the address you sign in with.
          </P>
          <P>If you are not happy with the answer, you can complain to the data protection authority where you are.</P>
        </>
      ),
    },
    {
      id: 'safety',
      title: 'How Builtiz keeps it safe',
      body: (
        <List>
          <li>Every page and every call uses an encrypted connection.</li>
          <li>Network sign-ins are encrypted, with a key kept apart from the data.</li>
          <li>Passwords are stored only as one-way codes.</li>
          <li>At Builtiz, only the person who runs it can open the stored data. That person does so only to run Builtiz or to answer you.</li>
        </List>
      ),
    },
    {
      id: 'children',
      title: 'Children',
      body: <P>Builtiz is for people aged 18 or over. It does not knowingly keep data about anyone younger. If Builtiz learns it keeps such data, Builtiz deletes that data.</P>,
    },
    {
      id: 'changes',
      title: 'Changes to this policy',
      body: (
        <>
          <P>When this policy changes, the date at the top changes. Builtiz keeps earlier versions and sends them to anyone who asks.</P>
          <P>Before a change that affects your data, Builtiz emails everyone with an account at least 30 days ahead.</P>
          <P>
            This includes what data Builtiz keeps, how it uses it, who gets it and how long it stays.
            The same notice applies to changes that affect your rights. Builtiz may fix wording or links without emailing if those edits leave your data
            and rights unaffected. Builtiz also gives any notice the law requires.
          </P>
        </>
      ),
    },
    {
      id: 'contact',
      title: 'Contact',
      body: (
        <P>
          About your data: {mail}. About anything else: {hello}.
        </P>
      ),
    },
  ];

  return (
    <LegalPage
      art="privacy"
      title="Privacy policy"
      effective="2027-01-02"
      summary={{
        title: 'In short',
        body: (
          <>
            <List>
              <li>Use <A href="#what">saved templates</A> on your signed-in devices, and remove them when you no longer need them.</li>
              <li>Access to saved templates and account groups is off until you turn it on for an AI assistant in Settings.</li>
              <li>Reuse available images and videos. Your assistant can read file details and descriptions without receiving the files.</li>
              <li>The <A href="#website-analytics">public pages</A> can count Start free clicks. When you share <A href="#app-analytics">app usage</A>, Builtiz can count new drafts.</li>
              <li>The pricing estimate and billing choice stay in your browser tab.</li>
              <li>Builtiz gives <A href="#changes">30 days’ notice</A> before changes that affect your data or rights. Edits that leave your data and rights unchanged need no email if they only fix wording or links.</li>
            </List>
            <H3>Your privacy choices</H3>
            <List>
              <li>The homepage post demo runs in your browser. Builtiz can <A href="#website-analytics">count visits without cookies</A> on the public site and skips them if your browser sends Do Not Track or Global Privacy Control.</li>
              <li>Builtiz never includes your post text in <A href="#app-analytics">app usage counts</A>. When sharing is available, you can turn it off in Settings under Privacy.</li>
              <li>Builtiz never sells your data or shows ads.</li>
              <li>You can <A href="/data-deletion">request account deletion</A> at any time.</li>
            </List>
          </>
        ),
      }}
      sections={sections}
    />
  );
}
