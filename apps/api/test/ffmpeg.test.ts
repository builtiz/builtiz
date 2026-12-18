import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { smallCopy } from '../src/media/convert.js';
import { ffmpegConverter, ffmpegReady } from '../src/media/ffmpeg.js';

/**
 * FFmpeg itself, on the files a person sends (the worker's image has it; so does CI). Each input is made here by
 * FFmpeg, so the test needs nothing else. What is checked is what Builtiz promises: one H.264 and AAC MP4, upright,
 * at most 1,920 px, and nothing kept but the picture and the sound, the place it was filmed included.
 */

let folder: string;
const converter = ffmpegConverter();
const at = (name: string) => join(folder, name);

/** Makes a test clip with FFmpeg: `seconds` of a test picture and a tone, in the given codec and container. */
function clip(name: string, options: { seconds?: number; size?: string; codec?: string; extra?: string[] } = {}): string {
  const path = at(name);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=size=${options.size ?? '320x240'}:rate=30:duration=${options.seconds ?? 2}`, '-f', 'lavfi', '-i', `sine=frequency=440:duration=${options.seconds ?? 2}`, '-c:v', options.codec ?? 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', ...(options.extra ?? []), path]);
  return path;
}

function described(path: string): { streams: Array<Record<string, unknown>>; format: { format_name: string; tags?: Record<string, string> } } {
  return JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=format_name:format_tags:stream=codec_type,codec_name,codec_tag_string,width,height,pix_fmt,avg_frame_rate,nb_frames:stream_tags', '-of', 'json', path]).toString());
}

/** Encode one second of HEVC once. Copy the video 20 times and add continuous audio so AAC priming cannot shift each loop. */
function cancellationClip(): string {
  const segment = at('segment.mov');
  const input = at('long.mov');
  execFileSync('ffmpeg', [
    '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30:duration=1',
    '-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'pools=1:frame-threads=1:bframes=0', '-pix_fmt', 'yuv420p', '-tag:v', 'hvc1', segment,
  ]);
  execFileSync('ffmpeg', [
    '-v', 'error', '-y', '-stream_loop', '19', '-i', segment, '-f', 'lavfi', '-i', 'sine=frequency=440:duration=20',
    '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-tag:v', 'hvc1', '-c:a', 'aac', input,
  ]);
  return input;
}

/**
 * A clip whose picture carries TV captions (ATSC A53, as a broadcast recording or some cameras write them): an H.264
 * picture in 4:4:4, so Builtiz converts it rather than copying it, with a caption note before each frame.
 */
function captioned(name: string): string {
  const raw = at(`${name}.h264`);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=30:duration=1', '-c:v', 'libx264', '-pix_fmt', 'yuv444p', '-bsf:v', 'filter_units=remove_types=6', '-f', 'h264', raw]);
  const stream = readFileSync(raw);
  const starts: number[] = [];
  for (let i = 0; i + 3 < stream.length; i++) {
    if (stream[i] === 0 && stream[i + 1] === 0 && stream[i + 2] === 1) {
      starts.push(i);
      i += 2;
    }
  }
  // A registered user data note (SEI type 4): USA, ATSC, "GA94", captions, two caption pairs.
  const caption = Buffer.from([0xb5, 0x00, 0x31, 0x47, 0x41, 0x39, 0x34, 0x03, 0x42, 0xff, 0xfc, 0x94, 0x20, 0xfc, 0xc8, 0xc1, 0xff]);
  const note = Buffer.concat([Buffer.from([0, 0, 0, 1, 0x06, 0x04, caption.length]), caption, Buffer.from([0x80])]);
  const units: Buffer[] = [];
  starts.forEach((start, index) => {
    const unit = stream.subarray(start + 3, starts[index + 1] ?? stream.length);
    // Before each slice of a picture.
    if ([1, 5].includes(unit[0]! & 0x1f)) units.push(note);
    units.push(Buffer.concat([Buffer.from([0, 0, 0, 1]), unit]));
  });
  writeFileSync(`${raw}.captioned`, Buffer.concat(units));
  const path = at(name);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-r', '30', '-f', 'h264', '-i', `${raw}.captioned`, '-c', 'copy', path]);
  return path;
}

/** How many of a video's frames carry captions, as FFmpeg's decoder reads them. */
function captionFrames(path: string): number {
  const frames = execFileSync('ffprobe', ['-v', 'error', '-show_frames', '-show_entries', 'frame_side_data=side_data_type', '-of', 'csv', path]).toString();
  return frames.split('\n').filter((line) => /closed captions/i.test(line)).length;
}

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'builtiz-ffmpeg-'));
});
afterAll(() => rm(folder, { recursive: true, force: true }));

describe('FFmpeg on the worker', () => {
  it('is on this machine, with the H.264 encoder', async () => {
    expect(await ffmpegReady()).toBe(true);
  });

  it('reads a video’s length and size', async () => {
    const facts = await converter.probe(clip('a.mp4', { seconds: 3, size: '640x360' }));
    expect(facts).toMatchObject({ width: 640, height: 360 });
    expect(facts!.durationMs).toBeGreaterThanOrEqual(2900);
    expect(facts!.durationMs).toBeLessThanOrEqual(3100);
  });

  it('refuses what is not a video, and a playlist dressed as an .mp4 that points at another file', async () => {
    await writeFile(at('words.mp4'), 'just some words');
    expect(await converter.probe(at('words.mp4'))).toBeNull();
    await writeFile(at('list.mp4'), `#EXTM3U\n#EXTINF:2,\n${clip('target.mp4')}\n`);
    expect(await converter.probe(at('list.mp4'))).toBeNull();
    await expect(converter.convert(at('list.mp4'), at('list-out.mp4'), { durationMs: 2000, width: 320, height: 240 })).rejects.toThrow();
  });

  it('converts HEVC in a .mov to H.264 and AAC in an MP4, and keeps no place or other tags', async () => {
    const input = clip('phone.mov', { codec: 'libx265', extra: ['-tag:v', 'hvc1', '-metadata', 'location=+37.7749-122.4194/', '-metadata', 'com.apple.quicktime.location.ISO6709=+37.7749-122.4194/', '-movflags', 'use_metadata_tags'] });
    expect(JSON.stringify(described(input).format.tags ?? {})).toContain('37.7749');
    const facts = await converter.convert(input, at('phone-out.mp4'), (await converter.probe(input))!);
    expect(facts).toMatchObject({ width: 320, height: 240 });
    const out = described(at('phone-out.mp4'));
    expect(out.format.format_name).toContain('mp4');
    expect(out.streams.map((stream) => [stream.codec_type, stream.codec_name])).toEqual([
      ['video', 'h264'],
      ['audio', 'aac'],
    ]);
    expect(JSON.stringify(out)).not.toContain('37.7749');
  });

  it('copies a video that is already H.264 and AAC, without its tags', async () => {
    const input = clip('ready.mp4', { extra: ['-metadata', 'location=+48.8566+002.3522/', '-metadata', 'title=My trip'] });
    const started = Date.now();
    await converter.convert(input, at('ready-out.mp4'), (await converter.probe(input))!);
    expect(Date.now() - started).toBeLessThan(5000);
    const out = JSON.stringify(described(at('ready-out.mp4')));
    expect(out).not.toContain('48.8566');
    expect(out).not.toContain('My trip');
  });

  it('copies a ready video without the notes written inside its picture, like the camera or encoder that made it', async () => {
    const input = clip('notes.mp4');
    expect((await readFile(input)).includes('x264 - core')).toBe(true);
    await converter.convert(input, at('notes-out.mp4'), (await converter.probe(input))!);
    const out = await readFile(at('notes-out.mp4'));
    expect(out.includes('x264 - core')).toBe(false);
    expect(described(at('notes-out.mp4')).streams.map((stream) => stream.codec_name)).toEqual(['h264', 'aac']);
  });

  it('converts a video without the captions written inside its picture (ATSC A53)', async () => {
    const input = captioned('captioned.mp4');
    expect(captionFrames(input)).toBeGreaterThan(0);
    await converter.convert(input, at('captioned-out.mp4'), (await converter.probe(input))!);
    expect(described(at('captioned-out.mp4')).streams.map((stream) => stream.codec_name)).toEqual(['h264']);
    expect(captionFrames(at('captioned-out.mp4'))).toBe(0);
  });

  it('makes a large video at most 1,920 px on its longest side, keeping its shape', async () => {
    const input = clip('tall.mp4', { seconds: 1, size: '1440x2560' });
    const facts = await converter.convert(input, at('tall-out.mp4'), (await converter.probe(input))!);
    expect(facts).toMatchObject({ width: 1080, height: 1920 });
  });

  it('refuses a picture larger than a phone’s 4K before decoding it', async () => {
    const input = clip('huge.mp4', { seconds: 1, size: '4320x2432' });
    await expect(converter.probe(input)).rejects.toMatchObject({ problem: 'too_many_pixels' });
  });

  it('stops when the run is stopped', async () => {
    const input = cancellationClip();
    const facts = (await converter.probe(input))!;
    expect(facts).toMatchObject({ width: 1280, height: 720 });
    expect(facts.durationMs).toBeGreaterThanOrEqual(19_950);
    expect(facts.durationMs).toBeLessThanOrEqual(20_050);
    expect(described(input).streams).toMatchObject([
      { codec_type: 'video', codec_name: 'hevc', codec_tag_string: 'hvc1', avg_frame_rate: '30/1', nb_frames: '600' },
      { codec_type: 'audio', codec_name: 'aac' },
    ]);
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 300);
    const started = Date.now();
    await expect(converter.convert(input, at('long-out.mp4'), facts, stop.signal)).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(3000);
    // One stopped before it began does not run at all.
    const before = Date.now();
    await expect(converter.convert(input, at('long-out2.mp4'), facts, AbortSignal.abort())).rejects.toThrow();
    expect(Date.now() - before).toBeLessThan(1000);
  });
});

