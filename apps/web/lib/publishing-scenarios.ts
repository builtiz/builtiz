import type { Network } from '@builtiz/connectors/rules';

type ExamplePost = {
  network: Network;
  text: string;
};

type PublishingScenario = {
  id: 'launch' | 'community' | 'event' | 'newsletter' | 'shop-hours' | 'disruption';
  title: string;
  summary: string;
  /** Only a public version can seed another network. */
  sharedVersion: 'first' | 'second';
  first: ExamplePost;
  second: ExamplePost;
  audienceTip: string;
  privacyTip: string;
  imageDescription?: string;
  relatedTool?: { href: '/tools/social-link-checker' | '/tools/social-image-checker'; label: string };
  requiresPaidPlan?: boolean;
};

/** Public, fictional examples. Opening one in a tool carries only the example's ID. */
export const scenarios: readonly [PublishingScenario, ...PublishingScenario[]] = [
  {
    id: 'launch',
    sharedVersion: 'first',
    title: 'Announce a software update',
    summary: 'Give LinkedIn readers the reason for a new feature. On Bluesky, invite people to try it and report what happens.',
    first: {
      network: 'linkedin',
      text: 'We shipped a CSV export in our small invoicing app today. It puts every paid invoice for the selected month into one file. You can find Export on the invoices page. If you prepare your own accounts, we would love to know whether the columns are useful.',
    },
    second: {
      network: 'bluesky',
      text: 'CSV export is ready in our invoicing app. Pick a month and download your paid invoices in one file. Try Export on the invoices page. Which column would make your month-end routine easier?',
    },
    audienceTip: 'Lead with the problem and the result. Link to your own release notes when the feature is ready to try.',
    privacyTip: 'Use made-up invoice details in screenshots. Keep customer names, addresses and amounts out of the announcement.',
  },
  {
    id: 'community',
    sharedVersion: 'second',
    title: 'Invite people to a community meetup',
    summary: 'Share a public invitation on Mastodon. In a Discord channel for members, include the small tasks that help the meetup happen.',
    first: {
      network: 'discord',
      text: 'Saturday’s morning repair café is at the library. Please arrive 15 minutes early if you are helping set up. Reply here if you can bring a spare screwdriver set. We will lay out the tools before guests arrive.',
    },
    second: {
      network: 'mastodon',
      text: 'Got a loose handle, a stuck drawer or a lamp that needs attention? Bring it to our repair café at the library this Saturday morning. Volunteers will help you work through the repair. New faces are welcome!',
    },
    audienceTip: 'Put the same date, place and public purpose in both posts. Keep the setup instructions for the people who help run the meetup.',
    privacyTip: 'Check who can read the Discord channel. Keep member contact details and private door codes out of the public invitation.',
  },
  {
    id: 'event',
    sharedVersion: 'first',
    title: 'Fill a workshop and remind attendees',
    summary: 'Explain what people will learn on LinkedIn. Send an arrival reminder to a Telegram group for people who have booked.',
    first: {
      network: 'linkedin',
      text: 'Could you fix a bicycle puncture on your own? Join our beginner workshop at the community centre on Sunday afternoon. We will show how to remove a wheel, find a puncture and fit a patch. Message the organizer for booking details.',
    },
    second: {
      network: 'telegram',
      text: 'A reminder for Sunday’s workshop. Meet at the community centre at the time in your booking email. Please bring your bike and arrive 10 minutes early. We will have tire levers and patches ready.',
    },
    audienceTip: 'Give new readers the reason to attend and a way to book. Tell booked attendees when to arrive and what to bring.',
    privacyTip: 'Check the Telegram group’s current visibility. Share personal booking details only with the attendee who needs them.',
  },
  {
    id: 'newsletter',
    sharedVersion: 'first',
    title: 'Share an article or newsletter',
    summary: 'Give LinkedIn readers one useful takeaway from the article. On X, lead with a short reason to open the same link.',
    first: {
      network: 'linkedin',
      text: 'This week’s newsletter covers three ways to make project handoffs clearer. My favourite is to end every handoff with the next decision, who owns it and when it is needed. Read the full guide and adapt the examples to your team. https://example.com/newsletter/handoffs',
    },
    second: {
      network: 'x',
      text: 'What’s the next decision, who owns it and when is it needed? A clear project handoff answers all three. This week’s newsletter has examples. https://example.com/newsletter/handoffs',
    },
    audienceTip: 'Use the same article link. Put a takeaway in the longer post and a clear reason to read in the shorter one.',
    privacyTip: 'Use a public article link without private subscriber details or credentials. Check the link before posting.',
    relatedTool: { href: '/tools/social-link-checker', label: 'Check how much space your link uses' },
    requiresPaidPlan: true,
  },
  {
    id: 'shop-hours',
    sharedVersion: 'first',
    title: 'Announce new shop or café hours',
    summary: 'Share changed hours and a photo of the shop sign. Repeat the essential details in both posts so people can find them without opening the image.',
    first: {
      network: 'bluesky',
      text: 'A little more time for coffee this weekend! Our café is open Saturday and Sunday from eight in the morning until four in the afternoon. The new hours are on the front door too. See you this weekend!',
    },
    second: {
      network: 'mastodon',
      text: 'Weekend hours update for our neighbourhood café. We will be open from eight in the morning until four in the afternoon on Saturday and Sunday. The sign in the photo has the same information. Stop by on your weekend walk.',
    },
    imageDescription: 'A chalkboard on the café door reads “Saturday and Sunday. Open from eight in the morning until four in the afternoon.”',
    audienceTip: 'Give the new hours in the post and the image description. Keep the essential information readable when the photo is small or unavailable.',
    privacyTip: 'Check the photo for customer faces and personal details. Add a description of the actual photo when you prepare the post.',
    relatedTool: { href: '/tools/social-image-checker', label: 'Check your photo and image description' },
  },
  {
    id: 'disruption',
    sharedVersion: 'first',
    title: 'Share a service disruption update',
    summary: 'Tell customers what is unavailable in a public Telegram announcement. Give responders instructions in a Discord channel reserved for your team.',
    first: {
      network: 'telegram',
      text: 'We are investigating an issue that prevents some people from signing in. Their existing bookings are still available to our support team. Please avoid submitting duplicate bookings. We will share another update by three this afternoon, Los Angeles time, even if the issue is still open.',
    },
    second: {
      network: 'discord',
      text: 'Sign-in disruption update for the support team. Please log affected sign-in reports in our incident tracker and use our current customer response. Keep customer details in the tracker. Confirm the next message before our afternoon update at three, Los Angeles time.',
    },
    audienceTip: 'Keep the issue, its known impact and the next update time consistent. Give customers the next safe action and give responders their own tasks.',
    privacyTip: 'Check that the Telegram announcement is public. Confirm that only the response team can read the Discord channel. Keep incident details and customer information within the authorized team.',
  },
];
