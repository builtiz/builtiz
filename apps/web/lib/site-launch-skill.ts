/**
 * The launch post skill's page (/tools/claude-launch-post-skill): the facts given to the skill, and the posts it wrote.
 * The posts are the skill's own answer to these facts, unedited (29 Dec 2026). After changing the skill, run it on the
 * facts again and replace all four; never improve a post by hand. site-launch-skill.test.ts holds them to the limits
 * the skill states.
 */
const LINK = 'https://builtiz.com/tools/mastodon-character-limit';

export const LAUNCH_FACTS = `We built a free Mastodon character limit checker. Each Mastodon server sets its own limit. Type your Mastodon address to see how many characters your posts can have. It reads the limit from your Mastodon server. Paste a post to check that it fits. No Builtiz account needed. ${LINK}`;

export const LAUNCH_POSTS = {
  bluesky: `You finish writing a Mastodon post, then wonder if it's too long for your server. The answer depends on where your account lives. Paste your draft here with your Mastodon address and you'll know if it fits:
${LINK}`,
  x: `You can now look up how long your Mastodon posts can be. Type your address and we get the number straight from your server. It's free, and you don't need a Builtiz account.
${LINK}`,
  linkedin: `There isn't one character limit for Mastodon. Every server picks its own.

So a post that fits on one server can be too long for another.

We built a free page that tells you the number for yours. It asks your server directly, so there's nothing to look up yourself.

To try it, enter your Mastodon address. You'll see how many characters you have to work with. If you already have a draft, paste it in and check it before you post.

You can use it without signing up for Builtiz.

${LINK}`,
} as const;

export const LAUNCH_FOLLOW_UP = `Our Mastodon checker tells you your server's character limit and whether your draft fits. If you've tried it, what limit did your server turn out to have?
${LINK}`;