describe('what FFmpeg is given', () => {
  it('none of the worker’s environment: the keys that open sign-ins never reach a program reading a person’s file', async () => {
    // A stand-in ffprobe, first on the PATH, that writes down the environment it was started with.
    const bin = join(folder, 'bin');
    await (await import('node:fs/promises')).mkdir(bin);
    await writeFile(join(bin, 'ffprobe'), `#!/bin/sh\nenv > "${join(folder, 'seen-env')}"\nexit 1\n`, { mode: 0o755 });
    const path = process.env.PATH;
    process.env.PATH = `${bin}:${path}`;
    process.env.TOKEN_KEYS = 'secret-value-for-the-test';
    try {
      expect(await converter.probe(at('a.mp4'))).toBeNull();
    } finally {
      process.env.PATH = path;
      delete process.env.TOKEN_KEYS;
    }
    const seen = (await import('node:fs/promises')).readFile(join(folder, 'seen-env'), 'utf8');
    expect(await seen).toContain('PATH=');
    expect(await seen).not.toContain('secret-value-for-the-test');
  });
});

describe('a video’s first frame, for its small copy', () => {
  it('is written as a picture of the video’s shape, which the small copy is made from', async () => {
    const input = clip('wide.mp4', { size: '1920x1080' });
    const stored = at('wide-stored.mp4');
    await converter.convert(input, stored, (await converter.probe(input))!);
    expect(await converter.poster(stored, at('wide.jpg'))).toBe(true);
    const frame = await sharp(await readFile(at('wide.jpg'))).metadata();
    expect(frame).toMatchObject({ format: 'jpeg', width: 1280, height: 720 });
    expect(await smallCopy(await readFile(at('wide.jpg')))).toMatchObject({ contentType: 'image/jpeg', width: 640, height: 360 });
  });

  it('answers false, and does not throw, for a file with no picture to read', async () => {
    await writeFile(at('nothing.mp4'), 'just some words');
    expect(await converter.poster(at('nothing.mp4'), at('nothing.jpg'))).toBe(false);
  });
});

