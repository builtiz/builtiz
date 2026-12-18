import { execFileSync, spawnSync } from 'node:child_process';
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

function mp4Boxes(path: string): string[] {
  const result = spawnSync('ffprobe', ['-v', 'trace', '-show_entries', 'format=format_name', path], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr);
  return Array.from(result.stderr.matchAll(/type:'([^']+)' parent:'/g), ([, name]) => name!);
}

function expectFastStartWithoutEdits(path: string): void {
  const boxes = mp4Boxes(path);
  expect(boxes).not.toContain('elst');
  expect(boxes.indexOf('moov')).toBeGreaterThanOrEqual(0);
  expect(boxes.indexOf('mdat')).toBeGreaterThan(boxes.indexOf('moov'));
}

function firstPixel(path: string): number[] {
  return [...execFileSync('ffmpeg', [
    '-v', 'error', '-i', path, '-map', '0:v:0', '-vf', 'scale=1:1,format=rgb24',
    '-frames:v', '1', '-threads', '1', '-f', 'rawvideo', '-',
  ])];
}

function visibleFrames(path: string): Array<{ time: number; red: number; green: number }> {
  const listed: { frames: Array<{ best_effort_timestamp_time: string }> } = JSON.parse(execFileSync('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0', '-show_frames', '-show_entries', 'frame=best_effort_timestamp_time', '-of', 'json', path,
  ], { encoding: 'utf8' }));
  const pixels = execFileSync('ffmpeg', [
    '-v', 'error', '-threads', '1', '-i', path, '-map', '0:v:0', '-filter_threads', '1', '-vf', 'scale=1:1,format=rgb24',
    '-fps_mode', 'passthrough', '-threads', '1', '-f', 'rawvideo', '-',
  ]);
  expect(pixels).toHaveLength(listed.frames.length * 3);
  return listed.frames.map((frame, index) => ({
    time: Number(frame.best_effort_timestamp_time), red: pixels[index * 3]!, green: pixels[index * 3 + 1]!,
  }));
}

function pictureHash(path: string): string {
  return execFileSync('ffmpeg', [
    '-v', 'error', '-i', path, '-map', '0:v:0', '-c:v', 'rawvideo',
    '-threads', '1', '-f', 'hash', '-hash', 'sha256', '-',
  ], { encoding: 'utf8' }).trim();
}

