import { describe, expect, it } from 'vitest';
import { nextPacificMidnight } from '../src/youtube/connector.js';
import { isShort, YOUTUBE_RULES } from '../src/youtube/rules.js';
import { readYoutubeDetails, youtubeDetailsProblem, youtubeDetailsToSend } from '../src/youtube/details.js';
import { imageProblems } from '../src/rules.js';

/** YouTube's rules that need no network: when the day's uploads come back, the details, and the video checks. */

describe("when Builtiz's YouTube uploads come back (midnight Pacific, a minute after)", () => {
  const at = (iso: string) => nextPacificMidnight(new Date(iso)).toISOString();
  it('a minute before midnight in winter: that midnight', () => expect(at('2026-12-15T07:59:00Z')).toBe('2026-12-15T08:01:00.000Z'));
  it('a minute after midnight in winter: the next one', () => expect(at('2026-12-15T08:01:00Z')).toBe('2026-12-16T08:01:00.000Z'));
  it('in summer: midnight is 07:00 UTC', () => expect(at('2027-07-01T12:00:00Z')).toBe('2027-07-02T07:01:00.000Z'));
  it('the night before clocks go forward: midnight still in winter time', () => expect(at('2027-03-14T07:30:00Z')).toBe('2027-03-14T08:01:00.000Z'));
  it('the day clocks go forward: the next midnight is in summer time', () => expect(at('2027-03-14T09:00:00Z')).toBe('2027-03-15T07:01:00.000Z'));
  it('the day clocks go back: the next midnight is in winter time, never an hour early', () => expect(at('2027-11-07T08:30:00Z')).toBe('2027-11-08T08:01:00.000Z'));
});

describe("YouTube's details", () => {
  it('asks for a title, who can watch and made for kids, in that order', () => {
    expect(youtubeDetailsProblem({})).toBe('title_missing');
    expect(youtubeDetailsProblem({ videoTitle: '   ' })).toBe('title_missing');
    expect(youtubeDetailsProblem({ videoTitle: 'x'.repeat(101) })).toBe('title_too_long');
    expect(youtubeDetailsProblem({ videoTitle: 'a <b>' })).toBe('title_characters');
    expect(youtubeDetailsProblem({ videoTitle: 'Week 12' })).toBe('visibility_missing');
    expect(youtubeDetailsProblem({ videoTitle: 'Week 12', visibility: 'public' })).toBe('made_for_kids_missing');
    expect(youtubeDetailsProblem({ videoTitle: 'Week 12', visibility: 'public', madeForKids: false })).toBeNull();
  });
  it('keeps only what it knows, and sends a trimmed title with made with AI off unless chosen', () => {
    expect(readYoutubeDetails({ videoTitle: 'A', visibility: 'everyone', madeForKids: 'no', extra: 1 })).toEqual({ videoTitle: 'A' });
    expect(youtubeDetailsToSend({ videoTitle: ' A ', visibility: 'private', madeForKids: true })).toEqual({ videoTitle: 'A', visibility: 'private', madeForKids: true, madeWithAi: false });
  });
});

describe("YouTube's video rules", () => {
  const video = (durationMs: number) => ({ id: 'v', kind: 'video' as const, contentType: 'video/mp4', width: 1080, height: 1920, durationMs, description: '' });
  it('needs one video', () => {
    expect(imageProblems('youtube', [], 'words')[0]).toEqual({ kind: 'video_needed' });
    expect(imageProblems('youtube', [video(5_000), video(5_000)], 'words')[0]).toEqual({ kind: 'too_many_videos', max: 1 });
    expect(imageProblems('youtube', [video(5_000)], 'words')).toEqual([]);
  });
  it('refuses a video under a second or over 12 hours', () => {
    expect(imageProblems('youtube', [video(500)], 'words')[0]).toEqual({ kind: 'video_too_short', minMs: 1_000 });
    expect(imageProblems('youtube', [video(12 * 3_600_000 + 1)], 'words')[0]).toEqual({ kind: 'video_too_long', maxMs: 12 * 3_600_000 });
  });
  it('calls an upright video of 3 minutes or less a Short', () => {
    expect(isShort({ width: 1080, height: 1920, durationMs: 180_000 })).toBe(true);
    expect(isShort({ width: 1080, height: 1920, durationMs: 180_001 })).toBe(false);
    expect(isShort({ width: 1920, height: 1080, durationMs: 30_000 })).toBe(false);
  });
  it('takes 5,000 characters of description', () => expect(YOUTUBE_RULES.text.max).toBe(5_000));
});
