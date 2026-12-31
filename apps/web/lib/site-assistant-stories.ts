import { sampleDrafts, type ExampleNetwork } from './site-story-drafts';

export type AssistantStorySample = {
  title: string;
  lead: string;
  idea: string;
  drafts: Record<ExampleNetwork, string>;
};

// Only the selected guide's example crosses the server/client boundary.
const examples: Record<string, AssistantStorySample> = {
  chatgpt: {
    title: 'Turn a chat into an invitation',
    lead: 'Use the plans from your conversation to draft an invitation for each network. Review the drafts in Builtiz.',
    idea: 'From our chat, invite people to a free sketch walk this Saturday morning at Oak Park. Bring a pencil.',
    drafts: {
      linkedin: 'Join us at Oak Park this Saturday morning for a free sketch walk. Bring a pencil and practice drawing what you notice along the way.',
      bluesky: 'What would you sketch first at Oak Park? Bring a pencil this Saturday morning and join our free sketch walk.',
      discord: 'Who’s coming to the free sketch walk? Meet at Oak Park this Saturday morning. Bring a pencil and share your sketches here afterward.',
      telegram: 'Free sketch walk this Saturday morning ✏️\n\nMeet at Oak Park. Bring a pencil.',
      mastodon: 'Let’s draw outdoors together. Bring a pencil to Oak Park this Saturday morning for a free sketch walk.\n\n#UrbanSketching #Drawing',
      x: 'One pencil, one park. Join our free sketch walk at Oak Park this Saturday morning. Bring a pencil.',
    },
  },
  claude: {
    title: 'Give your newsletter a second life',
    lead: 'Pull one useful tip from your latest issue. Adapt it for each network and review the drafts in Builtiz.',
    idea: 'Share the tip from my newsletter about reading a draft aloud to catch long sentences. Ask readers what they do.',
    drafts: {
      linkedin: 'A quick editing habit from this week’s newsletter. Read your draft aloud. If you run out of breath, split the sentence. What helps you edit your own work?',
      bluesky: 'Try reading your draft aloud. Out of breath halfway through a sentence? That’s a good place to split it. What’s your editing trick?',
      discord: 'Writers, try reading your draft aloud before sharing it here. Where do you pause? Tell us how you spot a sentence that’s too long.',
      telegram: 'This week’s writing tip\n\nRead your draft aloud. Split any sentence you can’t finish in one breath. What helps you edit?',
      mastodon: 'Reading my draft aloud helps me spot long sentences that look fine on the page. How do you edit your own writing?\n\n#Writing #Editing',
      x: 'Read your draft aloud. If you need a second breath to finish a sentence, try making it two. What’s your editing trick?',
    },
  },
  'claude-code': {
    title: 'Turn release notes into posts',
    lead: 'Start in your terminal. Turn a list of changes into a quick update for each network.',
    idea: 'Summarize these release notes for travelers. Offline maps are here. Download a city before your trip to search streets without a signal.',
    drafts: {
      linkedin: 'Traveling without reliable coverage? Our new offline maps let you search streets without a signal. Download a city before your trip.',
      bluesky: 'No signal on the train? You can now search streets offline. Download a city map before you leave.',
      discord: 'Offline maps are ready to try. Download a city, switch to airplane mode and search for a street. Tell us here how it goes.',
      telegram: 'New in maps 🗺️\n\nDownload a city before you travel. You can now search its streets even without a signal.',
      mastodon: 'Our latest release adds offline street search. Download a city map before your trip and use it without a data connection.\n\n#OfflineMaps #Travel',
      x: 'Lost your signal? Keep your map. Download a city before you travel and search streets offline.',
    },
  },
  codex: {
    title: 'Tell people what you fixed',
    lead: 'Turn a code change into a customer update. Review each version in Builtiz before you post.',
    idea: 'Explain our fix for duplicate receipts in plain language. Customers now get one receipt per order. No action needed.',
    drafts: {
      linkedin: 'Some customers received two email receipts for one order. We fixed the issue. You will now get one receipt per order, with no action needed.',
      bluesky: 'Two receipts for one order? We fixed that. You will now get one email receipt per order. No action needed.',
      discord: 'Thanks to everyone who reported duplicate receipts here. We fixed the issue. You will get one receipt per order. You don’t need to change anything.',
      telegram: 'Duplicate receipts fixed\n\nYou will now receive one email receipt per order. No action needed.',
      mastodon: 'We fixed an issue that sent duplicate email receipts. Each order now gets one receipt. You don’t need to change any settings.\n\n#ProductUpdate',
      x: 'We fixed duplicate receipts. One order, one receipt. No action needed.',
    },
  },
};

export function assistantSample(id?: string) {
  return id && Object.hasOwn(examples, id) ? examples[id] : undefined;
}

export const generalSample = {
  idea: 'Announce dark mode in our writing app. Say where to find it in Settings and ask for feedback.',
  drafts: sampleDrafts,
};
