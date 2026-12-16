import { spawn } from 'node:child_process';
import { VIDEO_MAX_DURATION_MS } from '@builtiz/contracts';
import { VideoRefused, type VideoConverter, type VideoFacts } from './video-facts.js';

/**
 * FFmpeg on the worker (Register 13 Dec 2026, 12): reads a video's facts with `ffprobe` and converts it with
 * `ffmpeg`, each run as its own program with its arguments as a list (never a shell), on local files only.
 *
 * A person's file is untrusted, so FFmpeg may open only local files (`-protocol_whitelist file`) and only the
 * containers a phone or a camera writes (`-format_whitelist`): a playlist dressed as an .mp4 that points at other
 * files or addresses is refused. One thread each way: on a machine with half a CPU, FFmpeg's own choice of threads
 * ran 2.7 times slower (docs/research/2026-12-14-media-and-networks/7-video-base.md).
 *
 * What is stored: one MP4, H.264 (High) and AAC, upright, at most 1,920 px on its longest side, at most 60 frames a
 * second (a faster one becomes 30), the picture and the sound only: every tag, chapter, subtitle and data track goes,
 * and with them the place the video was filmed. A file that is already that (H.264 in 8-bit 4:2:0, AAC or no sound,
 * small enough) is copied as it is, without its tags, in well under a second.
 */
const FORMATS = 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm';
const SAFE = ['-protocol_whitelist', 'file', '-format_whitelist', FORMATS];
export const LONGEST_SIDE = 1920;
const FPS_MAX = 60;
/** Reading facts takes well under a second; a file that keeps ffprobe busy longer is not one Builtiz takes. */
const PROBE_MS = 30_000;
/** One frame is read in well under a second; a video that takes longer is kept without its small copy. */
const POSTER_MS = 30_000;
/** Stays under the video queue's one-hour ceiling, so the run ends here, in words, rather than being cut. */
const CONVERT_MS = 40 * 60_000;
/**
 * The most pixels a picture of a video may have: a phone's 4K (3,840 by 2,160) and a little more. Larger is refused
 * before anything is decoded, so a crafted file cannot take the worker's memory or hours of its time.
 */
export const VIDEO_MAX_PIXELS = 4096 * 2304;
/**
 * The stored file is cut at Builtiz's longest length (a container can say it is shorter than it is) and at a size
 * no real conversion reaches (8 Mb/s for 10 minutes is 600 MB), so neither its time nor its size can run away.
 */
const OUTPUT_SECONDS_MAX = VIDEO_MAX_DURATION_MS / 1000 + 1;
const OUTPUT_BYTES_MAX = 1_500_000_000;

interface Probed {
  durationMs: number;
  width: number;
  height: number;
  rotated: boolean;
  fps: number;
  video: string;
  pixels: string;
  transfer: string | undefined;
  audio: string | null;
}

type Run = { code: number | null; out: string; err: string; timedOut: boolean };

function run(program: string, args: string[], ms: number, signal?: AbortSignal): Promise<Run> {
  return new Promise((resolve, reject) => {
    // Nothing of the worker's environment (the keys that open people's sign-ins among it) reaches FFmpeg.
    const child = spawn(program, args, { stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: process.env.PATH ?? '/usr/bin:/bin' } });
    let out = '';
    let err = '';
    child.stdout.on('data', (part: Buffer) => {
      if (out.length < 1_000_000) out += part.toString();
    });
    child.stderr.on('data', (part: Buffer) => {
      if (err.length < 10_000) err += part.toString();
    });
    let timedOut = false;
    const stop = () => child.kill('SIGKILL');
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, ms);
    // A run stopped before it began is stopped at once: an abort already sent never fires again.
    if (signal?.aborted) stop();
    else signal?.addEventListener('abort', stop, { once: true });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      resolve({ code, out, err, timedOut });
    });
  });
}

const rate = (said: unknown): number => {
  const [top, bottom] = String(said ?? '0/0').split('/').map(Number);
  return top && bottom ? top / bottom : 0;
};

async function probed(path: string, signal?: AbortSignal): Promise<Probed | null> {
  const result = await run(
    'ffprobe',
    ['-v', 'error', ...SAFE, '-show_entries', 'format=duration:stream=codec_type,codec_name,width,height,avg_frame_rate,pix_fmt,color_transfer:stream_side_data=rotation', '-of', 'json', path],
    PROBE_MS,
    signal,
  );
  if (result.code !== 0) return null;
  let said: { format?: { duration?: string }; streams?: Array<Record<string, unknown>> };
  try {
    said = JSON.parse(result.out);
  } catch {
    return null;
  }
  const video = said.streams?.find((stream) => stream.codec_type === 'video');
  const audio = said.streams?.find((stream) => stream.codec_type === 'audio');
  const width = Number(video?.width);
  const height = Number(video?.height);
  const durationMs = Math.round(Number(said.format?.duration) * 1000);
  if (!video || !(width > 0) || !(height > 0) || !Number.isFinite(durationMs)) return null;
  const rotation = Number((video.side_data_list as Array<{ rotation?: number }> | undefined)?.find((side) => side.rotation !== undefined)?.rotation ?? 0);
  return {
    durationMs,
    width,
    height,
    rotated: Math.abs(rotation) % 180 === 90,
    fps: rate(video.avg_frame_rate),
    video: String(video.codec_name ?? ''),
    pixels: String(video.pix_fmt ?? ''),
    transfer: typeof video.color_transfer === 'string' ? video.color_transfer : undefined,
    audio: audio ? String(audio.codec_name ?? '') : null,
  };
}

