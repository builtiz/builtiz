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
  // for three seconds. Give every source frame a three-second duration, then
  // place their start times 200 ms apart. Only the final frame keeps the full
  // duration. This also works on muxers that ignore setts packet durations.
  ffmpeg('-f', 'lavfi', '-i', 'color=red:size=96x64:rate=1/3:duration=18',
    '-vf', "settb=1/5,setpts=N,drawbox=color=blue:t=fill:enable='eq(n,5)'", '-an', '-c:v', 'libx264', '-threads', '1', '-bf', '0',
    '-fps_mode', 'passthrough', '-enc_time_base', '1:5', '-use_editlist', '1', input);
  const { packets } = JSON.parse(execFileSync('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time,duration_time', '-of', 'json', input,
  ], { encoding: 'utf8' }));
  assert.deepEqual(packets.map(({ pts_time, duration_time }) => [Number(pts_time), Number(duration_time)]),
    [[0, 0.2], [0.2, 0.2], [0.4, 0.2], [0.6, 0.2], [0.8, 0.2], [1, 3]],
    'fixture must contain five 200 ms frames and one 3 s frame');
  const sourceRgb = ffmpeg('-i', input, '-vf', 'scale=1:1,format=rgb24', '-fps_mode', 'passthrough', '-threads', '1', '-f', 'rawvideo', '-');
  assert.equal(sourceRgb.length, 6 * 3, 'fixture must decode to exactly six frames');
  for (let n = 0; n < 6; n++) {
    assert.ok(sourceRgb[n * 3 + (n < 5 ? 0 : 2)] > 200, 'fixture must decode to five red frames and one blue');
  }
  console.log('Fixture decoded: five red frames (200 ms each), one blue frame (3000 ms)');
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

  // A late picture requires a black lead. Longer audio must not hide a shortened video track.
  const delayed = join(folder, 'delayed.mp4');
  ffmpeg('-itsoffset', '0.5', '-i', input, '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=5',
    '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', delayed);
  const late = await converter.convert(delayed, output, await converter.probe(delayed));
  assert.equal(late.syntheticVideoLead, true);
  const video = ffmpeg('-i', output, '-an', '-vf', 'fps=2,scale=1:1,format=rgb24', '-threads', '1', '-f', 'rawvideo', '-');
  assert.equal(video.length, 9 * 3, 'expected 4.5 seconds of video, independent of the five-second audio');
  assert.ok(video.subarray(0, 3).every(channel => channel < 10), 'missing black lead');
  for (let n = 1; n < 9; n++) assert.ok(video[n * 3 + (n < 3 ? 0 : 2)] > 200, 'delayed picture changed timing');
  console.log('Delayed recording kept the black lead and final still');
} finally {
  await rm(folder, { recursive: true, force: true });
}
