import { readFile, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import type { MediaProblem } from '@builtiz/contracts';
import { VideoRefused, type VideoConverter, type VideoFacts } from './video-facts.js';

/**
 * A stand-in for FFmpeg, for tests and local runs without it: a "video" is a file that starts with `BUILTIZ-VIDEO `
 * and a line of facts, padded to any size. Reading it answers those facts; converting it writes an "MP4" made from
 * them. Anything else is not a video. Refused in production (worker.ts): it converts nothing.
 */
const MARK = 'BUILTIZ-VIDEO ';

export interface StandInFacts {
  durationMs: number;
  width: number;
  height: number;
  /** The conversion fails part way, as a crash or a full disk would. */
  failConvert?: boolean;
  /** The conversion refuses the video for a reason trying again cannot change (FFmpeg's time limit). */
  refuse?: MediaProblem;
}

/** A stand-in video with these facts, padded to `bytes` when given. */
export function standInVideo(facts: StandInFacts, bytes?: number): Buffer {
  const head = Buffer.from(`${MARK}${JSON.stringify(facts)}\n`);
  return bytes && bytes > head.length ? Buffer.concat([head, Buffer.alloc(bytes - head.length, 0x2e)]) : head;
}

async function factsOf(path: string): Promise<StandInFacts | null> {
  const text = (await readFile(path)).subarray(0, 4096).toString('latin1');
  if (!text.startsWith(MARK)) return null;
  try {
    return JSON.parse(text.slice(MARK.length, text.indexOf('\n'))) as StandInFacts;
  } catch {
    return null;
  }
}

export function videoStandIn(): VideoConverter {
  return {
    name: 'stand-in',
    async probe(path): Promise<VideoFacts | null> {
      const facts = await factsOf(path);
      return facts ? { durationMs: facts.durationMs, width: facts.width, height: facts.height } : null;
    },
    async convert(input, output): Promise<VideoFacts> {
      const facts = await factsOf(input);
      if (!facts) throw new Error('not a stand-in video');
      if (facts.failConvert) throw new Error('the stand-in conversion failed part way');
      if (facts.refuse) throw new VideoRefused(facts.refuse);
      await writeFile(output, Buffer.from(`STAND-IN MP4 ${JSON.stringify(facts)}\n`));
      return { durationMs: facts.durationMs, width: facts.width, height: facts.height };
    },
    async poster(video, output): Promise<boolean> {
      // The "MP4" made above carries its facts: its first frame is a flat picture of the video's shape.
      const made = (await readFile(video)).toString('latin1');
      if (!made.startsWith('STAND-IN MP4 ')) return false;
      const facts = JSON.parse(made.slice('STAND-IN MP4 '.length, made.indexOf('\n'))) as StandInFacts;
      await sharp({ create: { width: Math.min(facts.width, 320), height: Math.max(1, Math.round((Math.min(facts.width, 320) * facts.height) / facts.width)), channels: 3, background: '#336699' } }).jpeg().toFile(output);
      return true;
    },
  };
}
