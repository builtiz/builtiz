/**
 * The launch post skill's page (/tools/claude-launch-post-skill): the facts given to the skill, and the posts it wrote.
 * The posts are the skill's own answer to these facts, unedited (29 Dec 2026). After changing the skill, run it on the
 * facts again and replace all four; never improve a post by hand. site-launch-skill.test.ts holds them to the limits
 * the skill states.
 */
const LINK = 'https://builtiz.com/tools/mastodon-character-limit';

export const LAUNCH_FACTS = `We built a free Mastodon character limit checker. Each Mastodon server sets its own limit. Type your Mastodon address to see how many characters your posts can have. It reads the limit from your Mastodon server. Paste a post to check that it fits. No Builtiz account needed. ${LINK}`;

export const LAUNCH_POSTS = {
  bluesky: `You're halfway through a Mastodon post and wondering if it will fit. That depends on your server, because each one sets its own limit. Paste your draft in here with your address and you'll know. It's free.

${LINK}`,
  x: `You can now look up how many characters your Mastodon posts can have. Type your address and we'll read the limit from your server. No Builtiz account needed.

${LINK}`,
  linkedin: `A post that fits on one Mastodon server can be too long for another.

There's no single number to remember, because every server picks its own. If you don't know yours, you're guessing while you write.

So we built a small page that finds it for you. It gets the number from your own server.

To try it, enter your Mastodon address. If you've already written something, paste it in and check the length. It costs nothing, and you don't need a Builtiz account.

${LINK}`,
};

export const LAUNCH_FOLLOW_UP = `Give our free checker your Mastodon address and it tells you how long your posts can be on your server. If you've tried it, what limit did it show for yours?

${LINK}`;
