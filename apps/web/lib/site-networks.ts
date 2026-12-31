/**
 * The network pages of the public site (builtiz.com/networks/{network}), one per network that is `live` on the hosted
 * copy (docs/site-guide.md, "Network"). Picked 7 Dec 2026 (Register, 7 Dec 8): each page is titled
 * "Connect {network} in {n} steps" and shows a real capture of Builtiz's own screen for it, never another company's.
 *
 * Everything a page says is written here, per network, by hand: the registry (packages/connectors/src/rules.ts) has
 * no fields for steps, access or what Builtiz does not do. Numbers come from the registry, never retyped. A network's
 * own labels are quoted exactly as it shows them, and `checkedOn` is the day they were last read on its own pages;
 * they are read again every month. What Builtiz keeps and how to remove it says the same as the privacy policy and
 * the deletion page (site-networks.test.ts holds them together).
 *
 * Typed over every network, `null` for one with no page: a test fails when a `live` network or one in `review` has
 * none, and when a `hidden` one is drawn. A preview has its status at the top and the full review line in its questions.
 */
import { DRAFT_IMAGES_MAX, INSTAGRAM_CAROUSEL_MAX, INSTAGRAM_NAMES_MAX, INSTAGRAM_POSTS_PER_DAY, INSTAGRAM_RATIO, INSTAGRAM_TAGS_MAX, INSTAGRAM_VIDEO, RULES, X_FIRST_WEEK, YOUTUBE_TITLE_MAX, type Network } from '@builtiz/connectors/rules';
import { VIDEO_MAX_DURATION_MS, VIDEO_MIN_DURATION_MS, VIDEO_UPLOAD_MAX_BYTES } from '@builtiz/contracts';
import { FEATURES, HOSTED_NETWORKS, NETWORK_LINES, reviewLine, SITE_NETWORK_ORDER, X_IMAGE_UNCONFIRMED } from './site-claims';
import { PLANS } from './site-prices';
import captureList from './site-captures.json';
import { MASTODON_TOOL_HREF } from './site-tools';

export interface NetworkPage {
  /** The page's address under /networks: the registry's id. */
  slug: Network;
  /** The character limit and counting rules, in a few words: the registry's numbers. */
  counts: string;
  /** The steps a person takes, in order, quoting each network's own labels. The page's title counts them. */
  steps: { title: string; body: string }[];
  /** The kind of account or channel to choose in the directory. */
  destination: string;
  /** A fictional example of a post tailored to this destination. */
  example: {
    text: string;
    format: string;
    title?: string;
    details?: string;
  };
  /** The picture beside the steps: a capture from site-captures.json, by its id. */
  capture: string;
  /** One line under the picture, when the capture stops before the network's own page. */
  captureNote?: string;
  /** What a post may hold there and how Builtiz counts it, with the registry's numbers. */
  limits: string[];
  /** A free tool for this network, linked under what a post holds (lib/site-tools.ts). */
  tool?: { href: string; label: string };
  /** What Builtiz may do with the account, and what it keeps. */
  access: string[];
  /** Where the privacy policy says more, linked under what Builtiz can do (YouTube's own section, its Developer Policies III.A.2). */
  accessLink?: { href: string; label: string };
  /** What Builtiz does not do on this network. */
  notDone: string[];
  /** How to disconnect: in Builtiz first, then on the network itself. */
  disconnect: { builtiz: string; network: string };
  /** At least 4 questions, each true today and written for this network. */
  faq: { q: string; a: string }[];
  /** The day the network's own labels on this page were last read on its own pages, as `YYYY-MM-DD`. */
  checkedOn: string;
}

/** Builtiz's own labels, the same on every page: the Social accounts screen and its Disconnect. */
// The network's tile under "Connect a social account" shows its name only (read aloud: "Connect {name}").
const OPEN_SOCIAL_ACCOUNTS = (name: string) => `In Builtiz, open Social accounts and press "${name}".`;
const DISCONNECT_IN_BUILTIZ = (name: string) =>
  `In Builtiz, open Social accounts and press Disconnect on your ${name} account. Builtiz deletes its sign-in at once. Posts you scheduled for it wait, on hold, until you connect it again. Its name, handle and picture stay with your posts.`;

/**
 * Images on a network's page (15 Dec 2026): what a post may hold, from the network's rules and a draft's maximum.
 */
function imagesLimit(rules: { images?: { max: number; descriptionMax: number | null } }): string {
  if (!rules.images) throw new Error('A network page says how many images a post holds: its rules have none.');
  const most = Math.min(rules.images.max, DRAFT_IMAGES_MAX);
  const described = rules.images.descriptionMax ? `, each with a description of up to ${number(rules.images.descriptionMax)} characters` : '';
  return `A post holds up to ${most} images${described}.`;
}
const number = (value: number) => value.toLocaleString('en-US');

