import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkText } from './post-checker';
import { LAUNCH_FACTS, LAUNCH_FOLLOW_UP, LAUNCH_POSTS } from './site-launch-skill';
import launchSkill from './site-launch-instructions.json';

const skill = readFileSync(join(__dirname, '../skills/builtiz-launch-posts/SKILL.md'), 'utf8');
const words = (text: string) => text.split(/\s+/).filter(Boolean).length;

describe('the launch post skill', () => {
  it('copies the same instructions the download holds, without its header', () => {
    expect(skill.endsWith(`${launchSkill.instructions}\n`)).toBe(true);
    expect(launchSkill.instructions.startsWith('# ')).toBe(true);
  });

  it('states the limits Builtiz counts by', () => {
    expect(skill).toContain(`Bluesky: at most ${checkText('bluesky', '').limit} characters`);
    expect(skill).toContain(`X: at most ${checkText('x', '').limit} characters`);
  });

  it('shows posts that keep the skill\'s own rules', () => {
    for (const [network, text] of [['bluesky', LAUNCH_POSTS.bluesky], ['x', LAUNCH_POSTS.x], ['linkedin', LAUNCH_POSTS.linkedin], ['x', LAUNCH_FOLLOW_UP]] as const) {
      expect(checkText(network, text).difference, text).toBeGreaterThanOrEqual(0);
    }
    expect(words(LAUNCH_POSTS.linkedin)).toBeGreaterThanOrEqual(60);
    expect(words(LAUNCH_POSTS.linkedin)).toBeLessThanOrEqual(120);
    const posts = [...Object.values(LAUNCH_POSTS), LAUNCH_FOLLOW_UP];
    const link = LAUNCH_FACTS.split(' ').at(-1)!;
    for (const post of posts) expect(post.endsWith(link)).toBe(true);
    // Different openings, which is what the page promises.
    expect(new Set(posts.map((post) => post.split(' ').slice(0, 3).join(' '))).size).toBe(posts.length);
    // No number the facts do not hold.
    expect(posts.join(' ')).not.toMatch(/\d/);
  });
});