function toneOnset(path: string): number {
  const result = spawnSync('ffmpeg', [
    '-hide_banner', '-i', path, '-map', '0:a:0',
    '-af', 'aresample=async=1:first_pts=0,silencedetect=n=-40dB:d=0.05', '-f', 'null', '-',
  ], { encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr);
  return Number(/silence_end: ([\d.]+)/.exec(result.stderr)?.[1] ?? 0);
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

  it('converts HEVC to a fast-start MP4 without edit lists or location tags', async () => {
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
    expectFastStartWithoutEdits(at('phone-out.mp4'));
  });

  it('copies ready H.264 and AAC into a fast-start MP4 without edit lists or tags', async () => {
    const input = clip('ready.mp4', {
      extra: ['-bf', '0', '-use_editlist', '0', '-metadata', 'location=+48.8566+002.3522/', '-metadata', 'title=My trip'],
    });
    expect(mp4Boxes(input)).not.toContain('elst');
    const started = Date.now();
    await converter.convert(input, at('ready-out.mp4'), (await converter.probe(input))!);
    expect(Date.now() - started).toBeLessThan(5000);
    const out = JSON.stringify(described(at('ready-out.mp4')));
    expect(out).not.toContain('48.8566');
    expect(out).not.toContain('My trip');
    expect(pictureHash(at('ready-out.mp4'))).toBe(pictureHash(input));
    expectFastStartWithoutEdits(at('ready-out.mp4'));
  });

  it('keeps pre-trim frames hidden when removing MP4 edit lists', async () => {
    const original = at('trim-source.mp4');
    const trimmed = at('trimmed.mp4');
    execFileSync('ffmpeg', [
      '-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=160x90:r=30:d=1',
      '-f', 'lavfi', '-i', 'color=green:s=160x90:r=30:d=2',
      '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0', '-c:v', 'libx264',
      '-threads', '1', '-g', '90', '-sc_threshold', '0', '-bf', '0', original,
    ]);
    // Cut between keyframes. The edit list hides red frames still present in the encoded file.
    execFileSync('ffmpeg', [
      '-v', 'error', '-ss', '1.2', '-i', original, '-t', '1.5', '-c', 'copy', trimmed,
    ]);
    const inputFacts = (await converter.probe(trimmed))!;
    expect(mp4Boxes(trimmed)).toContain('elst');
    const visiblePixel = firstPixel(trimmed);
    expect(visiblePixel[0]).toBeLessThan(20);
    expect(visiblePixel[1]).toBeGreaterThan(100);

    const output = at('trim-out.mp4');
    const facts = await converter.convert(trimmed, output, inputFacts);
    const [red, green] = firstPixel(output);
    expect(red).toBeLessThan(20);
    expect(green).toBeGreaterThan(100);
    expect(Math.abs(facts.durationMs - inputFacts.durationMs)).toBeLessThanOrEqual(50);
    expectFastStartWithoutEdits(output);
  });

  it('keeps delayed audio in sync when removing MP4 edit lists', async () => {
    const original = clip('delay-source.mp4', { seconds: 3 });
    const delayed = at('delayed.mp4');
    execFileSync('ffmpeg', [
      '-v', 'error', '-i', original, '-itsoffset', '0.6', '-i', original,
      '-map', '0:v:0', '-map', '1:a:0', '-c', 'copy', '-t', '3', delayed,
    ]);
    const inputFacts = (await converter.probe(delayed))!;
    expect(mp4Boxes(delayed)).toContain('elst');
    const start = toneOnset(delayed);
    expect(start).toBeGreaterThan(0.55);
    expect(start).toBeLessThan(0.65);

    const output = at('delay-out.mp4');
    const facts = await converter.convert(delayed, output, inputFacts);
    // Allow room for an AAC frame of priming and modest differences between FFmpeg versions.
    expect(Math.abs(toneOnset(output) - start)).toBeLessThanOrEqual(0.05);
    expect(Math.abs(facts.durationMs - inputFacts.durationMs)).toBeLessThanOrEqual(50);
    expectFastStartWithoutEdits(output);
  });

  it.each([{ rate: 30, delay: 0.5 }, { rate: 12, delay: 0.53 }])('keeps the initial video gap and picture timing at $rate fps', async ({ rate, delay }) => {
    const original = at(`late-video-source-${rate}.mp4`);
    const input = at(`late-video-${rate}.mp4`);
    execFileSync('ffmpeg', [
      '-v', 'error', '-filter_complex_threads', '1', '-f', 'lavfi', '-i', `color=red:s=160x90:r=${rate}:d=1`,
      '-f', 'lavfi', '-i', 'color=green:s=160x90:r=30:d=2',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=3',
      '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0[v]', '-map', '[v]', '-map', '2:a:0', '-af', 'adelay=150:all=1',
      '-t', '3', '-c:v', 'libx264', '-threads', '1', '-bf', '0', '-fps_mode', 'vfr', '-c:a', 'aac', original,
    ]);
    execFileSync('ffmpeg', [
      '-v', 'error', '-itsoffset', String(delay), '-i', original, '-i', original, '-map', '0:v:0', '-map', '1:a:0', '-c', 'copy', input,
    ]);
    const originalFrames = visibleFrames(input);
    const audioStart = toneOnset(input);
    expect(originalFrames[0]!.time).toBeCloseTo(delay, 2);
    expect(audioStart).toBeGreaterThan(0.12);

    const output = at(`late-video-${rate}-out.mp4`);
    await converter.convert(input, output, (await converter.probe(input))!);
    const frames = visibleFrames(output);
    expect(frames[0]).toMatchObject({ time: 0, red: 0, green: 0 });
    const visible = frames.filter((frame) => frame.red > 100 || frame.green > 80);
    expect(visible).toHaveLength(originalFrames.length);
    visible.forEach((frame, index) => {
      const original = originalFrames[index]!;
      expect(Math.abs(frame.time - original.time)).toBeLessThanOrEqual(0.02);
      expect(frame.red > 100).toBe(original.red > 100);
      expect(frame.green > 80).toBe(original.green > 80);
    });
    expect(Math.abs(toneOnset(output) - audioStart)).toBeLessThanOrEqual(0.05);
    expectFastStartWithoutEdits(output);
  });

  it('uses the visible first frame for a WebM poster despite negative Opus pre-roll', async () => {
    const input = at('audio-pre-roll.webm');
    execFileSync('ffmpeg', [
      '-v', 'error', '-f', 'lavfi', '-i', 'color=red:size=96x64:rate=10:duration=2',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
      '-c:v', 'libvpx-vp9', '-threads', '1', '-c:a', 'libopus', input,
    ]);
    const output = at('audio-pre-roll.mp4');
    await converter.convert(input, output, (await converter.probe(input))!);
    expect(firstPixel(output)[0]).toBeGreaterThan(200);
  });

  it('keeps a rotated phone video upright when decoding the edited timeline', async () => {
    const input = clip('portrait.mp4', { size: '160x90' });
    // FFmpeg releases disagree on the rotate metadata flag. Set the first track's
    // display matrix directly in the version 0 track header, as a phone does.
    const bytes = readFileSync(input);
    const track = bytes.indexOf('tkhd');
    expect(track).toBeGreaterThan(0);
    expect(bytes[track + 4]).toBe(0);
    const matrix = track + 44;
    expect(bytes.readInt32BE(matrix)).toBe(65536);
    [0, -65536, 0, 65536, 0].forEach((value, index) => bytes.writeInt32BE(value, matrix + index * 4));
    writeFileSync(input, bytes);
    const facts = (await converter.probe(input))!;
    expect(facts).toMatchObject({ width: 90, height: 160 });
    const output = at('portrait-out.mp4');
    const result = await converter.convert(input, output, facts);
    expect(result).toMatchObject({ width: 90, height: 160 });
    expect(described(output).streams[0]).toMatchObject({ width: 90, height: 160 });
    expectFastStartWithoutEdits(output);
  });

  it('refuses an inconsistent timeline instead of silently cutting the last two seconds', async () => {
    const input = at('wrong-duration.mkv');
    execFileSync('ffmpeg', [
      '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=96x64:rate=10:duration=6',
      '-c:v', 'libx264', '-threads', '1', '-write_crc32', '0', input,
    ]);
    // Change only the Matroska Duration element (float64 in milliseconds). All 60 frames still decode.
    const bytes = readFileSync(input);
    const duration = Buffer.from('44898840b7700000000000', 'hex');
    const offset = bytes.indexOf(duration);
    expect(offset).toBeGreaterThan(0);
    bytes.writeDoubleBE(4000, offset + 3);
    writeFileSync(input, bytes);
    const facts = (await converter.probe(input))!;
    expect(facts.durationMs).toBe(4000);
    await expect(converter.convert(input, at('wrong-duration-out.mp4'), facts)).rejects.toMatchObject({ problem: 'not_a_video' });
  });

  it.each([3, 600])('does not extend a %is video when resampling 44.1 kHz audio', async (seconds) => {
    const input = at(`44k-${seconds}.mp4`);
    execFileSync('ffmpeg', [
      '-v', 'error', '-f', 'lavfi', '-i', `color=blue:s=16x16:r=1:d=${seconds}`,
      '-f', 'lavfi', '-i', `anullsrc=r=44100:cl=mono:d=${seconds}`,
      '-c:v', 'libx264', '-c:a', 'aac', '-shortest', input,
    ]);
    const inputFacts = (await converter.probe(input))!;
    expect(inputFacts.durationMs).toBe(seconds * 1000);

    const output = at(`44k-${seconds}-out.mp4`);
    const facts = await converter.convert(input, output, inputFacts);
    expect(facts.durationMs).toBeGreaterThanOrEqual(inputFacts.durationMs - 30);
    expect(facts.durationMs).toBeLessThanOrEqual(inputFacts.durationMs);
    expectFastStartWithoutEdits(output);
  });

  it('keeps video starting on time when input has reordered frames', async () => {
    const input = at('reordered.mp4');
    execFileSync('ffmpeg', [
      '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=24:duration=3',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=3',
      '-c:v', 'libx264', '-c:a', 'aac', '-shortest', '-use_editlist', '0', '-movflags', '+negative_cts_offsets', input,
    ]);
    const boxes = mp4Boxes(input);
    expect(boxes).toContain('ctts');
    expect(boxes).not.toContain('elst');

    const output = at('reordered-out.mp4');
    const inputFacts = (await converter.probe(input))!;
    const facts = await converter.convert(input, output, inputFacts);
    const start = Number(execFileSync('ffprobe', [
      '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=start_time',
      '-of', 'default=noprint_wrappers=1:nokey=1', output,
    ], { encoding: 'utf8' }).trim());
    expect(Math.abs(start)).toBeLessThanOrEqual(0.035);
    expect(Math.abs(facts.durationMs - inputFacts.durationMs)).toBeLessThanOrEqual(35);
    expectFastStartWithoutEdits(output);
  });

  it('copies a ready video without the notes written inside its picture, like the camera or encoder that made it', async () => {
    const input = clip('notes.mp4', { extra: ['-bf', '0', '-use_editlist', '0'] });
    expect(mp4Boxes(input)).not.toContain('elst');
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

  it('skips only the synthetic video lead when making a poster', async () => {
    for (const blackOpening of [false, true]) {
      const original = at(`poster-source-${blackOpening}.mp4`);
      const input = at(`poster-delayed-${blackOpening}.mp4`);
      const output = at(`poster-stored-${blackOpening}.mp4`);
      const poster = at(`poster-${blackOpening}.jpg`);
      execFileSync('ffmpeg', [
        '-v', 'error', '-f', 'lavfi', '-i', 'color=red:size=96x64:rate=30:duration=1',
        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=1', '-filter_threads', '1',
        ...(blackOpening ? ['-vf', "drawbox=x=0:y=0:w=iw:h=ih:color=black:t=fill:enable='eq(n,0)'"] : []),
        '-c:v', 'libx264', '-threads', '1', '-bf', '0', '-c:a', 'aac', original,
      ]);
      execFileSync('ffmpeg', [
        '-v', 'error', '-itsoffset', '0.03', '-i', original, '-i', original,
        '-map', '0:v:0', '-map', '1:a:0', '-c', 'copy', input,
      ]);

      const stored = await converter.convert(input, output, (await converter.probe(input))!);
      expect(stored.syntheticVideoLead).toBe(true);
      expect(firstPixel(output)).toEqual([0, 0, 0]);
      expect(await converter.poster(output, poster, undefined, stored.syntheticVideoLead)).toBe(true);
      const [red, green, blue] = await sharp(poster).resize(1, 1).raw().toBuffer();
      if (blackOpening) expect(red).toBeLessThan(10);
      else expect(red).toBeGreaterThan(200);
      expect(green).toBeLessThan(10);
      expect(blue).toBeLessThan(10);
    }
  });

  it('answers false, and does not throw, for a file with no picture to read', async () => {
    await writeFile(at('nothing.mp4'), 'just some words');
    expect(await converter.poster(at('nothing.mp4'), at('nothing.jpg'))).toBe(false);
  });
});