/** Where Instagram folds a caption, from its rules: a page never says "about 0". */
function instagramFold(): number {
  const fold = RULES.instagram.preview?.fold;
  if (!fold) throw new Error('Instagram has no fold in its rules: its page says where a caption folds.');
  return fold;
}

/** Instagram's shapes in words, from the registry: "4:5 tall to 1.91:1 wide". A changed tallest shape fails the build here. */
function instagramShapes(): string {
  if (INSTAGRAM_RATIO.min !== 4 / 5) throw new Error('Instagram\'s tallest shape changed: say it in words on its page.');
  return `4:5 tall to ${INSTAGRAM_RATIO.max}:1 wide`;
}
const INSTAGRAM_SHAPES = instagramShapes();

/** Where LinkedIn folds a long post, from its rules: a page never says "about 0". */
function linkedinFold(): number {
  const fold = RULES.linkedin.preview?.fold;
  if (!fold) throw new Error('LinkedIn has no fold in its rules: its page says where a post folds.');
  return fold;
}

const bluesky = RULES.bluesky;
const linkedin = RULES.linkedin;
const mastodon = RULES.mastodon;
const x = RULES.x;
const telegram = RULES.telegram;
const discord = RULES.discord;
const youtube = RULES.youtube;
const instagram = RULES.instagram;

const descriptionBytes = youtube.text.maxBytes;
if (!descriptionBytes) throw new Error('The YouTube page needs the description limit in bytes.');

/** Both the upload and the destination have to accept a video. */
function videoLength(network: 'youtube' | 'instagram'): string {
  const video = RULES[network].video;
  if (!video) throw new Error(`The ${network} page needs its video limits.`);
  const seconds = Math.max(video.minDurationMs, VIDEO_MIN_DURATION_MS) / 1000;
  const minutes = Math.min(video.maxDurationMs, VIDEO_MAX_DURATION_MS) / 60_000;
  return `${seconds} second${seconds === 1 ? '' : 's'} to ${minutes} minute${minutes === 1 ? '' : 's'}`;
}

