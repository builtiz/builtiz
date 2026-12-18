// Run inside the image that ships the worker. The runner's FFmpeg can treat the
// final still frame of a silent screen recording differently from Debian's.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ffmpegConverter } from '../apps/api/dist/media/ffmpeg.js';

const folder = await mkdtemp(join(tmpdir(), 'worker-video-'));
try {
  const input = join(folder, 'recording.mp4');
  const output = join(folder, 'stored.mp4');
  const ffmpeg = (...args) => execFileSync('ffmpeg', ['-v', 'error', '-threads', '1', '-filter_threads', '1', ...args]);
  console.log(ffmpeg('-version').toString().split('\n')[0]);
  // Five red pictures for one second, followed by a single blue picture held
  // for three seconds. No audio track can accidentally mask a shorter video.
  ffmpeg('-f', 'lavfi', '-i', 'color=red:size=96x64:rate=5:duration=1.2',
    '-vf', "drawbox=color=blue:t=fill:enable='eq(n,5)'", '-an', '-c:v', 'libx264', '-threads', '1', '-bf', '0',
    '-bsf:v', "setts=duration='if(eq(N,5),3/TB,DURATION)'", '-use_editlist', '1', input);
  const converter = ffmpegConverter();
  const facts = await converter.probe(input);
  assert.equal(facts?.durationMs, 4000, 'fixture must contain the full three-second hold');
  const stored = await converter.convert(input, output, facts);
  assert.ok(Math.abs(stored.durationMs - 4000) < 50, 'lost the final still');
  // Sample the decoded timeline rather than comparing frame counts. The muxer
  // may repeat a picture instead of extending its duration.
  const rgb = ffmpeg('-i', output, '-vf', 'fps=2,scale=1:1,format=rgb24', '-f', 'rawvideo', '-');
  assert.equal(rgb.length, 8 * 3, 'expected eight RGB samples over four seconds');
  for (let n = 0; n < 8; n++) {
    const channel = n < 2 ? 0 : 2;
    assert.ok(rgb[n * 3 + channel] > 200, 'expected one second of red followed by three of blue');
  }
  console.log('Silent recording kept the final still:', stored.durationMs, 'ms');
} finally {
  await rm(folder, { recursive: true, force: true });
}
