import { sampleDrafts, type ExampleNetwork } from './site-story-drafts';

export type AssistantStorySample = {
  description: string;
  title: string;
  lead: string;
  idea: string;
  drafts: Record<ExampleNetwork, string>;
};

// Only the selected guide's example crosses the server/client boundary.
const examples: Record<string, AssistantStorySample> = {
  chatgpt: {
    description: 'Turn a conversation into drafts for your social accounts.',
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
    description: 'Adapt a long article for each audience as you write.',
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
    description: 'Turn release notes into drafts from your terminal.',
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
    description: 'Explain a fix to customers while you work on your project.',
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
  'grok-build': {
    description: 'Show customers how to use a new keyboard shortcut.',
    title: 'Show what changed for customers',
    lead: 'Turn a feature you built into a useful announcement. Review each version before posting.',
    idea: 'Announce the new keyboard shortcut in our notes app. Press Control or Command plus K to find any note by its title.',
    drafts: {
      linkedin: 'Spend less time looking through folders. Our notes app now lets you search by title with a keyboard shortcut. Press Control or Command plus K to try it.',
      bluesky: 'Where did that note go? Press Control or Command plus K in our notes app to search by title. One less trip through your folders.',
      discord: 'Try our new note search shortcut: Control or Command plus K. Look up a note by title and tell us which searches work for you.',
      telegram: 'Find notes faster ⌨️\n\nPress Control or Command plus K in the notes app. Start typing a title to find your note.',
      mastodon: 'We added a keyboard shortcut to search notes by title. Press Control or Command plus K in the notes app and keep your hands on the keyboard.\n\n#WritingTools #KeyboardShortcuts',
      x: 'Looking for a note? Press Control or Command plus K in our notes app to search by title.',
    },
  },
  opencode: {
    description: 'Turn a change in your code into a tip about backups.',
    title: 'Turn a changelog into a tip',
    lead: 'Pick one change from your work in the terminal. Explain how people can use it and review the drafts.',
    idea: 'Write about our backup tool’s new dry run. It lists which files would be copied. It makes no changes.',
    drafts: {
      linkedin: 'Checking a backup before it runs can save a lot of work. Our backup tool now offers a dry run. It lists the files that would be copied without making any changes.',
      bluesky: 'Want to see what your next backup would copy? Try the new dry run in our backup tool. You will get the file list and nothing will change.',
      discord: 'Testing your backup setup? Run the new dry run first. Check the list of files it would copy and tell us how it looks. Dry runs make no changes.',
      telegram: 'New in our backup tool\n\nTry a dry run to see which files would be copied. It makes no changes.',
      mastodon: 'Our backup tool has a dry run. Review the list of files that would be copied before running a backup. The dry run makes no changes.\n\n#Backups #Software',
      x: 'Preview your next backup. A new dry run lists the files our backup tool would copy, without making changes.',
    },
  },
  perplexity: {
    description: 'Share one useful idea from your reading group.',
    title: 'Share a useful research takeaway',
    lead: 'Turn a note from your research into a post. Keep the wording tied to your source and review it first.',
    idea: 'Share this note from our reading group: try writing one question before reading an article. Return to the question when you finish.',
    drafts: {
      linkedin: 'Our reading group is trying a new habit. Before reading an article, write one question you want it to answer. When you finish, check whether you can answer it. What helps you read with purpose?',
      bluesky: 'Try this reading habit: write one question before opening an article. Revisit it once you finish. What helps you get more out of a good read?',
      discord: 'Before our next reading group meeting, write down one question before opening the article. After reading, share whether you found an answer.',
      telegram: 'A tip from our reading group 📚\n\nWrite down one question before reading an article. Return to it when you finish.',
      mastodon: 'A small reading experiment from our group. Write one question before reading an article, then revisit it at the end. Did you find an answer?\n\n#Reading #Learning',
      x: 'Before reading an article, write one question you want it to answer. Check back when you finish. Try it on your next read.',
    },
  },
  zed: {
    description: 'Explain an accessibility improvement in plain language.',
    title: 'Share the care in your design',
    lead: 'Use a change from your editor to explain a design improvement. Let Builtiz help you review the wording.',
    idea: 'Announce that our gallery lets visitors choose larger labels. They can turn on Large labels in Settings.',
    drafts: {
      linkedin: 'Small text can make a gallery harder to browse. Visitors can now choose larger labels in our gallery. Turn on Large labels in Settings and let us know how the change feels.',
      bluesky: 'Prefer bigger text while browsing our gallery? Turn on Large labels in Settings. Give it a try and tell us how it looks.',
      discord: 'We added Large labels to the gallery. Try it in Settings. If a label is still hard to read, tell us which one.',
      telegram: 'Larger gallery labels are here\n\nOpen Settings and turn on Large labels for bigger text as you browse.',
      mastodon: 'Visitors to our gallery can now choose larger labels. Turn on Large labels in Settings to try the new text size. Feedback is welcome.\n\n#Gallery #Design',
      x: 'Want bigger text in our gallery? Turn on Large labels in Settings and try browsing again.',
    },
  },
  'vs-code': {
    description: 'Show customers where to find a new export option.',
    title: 'Help people try a new feature',
    lead: 'Start with your work in the editor. Draft a clear introduction and a small next step for readers.',
    idea: 'Announce that our budgeting app can export spending as a CSV file. Choose a month on the spending page and press Export.',
    drafts: {
      linkedin: 'Preparing your month-end budget? Our budgeting app now exports spending as a CSV file. Choose a month on the spending page and press Export to use the same records in a spreadsheet.',
      bluesky: 'Budget review time? Pick a month on the spending page in our budgeting app and press Export. Your spending is available as a CSV file.',
      discord: 'The spending CSV export is ready to try. Choose a month on the spending page and press Export. Which columns would help you plan your budget?',
      telegram: 'Spending CSV export is ready\n\nChoose a month on the spending page and press Export. Open the file in your spreadsheet.',
      mastodon: 'Our budgeting app can now export spending as a CSV file. Pick a month on the spending page and press Export. Keep a copy for your own records.\n\n#Budgeting #PersonalFinance',
      x: 'Review your spending in a spreadsheet. Our budgeting app exports a CSV file. Pick a month and press Export.',
    },
  },
  gemini: {
    description: 'Turn your class plans into an invitation on the web or your phone.',
    title: 'Turn a class plan into an invitation',
    lead: 'Use the details you already discussed in Gemini to invite people to your next class. Check the time and place before scheduling.',
    idea: 'Invite beginners to a free pottery class at Cedar Studio on Sunday afternoon. We provide the clay. Ask people to bring an apron.',
    drafts: {
      linkedin: 'Try pottery for the first time this Sunday at Cedar Studio. Our free beginner class starts after lunch. We provide the clay. Bring an apron.',
      bluesky: 'What would you make from a lump of clay? Join our free pottery class for beginners at Cedar Studio, Sunday afternoon. Bring an apron.',
      discord: 'Who’s trying pottery this weekend? Meet at Cedar Studio on Sunday afternoon for a free beginner class. We have the clay. Bring an apron!',
      telegram: 'Free pottery class for beginners\nSunday afternoon · Cedar Studio\nClay provided. Bring an apron.',
      mastodon: 'Curious about pottery? Our free class at Cedar Studio is for beginners. Join us Sunday afternoon. Bring an apron and we’ll bring the clay.\n\n#Pottery',
      x: 'First time working with clay? Join our free pottery class at Cedar Studio on Sunday afternoon. Bring an apron. Clay provided.',
    },
  },
  'gemini-cli': {
    description: 'Turn a quick start guide into posts for new users.',
    title: 'Bring a short guide to more readers',
    lead: 'Use a help page or project note from your terminal. Draft one practical tip for each network.',
    idea: 'Share the quick start tip for our garden planner. Name a garden bed and add the plants you want to remember for next season.',
    drafts: {
      linkedin: 'Planning next season’s garden is easier when you know what grew where. In our garden planner, name each bed and add the plants you want to remember. Start with one bed to try it.',
      bluesky: 'Thinking about next season’s garden? Name a bed in our garden planner and add the plants you want to remember. Start with one bed.',
      discord: 'Gardeners, try naming a bed in the garden planner and adding the plants you want to remember for next season. Which plants would you put on your list?',
      telegram: 'A quick garden planner tip 🌱\n\nName a bed and add the plants you want to remember for next season.',
      mastodon: 'A small step for planning next season. Name a garden bed in our garden planner, then add the plants you want to remember. Start with one bed.\n\n#Gardening #GrowYourOwn',
      x: 'Plan next season’s garden one bed at a time. Name a bed in our garden planner and add the plants you want to remember.',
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