export const NETWORK_PAGES: Record<Network, NetworkPage | null> = {
  bluesky: {
    slug: 'bluesky',
    example: {
      text: 'Pebble Desk now exports weekly notes as plain text. Try Export from your notes page and tell us which format you’d like next. 🚀 https://example.com/pebble',
      format: 'Text or one photo with a description',
    },
    counts: `${number(bluesky.text.max)} characters · Each emoji counts as one`,
    destination: 'Personal profile',
    steps: [
      { title: 'Create an app password', body: 'In Bluesky, go to Settings, then "Privacy and security", then "App passwords". Select "Add App Password" and name it Builtiz. Leave "Allow access to your direct messages" off.' },
      { title: 'Choose Bluesky in Builtiz', body: OPEN_SOCIAL_ACCOUNTS('Bluesky') },
      { title: 'Enter your handle and app password', body: 'Enter your handle, such as name.bsky.social. Paste your app password and press "Connect".' },
    ],
    capture: 'connect-bluesky',
    limits: [
      `A Bluesky post holds ${number(bluesky.text.max)} characters, counted the way you see them: one emoji is one character. Builtiz counts the same way as you type.`,
      'If a post is too long, shorten the Bluesky version without changing the others.',
      'Bluesky makes no link preview for a post sent by an app. So Builtiz makes it, from the page the link opens.',
      `${imagesLimit(bluesky)} A post with images shows no link preview.`,
    ],
    access: [
      'Builtiz uses the app password once, to sign in, and does not keep it. It keeps the sign-in Bluesky gives it, encrypted, and renews it itself.',
      'Builtiz reads your handle, display name, picture and account ID, and posts what you schedule. It never reads your feed or your messages.',
    ],
    notDone: [
      'Builtiz doesn’t post videos here.',
      'Builtiz posts individual updates. It doesn’t create threads.',
      'Builtiz doesn’t send replies or direct messages.',
      'You sign in with an app password. Bluesky\'s own sign-in page is not offered.',
    ],
    disconnect: {
      builtiz: DISCONNECT_IN_BUILTIZ('Bluesky'),
      network: 'In Bluesky, open Settings, then "Privacy and security", then "App passwords". Press the bin next to the one you made for Builtiz, then "Delete". Builtiz can no longer sign in with it.',
    },
    faq: [
      {
        q: 'Why an app password, not my Bluesky password?',
        a: 'You can delete an app password on Bluesky at any time, without changing your own password. Builtiz then cannot sign in. Never type your main Bluesky password into Builtiz.',
      },
      {
        q: 'Will I have to connect Bluesky again later?',
        a: 'No. Builtiz renews its sign-in itself, so your account stays connected until you disconnect it or delete the app password.',
      },
      {
        q: 'What happens if Bluesky does not answer when a post is due?',
        a: 'Builtiz checks whether the post is on Bluesky. If it is there, it shows as posted. If it shows as failed, check Bluesky before sending again.',
      },
      {
        q: 'Can I connect more than one Bluesky account?',
        a: 'Yes. Make an app password in each account, then press "Bluesky" in Social accounts.',
      },
    ],
    checkedOn: '2026-12-07',
  },
  mastodon: {
    slug: 'mastodon',
    example: {
      text: 'The Sunday Letterbox is out. This week we share three ways to turn project notes into a useful weekly update. Start with what changed, who needs to know and what comes next. Read the full issue: https://example.com/letterbox #WeeklyNotes',
      format: 'Sample newsletter announcement',
      details: 'A photo post with its image description was checked on a real Mastodon server.',
    },
    counts: `Usually ${number(mastodon.text.max)} characters · Your server sets the limit`,
    destination: 'Mastodon account',
    steps: [
      { title: 'Choose Mastodon', body: OPEN_SOCIAL_ACCOUNTS('Mastodon') },
      { title: 'Enter your full address', body: 'Include your Mastodon server, as in @name@mastodon.social. Press "Continue".' },
      { title: 'Approve access', body: 'Sign in on your Mastodon server if asked. Review the permissions and press "Authorize" to return to Builtiz.' },
    ],
    capture: 'connect-mastodon',
    limits: [
      `Each Mastodon account has its own length limit, most often ${number(mastodon.text.max)} characters. Builtiz reads your account's own limit when you connect, and counts to it.`,
      'Builtiz counts a post the way Mastodon does. Every link counts as 23 characters, and a mention like @name@mastodon.social counts only as @name.',
      'Mastodon makes the link preview itself, after the post is posted.',
      imagesLimit(mastodon),
    ],
    tool: { href: MASTODON_TOOL_HREF, label: "Look up any Mastodon server's limit" },
    access: [
      mastodon.beforeLeaving ?? '',
      'Builtiz reads your Mastodon address, display name, picture and account ID, and posts what you schedule. It keeps the sign-in encrypted.',
    ],
    notDone: [
      'Builtiz posts text with your account\'s own default visibility. It has no content warning or visibility choice per post.',
      'Builtiz doesn’t post videos here.',
      'Builtiz posts individual updates. It doesn’t create threads.',
      'Builtiz doesn’t send replies or direct messages.',
    ],
    disconnect: {
      builtiz: `${DISCONNECT_IN_BUILTIZ('Mastodon')} Disconnect also ends Builtiz's sign-in on Mastodon.`,
      network: 'In Mastodon, open "Preferences", then "Account", then "Authorized apps". Press "Revoke" next to Builtiz.',
    },
    faq: [
      {
        q: 'Does Builtiz work with my Mastodon address?',
        a: 'Builtiz works with any Mastodon address, such as @name@mastodon.social or @name@fosstodon.org. Type the whole address, with both parts.',
      },
      {
        q: 'My account allows longer posts than 500 characters. Does Builtiz know?',
        a: 'Yes. Builtiz reads your account\'s own limit when you connect, and counts to that limit.',
      },
      {
        q: 'Will I have to connect Mastodon again later?',
        a: "No. Mastodon's sign-in does not end on its own. It ends only when you disconnect, or remove Builtiz in Mastodon.",
      },
      {
        q: 'What happens if Mastodon does not answer when a post is due?',
        a: 'Builtiz reads your newest posts to check whether the post arrived. If it is there, it shows as posted. If not, it shows as failed, and you can try again.',
      },
    ],
    checkedOn: '2026-12-07',
  },
  linkedin: {
    slug: 'linkedin',
    example: {
      text: 'Curious about street photography? Join our free neighborhood photo walk this Saturday morning. We will meet at the library steps. A phone is all you need, and first-timers are welcome.',
      format: 'Text post',
      details: 'For now, use text. Builtiz hasn’t confirmed image posts on LinkedIn yet.',
    },
    counts: `${number(linkedin.text.max)} characters · “See more” after about ${number(linkedinFold())}`,
    destination: 'Personal profile only',
    steps: [
      { title: 'Choose LinkedIn', body: OPEN_SOCIAL_ACCOUNTS('LinkedIn') },
      { title: 'Approve access', body: 'Sign in to LinkedIn if asked. Review the permissions and press "Allow".' },
      { title: 'Check your profile', body: 'Back in Builtiz, look for your personal profile in Social accounts.' },
    ],
    capture: 'connect-linkedin',
    captureNote: "LinkedIn's own sign-in page opens next.",
    limits: [
      `A LinkedIn post holds ${number(linkedin.text.max)} characters. Builtiz shows the character count as you type.`,
      `LinkedIn shows about the first ${number(linkedinFold())} characters in the feed, then "…see more". Builtiz shows where your post folds before you schedule it.`,
      'LinkedIn makes no link preview for a post sent by an app. So Builtiz makes it, from the page the link opens.',
      `Use text for now. Builtiz hasn’t confirmed image delivery on LinkedIn. A Builtiz draft can hold up to ${DRAFT_IMAGES_MAX} images. LinkedIn allows apps to include 2 to ${linkedin.images!.max} images in a multi-image post.`,
    ],
    access: [
      linkedin.beforeLeaving ?? '',
      'Builtiz reads your name, picture and member ID. It posts what you schedule on your personal profile, and keeps the sign-in encrypted.',
    ],
    notDone: [
      'Builtiz posts on your personal profile only, not on a company page.',
      'A mention of a LinkedIn member is posted as plain text, not as a link to them.',
      'Builtiz doesn’t post videos here.',
      'It never comments, and never sends messages.',
    ],
    disconnect: {
      builtiz: DISCONNECT_IN_BUILTIZ('LinkedIn'),
      network: 'In LinkedIn, open "Settings & Privacy", then "Data privacy", then "Permitted services". Press "Remove" next to Builtiz.',
    },
    faq: [
      {
        q: 'Why does LinkedIn ask me to sign in again?',
        a: `LinkedIn ends an app's sign-in after ${linkedin.signInDays ?? 60} days and gives no way to renew it. Builtiz emails you a week before, and you press Reconnect.`,
      },
      {
        q: 'What happens to my posts if the sign-in ends?',
        a: 'Posts due after it ends wait, on hold. When you reconnect, Builtiz schedules the ones still ahead again. A post whose time passed stays on hold. Open it and schedule it again, or move it to drafts.',
      },
      {
        q: 'What happens if LinkedIn does not answer when a post is due?',
        a: 'LinkedIn does not let Builtiz read your posts. So Builtiz asks you to look at your recent posts there and say whether it posted. It never sends it again on its own.',
      },
      {
        q: 'Can Builtiz post to my company page?',
        a: 'No. LinkedIn lets an app like Builtiz post only on your personal profile.',
      },
    ],
    checkedOn: '2026-12-07',
  },
  x: {
    slug: 'x',
    example: {
      text: 'Stone and Grain is open from 8 am on Saturday. Fresh bread and coffee until 2 pm. See our weekend menu: https://example.com/menu',
      format: 'Text post',
      ...(FEATURES.xImagePostsConfirmed ? {} : { details: `Use text and links for now. ${X_IMAGE_UNCONFIRMED}` }),
    },
    counts: `${number(x.text.max)} characters · Each link counts as 23`,
    destination: 'X account · Paid plan',
    steps: [
      { title: 'Choose X', body: OPEN_SOCIAL_ACCOUNTS('X') },
      { title: 'Approve access', body: 'Sign in to X if asked. Review the permissions and allow Builtiz to post for you.' },
      { title: 'Check your account', body: 'Back in Builtiz, look for your X handle in Social accounts.' },
    ],
    capture: 'connect-x',
    captureNote: "X's own sign-in page opens next.",
    limits: [
      `An X post holds ${number(x.text.max)} characters, counted the way X does. Most letters count 1, and every link 23.`,
      'Chinese, Japanese and Korean characters count 2 each on X, and so does each emoji.',
      'If a post is too long, shorten the X version without changing the others.',
      'X makes the link preview itself.',
      FEATURES.xImagePostsConfirmed ? imagesLimit(x) : 'Use text and links for now.',
    ],
    access: [
      FEATURES.xImagePostsConfirmed ? x.beforeLeaving ?? '' : "X's page lists reading your posts and uploading media. Builtiz reads only your newest posts, to check that a post it sent arrived. The upload permission is for images you add to a post.",
      'Builtiz reads your username, display name, picture and account ID, and posts what you schedule. It keeps the sign-in encrypted, and renews it.',
    ],
    notDone: [
      ...(FEATURES.xImagePostsConfirmed ? [] : [X_IMAGE_UNCONFIRMED]),
      'Builtiz doesn’t post videos here.',
      'Builtiz posts individual updates. It doesn’t create threads.',
      'A post goes to one X account. X does not allow the same words on two accounts, so Builtiz does not send them.',
      'Builtiz doesn’t send replies or direct messages.',
    ],
    disconnect: {
      builtiz: `${DISCONNECT_IN_BUILTIZ('X')} Disconnect also ends Builtiz's sign-in on X.`,
      network: 'In X, open "Settings and privacy", then "Security and account access", then "Apps and sessions", then "Connected apps". Choose Builtiz and remove its access.',
    },
    faq: [
      {
        q: 'How many posts can I schedule on X?',
        a: `Builder includes ${PLANS.builder.xPostsPerMonth} X posts a month, up to ${PLANS.builder.xLinkPostsPerMonth} with links or images. Pro includes ${PLANS.pro.xPostsPerMonth}, up to ${PLANS.pro.xLinkPostsPerMonth} with links or images. A post with both counts once. These limits cover all your X accounts together. Each X account also has a limit of ${X_FIRST_WEEK.postsPerDay} posts a day during its first week on Builtiz.${FEATURES.xImagePostsConfirmed ? '' : ` ${X_IMAGE_UNCONFIRMED}`}`,
      },
      {
        q: 'Why does a short link count as 23 characters?',
        a: 'X counts every link as 23 characters, however long it is. Builtiz counts it the same way, so the number you see is the number X sees.',
      },
      {
        q: 'Will I have to connect X again later?',
        a: 'No. Builtiz renews its sign-in itself, so your account stays connected until you disconnect it or remove Builtiz on X.',
      },
      {
        q: 'What happens if X does not answer when a post is due?',
        a: 'Builtiz reads your newest posts on X to check whether the post arrived. If it is there, it shows as posted. If not, it shows as failed, and you can try again. If it cannot tell, it asks you to look.',
      },
    ],
    checkedOn: '2026-12-07',
  },
  threads: null,
  tiktok: null,
  telegram: {
    slug: 'telegram',
    example: {
      text: 'Cedar Circle planting day is this Sunday at ten in the morning. Meet by the garden gate. Bring gloves and a water bottle. See the two garden photos for our meeting spot and planting beds.',
      format: 'Photo album caption',
      details: 'Example private Telegram channel',
    },
    counts: `${number(telegram.text.max)} characters · Each emoji counts as two`,
    destination: 'Channel or group via bot',
    steps: [
      { title: 'Create a Telegram bot', body: 'In Telegram, send /newbot to @BotFather. Give your bot a name and username. Copy the bot token and keep it private.' },
      { title: 'Give the bot permission to post', body: 'For a channel, add your bot as an admin and leave "Post messages" on. For a group, add the bot. If members cannot send messages, make the bot an admin.' },
      { title: 'Choose a channel or group', body: `${OPEN_SOCIAL_ACCOUNTS('Telegram')} Paste the bot token and press "Find my channels". Choose your channel or group and press "Connect". If private chats have the same name, open the right chat in Telegram Web A. Paste the number after # exactly, including the minus sign.` },
    ],
    capture: 'connect-telegram',
    limits: [
      `A Telegram post holds ${number(telegram.text.max)} characters. Builtiz counts each emoji as two characters.`,
      'Builtiz sends your words as you wrote them. Telegram turns links, @names and hashtags into links itself.',
      'Telegram makes the link preview itself, from the first link in the post.',
      `${imagesLimit(telegram)} With images, the caption is limited to ${number(telegram.images!.textMaxWithImages!)} characters.`,
    ],
    access: [
      'Builtiz posts as your own bot, made by you in BotFather. In a channel, the post shows as the channel. In a group, it shows as your bot.',
      "Builtiz keeps your bot's token encrypted, your bot's name, and the name, @name and ID of the channel or group. It uses the token only to check the bot, list your channels and post. It has no sign-in of your own Telegram account.",
    ],
    notDone: [
      'Builtiz doesn’t post videos here.',
      'Builtiz posts individual updates. It doesn’t create threads.',
      "To list your channels and groups, it reads your bot's recent updates and keeps none of them. It never reads your members or sends direct messages.",
      'It cannot choose a topic in a group with topics.',
    ],
    disconnect: {
      builtiz: DISCONNECT_IN_BUILTIZ('Telegram'),
      network: 'In Telegram, open your channel or group, then "Administrators", and remove your bot. To stop the bot everywhere, send /token to @BotFather to make a new token.',
    },
    faq: [
      {
        q: 'Why do I need my own bot?',
        a: 'Telegram lets apps post only through a bot. With your own bot, only you decide where it posts, and you can stop it at any time in BotFather.',
      },
      {
        q: 'Can I post to a private channel?',
        a: 'Yes. Add your bot to the private channel as an admin, then press "Find my channels" in Builtiz. Builtiz lists the channels your bot joined, or that had a post, in the last day. You can also type the channel\'s number.',
      },
      {
        q: 'Will I have to connect Telegram again later?',
        a: "No. A bot token does not end on its own. You connect again only if you make a new token in BotFather or remove the bot from the channel.",
      },
      {
        q: 'What if my group becomes a supergroup?',
        a: 'Telegram gives the group a new ID. Builtiz follows it there by itself, as long as your bot may still post in it. If not, Builtiz asks you to reconnect.',
      },
      {
        q: 'What happens if Telegram does not answer when a post is due?',
        a: 'Builtiz can’t check whether Telegram received your post. If the status is unclear, check Telegram before sending again.',
      },
    ],
    checkedOn: '2026-12-08',
  },
  discord: {
    slug: 'discord',
    example: {
      text: 'Fix-It Club volunteers: our repair workshop starts at ten on Saturday morning at the community centre. Please arrive 15 minutes early to lay out tools. Reply if you can bring spare screwdrivers.',
      format: 'Sample announcement message',
      details: 'Example private channel #workshop-crew',
    },
    counts: `${number(discord.text.max)} characters · Each emoji counts as two`,
    destination: 'Text or announcement channel',
    steps: [
      { title: 'Choose Discord', body: OPEN_SOCIAL_ACCOUNTS('Discord') },
      { title: 'Review permissions', body: 'Check what Builtiz is asking for. Press "Continue to Discord".' },
      { title: 'Select a server and channel', body: 'Sign in to Discord if asked. Pick your Discord server under "Add to server" and your channel under "Add a webhook to". Press "Authorize".' },
      { title: 'Name the channel in Builtiz', body: 'Enter a familiar name, such as #releases, and press "Save name".' },
    ],
    capture: 'connect-discord',
    captureNote: "Discord's own page opens next.",
    limits: [
      `A Discord message holds ${number(discord.text.max)} characters. Builtiz counts each emoji as two characters.`,
      'Builtiz sends your words as you wrote them, and Discord keeps them as sent.',
      'Discord makes the link preview itself.',
      imagesLimit(discord),
    ],
    access: [
      'Discord makes a link for Builtiz in the one Discord channel you pick. Builtiz can post there with it, and nowhere else.',
      "Builtiz keeps that link encrypted, with your Discord channel's ID, its server's ID and the name you give it. It cannot read the Discord channel, and has no sign-in of your own Discord account.",
    ],
    notDone: [
      'Builtiz doesn’t post videos here.',
      'It posts only to text and announcement channels on Discord, never to forum or media channels.',
      'It pings no one: Builtiz sends every Discord message with mentions turned off, @everyone included.',
      'It never reads messages, and never sends direct messages.',
    ],
    disconnect: {
      builtiz: 'In Builtiz, open Social accounts and press Disconnect on your Discord channel. Builtiz asks Discord to delete its link at once. Posts you scheduled for it wait, on hold, until you connect it again.',
      network: 'In Discord, open your server\'s settings, then "Integrations", then "Webhooks", and delete the one Builtiz made.',
    },
    faq: [
      {
        q: 'Why is my Discord server not in the list?',
        a: 'Discord lists only the servers where you have "Manage Server". If yours is missing, ask the Discord server\'s owner to connect it, or to give you that permission.',
      },
      {
        q: 'Why do I name my Discord channel in Builtiz?',
        a: "Discord tells Builtiz the IDs of the server and the Discord channel, not their names. So you name the Discord channel once, and Builtiz shows that name wherever you choose where a post goes.",
      },
      {
        q: 'Will I have to connect Discord again later?',
        a: 'No. The link Discord makes for Builtiz does not end on its own. You connect again only if someone deletes it, or moves it to another Discord channel in the server\'s settings.',
      },
      {
        q: 'What happens if Discord does not answer when a post is due?',
        a: 'Builtiz cannot read a Discord channel, so it cannot check. If the status is unclear, check your Discord channel before sending again.',
      },
      {
        q: 'Will a post ping people on Discord?',
        a: 'No. Builtiz sends every Discord message with mentions turned off, so it pings no one, not even with @everyone.',
      },
    ],
    checkedOn: '2026-12-08',
  },
  // In review (decision 1A, 14 Dec 2026): public so Google's reviewer can read how Builtiz uses YouTube; it says Builtiz has not asked yet.
  youtube: {
    slug: 'youtube',
    example: {
      text: 'Paper Trail shows how to turn a week of rough notes into a short editorial update. Follow the three-step outline, then try writing your own.',
      format: 'Private video preview',
      title: 'Turn rough notes into a weekly update',
      details: 'Visibility: Private',
    },
    counts: `Video description · Up to ${number(descriptionBytes)} bytes`,
    destination: 'YouTube channel',
    steps: [
      { title: 'Choose YouTube', body: OPEN_SOCIAL_ACCOUNTS('YouTube') },
      { title: 'Use the channel owner', body: 'Choose the Google account that owns your YouTube channel. Invited managers and editors cannot connect it. Leave both permissions on: upload videos and see your YouTube channel.' },
      { title: 'Check the channel', body: 'Back in Builtiz, look for your YouTube channel in Social accounts.' },
    ],
    capture: 'connect-youtube',
    captureNote: "Google's own sign-in page opens next.",
    limits: [
      `When video uploads are enabled, a YouTube post takes one video. It can run from ${videoLength('youtube')}. Upload a file up to ${VIDEO_UPLOAD_MAX_BYTES / 1_000_000_000} GB.`,
      `Your post text becomes the description. It can use up to ${number(descriptionBytes)} bytes. Some letters and emoji use more than one byte.`,
      `Each video has a title of up to ${YOUTUBE_TITLE_MAX} characters. You choose who can watch it: Public, Unlisted or Private. You also answer whether it is made for kids, as YouTube asks of every video.`,
      'An upright or square video of 3 minutes or less becomes a Short. YouTube decides this, and Builtiz tells you before you schedule it.',
      'Neither the title nor the description may hold < or >. Builtiz says so before you schedule.',
    ],
    access: [
      "Builtiz asks Google for two things: to upload videos to your YouTube channel, and to see your YouTube account. It uploads only the videos you schedule. It reads your YouTube channel's name, handle and picture to show it. It reads your newest YouTube uploads only to check that a video it sent arrived.",
      "Builtiz keeps the YouTube sign-in encrypted and renews it itself. It reads your YouTube channel's name, handle and picture again each time it renews the sign-in. It deletes them when you disconnect, or if it has not read them again for 30 days.",
      "When you post to YouTube, you agree to YouTube's Terms of Service. Google's Privacy Policy covers what Google keeps.",
    ],
    accessLink: { href: '/privacy#youtube', label: 'How Builtiz handles YouTube data' },
    notDone: [
      'Builtiz posts one video per post. It does not post images or words alone on YouTube.',
      'It never changes or deletes a video once it is on YouTube. Do that in YouTube Studio.',
      'It sets no cover, playlist, tags or category. YouTube picks the cover from the video.',
      'It never reads your comments, your subscribers or how your videos do, and it never comments or replies.',
    ],
    disconnect: {
      builtiz:
        "In Builtiz, open Social accounts and press Disconnect on your YouTube channel. Builtiz asks Google at once to end Builtiz's access. It deletes its sign-in and your channel's ID, name, handle and picture. It keeps only a one-way code of the ID, made with Builtiz's own key, until you delete your account. Links of videos it already posted stay with your posts. Posts you scheduled for it wait, on hold, until you connect the channel again.",
      network: "Open Google's page of apps with access to your account, at security.google.com/settings/security/permissions. Choose Builtiz and remove its access.",
    },
    faq: [
      { q: 'Can I connect YouTube in Builtiz now?', a: `Not yet. ${reviewLine('youtube')} This page says how it will work once Google approves.` },
      {
        q: 'Will I have to connect YouTube again later?',
        a: 'No. Builtiz renews its sign-in itself. You connect again if you disconnect, remove Builtiz at Google, or Google ends the sign-in.',
      },
      {
        q: 'What happens if YouTube does not answer when a video is due?',
        a: 'Builtiz asks YouTube about the same upload, and finishes it if it stopped partway. It never starts a second upload for the same post. If it cannot tell, it asks you to look at your channel.',
      },
      {
        q: 'Does deleting my Builtiz data delete my videos?',
        a: 'No. Builtiz deletes only what it keeps. Videos already on YouTube stay there until you delete them on YouTube.',
      },
      {
        q: 'Can an AI assistant post my video?',
        a: 'An AI assistant you allowed can write the title and choose who can watch. You add the video and answer whether it is made for kids yourself, in Builtiz.',
      },
    ],
    checkedOn: '2026-12-14',
  },
  // In review (decision 1A, 14 Dec 2026): public so Meta's App Review can read how Builtiz uses Instagram; it says Builtiz has not asked yet.
  instagram: {
    slug: 'instagram',
    example: {
      text: 'Meet the Harbor Sketches puffin. Our first square sketch shows the character. The second image explores a wider desk scene. Which composition do you prefer?',
      format: 'Sample carousel caption',
      details: 'This example shows the caption. Instagram needs a photo or video to post.',
    },
    counts: `Photo or Reel caption · Up to ${number(instagram.text.max)} characters`,
    destination: 'Business or Creator account',
    steps: [
      { title: 'Choose Instagram', body: OPEN_SOCIAL_ACCOUNTS('Instagram') },
      { title: 'Review Meta permissions', body: 'Sign in to Meta if asked. Choose your portfolio and Instagram account, then review permission to post.' },
      { title: 'Check the account', body: 'Back in Builtiz, look for your Instagram account in Social accounts.' },
    ],
    capture: 'connect-instagram',
    captureNote: "Meta's own page opens next.",
    limits: [
      `Instagram lets apps post only to professional accounts, Business or Creator. Switching is free in the Instagram app, under Settings, then "Account type and tools".`,
      `A caption holds ${number(instagram.text.max)} characters, ${INSTAGRAM_TAGS_MAX} tags and ${INSTAGRAM_NAMES_MAX} @names. Instagram shows about the first ${number(instagramFold())} characters before "more".`,
      `A post is one photo, a carousel of up to ${INSTAGRAM_CAROUSEL_MAX} photos, or one Reel. Instagram needs pictures or a video: it takes no words alone.`,
      `Instagram takes pictures from ${INSTAGRAM_SHAPES}. Builtiz adds white bars to a picture outside that, and the preview shows them before you schedule.`,
      "In a carousel, Instagram shows every picture at the first one's shape. Builtiz adds white bars to the others to match, so none is cut.",
      `When video uploads are enabled, a Reel can run from ${videoLength('instagram')}. The MP4 file Builtiz sends to Instagram must be ${INSTAGRAM_VIDEO.maxBytes / 1_000_000} MB or smaller.`,
      `Builtiz posts up to ${INSTAGRAM_POSTS_PER_DAY} times a day to one Instagram account, the lower of the limits Meta gives. It tells you before you schedule more.`,
    ],
    access: [
      "Builtiz asks Meta for two things: to see your Instagram account, and to post to it. It posts only what you schedule. It reads your Instagram account's username, name and picture to show it. It reads your newest posts only to check that a post it sent arrived.",
      'Builtiz keeps the Meta sign-in encrypted. It does not end on a date, so Builtiz never asks you to connect again on a schedule.',
      "When you post to Instagram, Instagram's Terms of Use apply. Meta's Privacy Policy covers what Meta keeps.",
    ],
    accessLink: { href: '/privacy#instagram', label: 'How Builtiz handles Instagram data' },
    notDone: [
      'Builtiz posts photos, carousels and Reels. It does not post Stories, or a video inside a carousel.',
      'It never changes or deletes a post once it is on Instagram. Do that in the Instagram app.',
      'It adds no location, no tagged people, no collaborators and no music.',
      'It never reads your comments, your messages, who follows you or how your posts do. It never comments or replies.',
    ],
    disconnect: {
      builtiz: DISCONNECT_IN_BUILTIZ('Instagram'),
      network: 'In Meta Business, open your business portfolio\'s settings, then "Integrations", then "Connected apps". Choose Builtiz and remove it.',
    },
    faq: [
      { q: 'Can I connect Instagram in Builtiz now?', a: `Not yet. ${reviewLine('instagram')} This page says how it will work once Meta approves.` },
      {
        q: 'Can I post to a personal Instagram account?',
        a: 'No. Instagram lets apps post only to Business and Creator accounts. Switching is free, and you can switch back in the Instagram app.',
      },
      {
        q: 'Will I have to connect Instagram again later?',
        a: 'No, not on a schedule. You connect again if you remove Builtiz or move the account. Also if you switch it back to personal, or Meta ends the sign-in.',
      },
      {
        q: 'What happens if Instagram does not answer when a post is due?',
        a: 'Builtiz checks Instagram before trying again. If the result is unclear, check your account before sending again.',
      },
      {
        q: 'Why does my picture have white bars?',
        a: `Instagram takes pictures only from ${INSTAGRAM_SHAPES}. Builtiz fits a taller or wider picture inside white bars, never cutting it. In a carousel, it fits each picture to the first one's shape. The preview shows the bars first.`,
      },
    ],
    checkedOn: '2026-12-14',
  },
};

