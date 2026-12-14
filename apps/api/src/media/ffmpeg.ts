import { spawn } from 'node:child_process';
import type { VideoConverter, VideoFacts } from './video.js';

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
/** Stays under the video queue's one-hour ceiling, so the run ends here, in words, rather than being cut. */
const CONVERT_MS = 55 * 60_000;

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

type Run = { code: number | null; out: string; err: string };

function run(program: string, args: string[], ms: number, signal?: AbortSignal): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (part: Buffer) => {
      if (out.length < 1_000_000) out += part.toString();
    });
    child.stderr.on('data', (part: Buffer) => {
      if (err.length < 10_000) err += part.toString();
    });
    const stop = () => child.kill('SIGKILL');
    const timer = setTimeout(stop, ms);
    signal?.addEventListener('abort', stop, { once: true });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      resolve({ code, out, err });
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
      return facts ? shown(facts) : null;
    },
    async convert(input, output, _facts, signal) {
      const facts = await probed(input, signal);
      if (!facts) throw new Error('the video could not be read again');
      const keep = ['-map', '0:v:0', '-map', '0:a:0?', '-map_metadata', '-1', '-map_metadata:s', '-1', '-map_chapters', '-1', '-sn', '-dn'];
      const convert = storable(facts)
        ? ['-c', 'copy']
        : [
            '-vf',
            `scale=w='min(${LONGEST_SIDE},iw)':h='min(${LONGEST_SIDE},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2${facts.fps > FPS_MAX || facts.fps === 0 ? ',fps=30' : ''},format=yuv420p`,
            ...['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-maxrate', '8M', '-bufsize', '16M', '-profile:v', 'high', '-threads', '1'],
            ...['-c:a', 'aac', '-b:a', '128k', '-ac', '2'],
          ];
      const result = await run('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...SAFE, '-threads', '1', '-i', input, ...keep, ...convert, '-movflags', '+faststart', '-f', 'mp4', output], CONVERT_MS, signal);
      if (result.code !== 0) throw new Error(`ffmpeg stopped (${result.code ?? 'killed'}): ${result.err.trim().slice(0, 300)}`);
      const made = await probed(output, signal);
      if (!made) throw new Error('the converted video could not be read');
      return shown(made);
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
