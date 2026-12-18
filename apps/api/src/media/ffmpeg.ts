import { spawn } from 'node:child_process';
import { open, stat } from 'node:fs/promises';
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
 * small enough) can skip encoding when its timeline needs no edits.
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
  videoEnd: number | null;
  videoDelay: number;
  video: string;
  pixels: string;
  transfer: string | undefined;
  audio: string | null;
  audioEnd: number | null;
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
    ['-v', 'error', ...SAFE, '-show_entries', 'format=duration,start_time:stream=codec_type,codec_name,width,height,avg_frame_rate,pix_fmt,color_transfer,start_time,duration:stream_side_data=rotation', '-of', 'json', path],
    PROBE_MS,
    signal,
  );
  if (result.code !== 0) return null;
  let said: { format?: { duration?: string; start_time?: string }; streams?: Array<Record<string, unknown>> };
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
  const videoStart = Number(video.start_time);
  const fileStart = Number(said.format?.start_time);
  // The same WebM can start at zero or at +7 ms depending on which muxer
  // compensated for the negative Opus pre-roll. Neither is a black opening.
  const opusLead = audio?.codec_name === 'opus' && fileStart < 0 && videoStart <= -fileStart;
  const videoEnd = videoStart - fileStart + Number(video.duration);
  const audioEnd = Number(audio?.start_time) - fileStart + Number(audio?.duration);
  return {
    durationMs,
    audioEnd: Number.isFinite(audioEnd) && audioEnd > 0 ? audioEnd : null,
    width,
    height,
    rotated: Math.abs(rotation) % 180 === 90,
    fps: rate(video.avg_frame_rate),
    videoEnd: Number.isFinite(videoEnd) && videoEnd > 0 ? videoEnd : null,
    videoDelay: !opusLead && Number.isFinite(videoStart) && videoStart > 0 && Number.isFinite(fileStart) ? Math.max(0, videoStart - fileStart) : 0,
    video: String(video.codec_name ?? ''),
    pixels: String(video.pix_fmt ?? ''),
    transfer: typeof video.color_transfer === 'string' ? video.color_transfer : undefined,
    audio: audio ? String(audio.codec_name ?? '') : null,
  };
}

/** As a person sees it: a phone's upright video is stored on its side with a rotation, and is turned when shown. */
const shown = (facts: Probed): VideoFacts => ({ durationMs: facts.durationMs, width: facts.rotated ? facts.height : facts.width, height: facts.rotated ? facts.width : facts.height });

/**
 * Stream copy can expose frames hidden by an edit list or shift reordered frames when the output
 * has no edit list. Only copy a simple MP4 with a complete, uncompressed movie header. Skip the
 * media payload by offset. Unusual layouts, short reads and large headers fall back to decoding.
 */
async function canCopyTimeline(path: string): Promise<boolean> {
  const file = await open(path, 'r');
  try {
    const { size } = await file.stat();
    const header = Buffer.alloc(8);
    let offset = 0;
    let movie = false;
    for (let count = 0; count < 32 && offset < size; count++) {
      if ((await file.read(header, 0, 8, offset)).bytesRead !== 8) return false;
      const length = header.readUInt32BE(0);
      if (length < 8 || offset + length > size) return false;
      const type = header.toString('latin1', 4);
      if (type === 'moov') {
        if (movie || length > 2 * 1024 * 1024) return false;
        const body = Buffer.alloc(length - 8);
        if ((await file.read(body, 0, body.length, offset + 8)).bytesRead !== body.length) return false;
        // A match in unrelated metadata only costs an extra encode.
        if (body.includes('elst') || body.includes('ctts') || body.includes('cmov') || body.includes('mvex')) return false;
        movie = true;
      } else if (!['ftyp', 'free', 'wide', 'mdat'].includes(type)) return false;
      offset += length;
    }
    return movie && offset === size;
  } finally {
    await file.close();
  }
}