/** A network's page, with what the page draws from elsewhere: its name, its line, its title and its capture. */
export interface ShownNetworkPage extends NetworkPage {
  /** The network is in review (`review` in `HOSTED_NETWORKS`): the page says so at its top, and nobody can connect it yet. */
  inReview: boolean;
  name: string;
  href: `/networks/${string}`;
  title: string;
  line: string;
  /** The capture's file, from the repository's root as site-captures.json names it, and its words for a screen reader. */
  picture: { file: string; alt: string };
}

/**
 * The pages drawn today, in the site's order: one for each network that is `live`, then one for each in `review`
 * (marked `inReview`), so a list never puts a network nobody can connect among the open ones.
 */
export function networkPages(): ShownNetworkPage[] {
  const shown = (state: 'live' | 'review') => SITE_NETWORK_ORDER.filter((network) => HOSTED_NETWORKS[network] === state);
  return [...shown('live'), ...shown('review')].flatMap((network) => {
    const page = NETWORK_PAGES[network];
    if (!page) return [];
    const capture = captureList.captures.find((one) => one.id === page.capture);
    if (!capture) throw new Error(`The network page "${network}" names a capture that is not in site-captures.json: "${page.capture}".`);
    const name = RULES[network].name;
    return [
      {
        ...page,
        inReview: HOSTED_NETWORKS[network] === 'review',
        name,
        href: `/networks/${network}`,
        title: HOSTED_NETWORKS[network] === 'review' ? `${name} in Builtiz` : connectTitle(name, page.steps.length),
        line: NETWORK_LINES[network] ?? '',
        picture: { file: capture.file, alt: capture.alt },
      },
    ];
  });
}

/** "1 step", "3 steps". */
export function stepCount(steps: number): string {
  return `${steps} ${steps === 1 ? 'step' : 'steps'}`;
}

/** "Connect Bluesky in 3 steps", or "in 1 step". */
export function connectTitle(name: string, steps: number): string {
  return `Connect ${name} in ${stepCount(steps)}`;
}

/** The list of every network page (docs/site-guide.md, "Networks"). Drawn once there is a network page to list. */
export const NETWORKS_HREF = '/networks';

/** One page by its address, or null when there is none drawn. */
export function networkPage(slug: string): ShownNetworkPage | null {
  return networkPages().find((page) => page.slug === slug) ?? null;
}

/** "December 7, 2026", as the legal pages write a date. */
export function checkedWords(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}