/** As a person sees it: a phone's upright video is stored on its side with a rotation, and is turned when shown. */
const shown = (facts: Probed): VideoFacts => ({ durationMs: facts.durationMs, width: facts.rotated ? facts.height : facts.width, height: facts.rotated ? facts.width : facts.height });

/** Already what Builtiz stores, so it is copied, not converted. */
function storable(facts: Probed): boolean {
  return facts.video === 'h264' && ['yuv420p', 'yuvj420p'].includes(facts.pixels) && (facts.audio === null || facts.audio === 'aac') && Math.max(facts.width, facts.height) <= LONGEST_SIDE && facts.fps > 0 && facts.fps <= FPS_MAX;
}

export function ffmpegConverter(): VideoConverter {
  return {
    name: 'ffmpeg',
    async probe(path, signal) {
      const facts = await probed(path, signal);
      if (facts && facts.width * facts.height > VIDEO_MAX_PIXELS) throw new VideoRefused('too_many_pixels');
      return facts ? shown(facts) : null;
    },
    async convert(input, output, _facts, signal) {
      const facts = await probed(input, signal);
      if (!facts) throw new Error('the video could not be read again');
      if (facts.width * facts.height > VIDEO_MAX_PIXELS) throw new VideoRefused('too_many_pixels');
      const keep = ['-map', '0:v:0', '-map', '0:a:0?', '-map_metadata', '-1', '-map_metadata:s', '-1', '-map_chapters', '-1', '-sn', '-dn'];
      // A copied picture keeps the notes written inside it (SEI: the camera's or encoder's own data): they are dropped.
      const convert = storable(facts)
        ? ['-c', 'copy', '-bsf:v', 'filter_units=remove_types=6']
        : [
            '-vf',
            `scale=w='min(${LONGEST_SIDE},iw)':h='min(${LONGEST_SIDE},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2${facts.fps > FPS_MAX || facts.fps === 0 ? ',fps=30' : ''},format=yuv420p`,
            // libx264 writes the input's TV captions (A53) back into the picture unless told not to.
            ...['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-maxrate', '8M', '-bufsize', '16M', '-profile:v', 'high', '-a53cc', '0', '-threads', '1'],
            ...['-c:a', 'aac', '-b:a', '128k', '-ac', '2'],
          ];
      const result = await run('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...SAFE, '-threads', '1', '-max_pixels', String(VIDEO_MAX_PIXELS), '-i', input, ...keep, ...convert, '-t', String(OUTPUT_SECONDS_MAX), '-fs', String(OUTPUT_BYTES_MAX), '-movflags', '+faststart', '-f', 'mp4', output], CONVERT_MS, signal);
      // Converting it would take longer than Builtiz gives one video: trying again would take as long.
      if (result.timedOut) throw new VideoRefused('video_too_slow');
      if (result.code !== 0) throw new Error(`ffmpeg stopped (${result.code ?? 'killed'}): ${result.err.trim().slice(0, 300)}`);
      const made = await probed(output, signal);
      if (!made) throw new Error('the converted video could not be read');
      return shown(made);
    },
    async poster(video, output, signal) {
      // One frame, the first, as a JPEG no larger than the small copy needs. The stored MP4 is Builtiz's own file,
      // read under the same limits as a person's.
      const result = await run('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...SAFE, '-threads', '1', '-max_pixels', String(VIDEO_MAX_PIXELS), '-i', video, '-map', '0:v:0', '-frames:v', '1', '-vf', "scale=w='min(1280,iw)':h='min(1280,ih)':force_original_aspect_ratio=decrease", '-q:v', '3', '-f', 'image2', '-c:v', 'mjpeg', output], POSTER_MS, signal).catch(() => null);
      return result !== null && !result.timedOut && result.code === 0;
    },
  };
}

/** Whether FFmpeg is on this machine: the worker refuses to start with videos on without it. */
export async function ffmpegReady(): Promise<boolean> {
  try {
    const [probe, convert] = await Promise.all([run('ffprobe', ['-version'], 10_000), run('ffmpeg', ['-hide_banner', '-encoders'], 10_000)]);
    return probe.code === 0 && convert.code === 0 && /libx264/.test(convert.out);
  } catch {
    return false;
  }
}