/** The codecs, dimensions and frame rate must also be suitable for stream copy. */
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
      // Hold one black frame until the intended start. Keep later frame spacing even for variable frame rates.
      // tpad adds a frame and shifts timestamps. N=1 records the first real frame's new timestamp so setpts
      // can put it back at its original offset from the file start without copying any picture into the gap.
      const videoLead = facts.videoDelay > 0
        ? `,tpad=start=1,settb=1/90000,setpts='if(eq(N,0),0,0*if(eq(N,1),st(0,PTS),0)+PTS-ld(0)+${facts.videoDelay}/TB)'`
        : '';
      // Trim only AAC padding, using that track's own end time. The container duration can
      // be inaccurate and must never decide how many of the person's frames to keep.
      const audioTrim = facts.audio === 'aac' && facts.audioEnd !== null ? `,atrim=end=${facts.audioEnd}` : '';
      const deadline = performance.now() + CONVERT_MS;
      const encode = async (resample: boolean) => {
        // On a delayed track FFmpeg 5 also subtracts the initial delay from the
        // last packet. Restore at most that gap, stopping at the video track's
        // end, not the end of any longer audio. Never bypass the source edits.
        const hold = videoLead && facts.videoEnd !== null
          ? `,tpad=stop_mode=clone:stop_duration=${facts.videoDelay},trim=duration=${facts.videoEnd - facts.videoDelay}` : '';
        const cadence = resample ? `,setpts=PTS-STARTPTS,fps=30${hold}`
          : facts.fps > FPS_MAX || facts.fps === 0 ? ',fps=30' : '';
        const convert = !resample && !videoLead && storable(facts) && (await canCopyTimeline(input))
          ? ['-c', 'copy']
          : [
              '-vf',
              `scale=w='min(${LONGEST_SIDE},iw)':h='min(${LONGEST_SIDE},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2${cadence},format=yuv420p${videoLead}`,
              // libx264 writes the input's TV captions (A53) back into the picture unless told not to.
              ...['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-maxrate', '8M', '-bufsize', '16M', '-profile:v', 'high', '-a53cc', '0', '-threads', '1'],
              // Avoid frame reordering and encode any initial audio gap as silence. Without edit
              // lists, retaining the AAC encoder's negative-time priming packet delays playback.
              '-bf', '0',
              ...(videoLead ? ['-fps_mode', 'passthrough', '-enc_time_base', '1:90000'] : []),
              ...(facts.audio ? ['-af', `aresample=48000:first_pts=0${audioTrim}`, '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-bsf:a', "noise=drop='lt(pts,0)'"] : []),
            ];
        // Remove camera and encoder notes (SEI) from both copied and encoded video.
        const mux = ['-bsf:v', 'filter_units=remove_types=6', '-movflags', '+faststart', '-use_editlist', '0'];
        const remaining = Math.ceil(deadline - performance.now());
        if (remaining <= 0) throw new VideoRefused('video_too_slow');
        const result = await run('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...SAFE, '-threads', '1', '-filter_threads', '1', '-max_pixels', String(VIDEO_MAX_PIXELS), '-i', input, ...keep, ...convert, '-t', String(OUTPUT_SECONDS_MAX), '-fs', String(OUTPUT_BYTES_MAX), ...mux, '-f', 'mp4', output], remaining, signal);
        // Converting it would take longer than Builtiz gives one video: trying again would take as long.
        if (result.timedOut) throw new VideoRefused('video_too_slow');
        if (result.code !== 0) throw new Error(`ffmpeg stopped (${result.code ?? 'killed'}): ${result.err.trim().slice(0, 300)}`);
        const made = await probed(output, signal);
        if (!made) throw new Error('the converted video could not be read');
        // FFmpeg can return success at a size limit. Reject incomplete files and conflicting
        // timelines. Allow a small difference for rounding, resampling and the last frame.
        if ((await stat(output)).size >= OUTPUT_BYTES_MAX) throw new VideoRefused('too_large');
        return made;
      };
      // FFmpeg 5 can discard a held final frame's duration, even when longer audio
      // masks the loss. Only then sample through the decoded end, within the same
      // time budget. A mismatch in the container duration alone never triggers this.
      const lostEnd = (made: Probed) => facts.videoEnd !== null && made.videoEnd !== null
        && facts.videoEnd - made.videoEnd > 0.25;
      let made = await encode(false);
      if (lostEnd(made) && facts.videoEnd !== null && facts.videoEnd <= OUTPUT_SECONDS_MAX) made = await encode(true);
      if (lostEnd(made)) throw new VideoRefused('not_a_video');
      if (Math.abs(made.durationMs - facts.durationMs) > 250) throw new VideoRefused('not_a_video');
      return videoLead ? { ...shown(made), syntheticVideoLead: true as const } : shown(made);
    },
    async poster(video, output, signal, syntheticVideoLead) {
      // Skip only the frame the converter inserted. The person's first frame may be intentionally black.
      // The stored MP4 is read under the same limits as the original.
      const scale = "scale=w='min(1280,iw)':h='min(1280,ih)':force_original_aspect_ratio=decrease";
      const filter = syntheticVideoLead ? `select='eq(n,1)',${scale}` : scale;
      const result = await run('ffmpeg', ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...SAFE, '-threads', '1', '-max_pixels', String(VIDEO_MAX_PIXELS), '-i', video, '-map', '0:v:0', '-frames:v', '1', '-vf', filter, '-q:v', '3', '-f', 'image2', '-c:v', 'mjpeg', output], POSTER_MS, signal).catch(() => null);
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
