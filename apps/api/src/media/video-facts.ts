import type { MediaProblem } from '@builtiz/contracts';

/** The shapes the video check and its converters share, apart so a converter needs nothing else of the API. */

/** What a video is, read from the file itself. */
export interface VideoFacts {
  durationMs: number;
  width: number;
  height: number;
}

export interface ConvertedVideo extends VideoFacts {
  /** The worker inserted a black frame before the first frame of the person's video. */
  syntheticVideoLead?: true;
}

/** A video Builtiz will not keep, for a reason trying again cannot change. */
export class VideoRefused extends Error {
  constructor(readonly problem: MediaProblem) {
    super(`the video was refused: ${problem}`);
  }
}

/** What reads and converts videos: FFmpeg on the worker, or the stand-in in tests and local runs. */
export interface VideoConverter {
  name: string;
  /** The facts of a file, or null when it is not a video Builtiz can read; `VideoRefused` when it is one Builtiz will not take. */
  probe(path: string, signal?: AbortSignal): Promise<VideoFacts | null>;
  /**
   * Converts `input` to the stored MP4 at `output`, and answers the stored file's facts. `VideoRefused` when the
   * video cannot be kept (trying again would not help); any other error is a failure the queue tries again.
   */
  convert(input: string, output: string, facts: VideoFacts, signal?: AbortSignal): Promise<ConvertedVideo>;
  /**
   * Writes the first real frame of the stored video at `video` as a picture at `output`, for the video's small copy.
   * False when no frame could be read: the video is kept without one. Never throws for the video's own faults.
   */
  poster(video: string, output: string, signal?: AbortSignal, syntheticVideoLead?: true): Promise<boolean>;
}

