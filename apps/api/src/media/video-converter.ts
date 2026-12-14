import { ffmpegConverter, ffmpegReady } from './ffmpeg.js';
import type { VideoConverter } from './video.js';
import { videoStandIn } from './video-stand-in.js';

/**
 * The worker's video converter: FFmpeg, which must be on the machine when videos are on (VIDEO_OFFERED), or the
 * worker stops at start-up saying so, before it takes any video. VIDEO_CONVERTER=stand-in uses the stand-in
 * (`video-stand-in.ts`) for local runs without FFmpeg; refused in production, where it would convert nothing.
 */
export async function videoConverterFromEnv(env: Record<string, string | undefined>): Promise<VideoConverter> {
  if (env.VIDEO_CONVERTER === 'stand-in') {
    if (env.NODE_ENV === 'production') throw new Error('VIDEO_CONVERTER=stand-in is for tests and local runs. Remove it in production.');
    return videoStandIn();
  }
  if (!(await ffmpegReady())) throw new Error('Videos are on (VIDEO_OFFERED), but FFmpeg with its H.264 encoder is not on this machine. Install it, or turn VIDEO_OFFERED off.');
  return ffmpegConverter();
}
