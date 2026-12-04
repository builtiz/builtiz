/**
 * How many calls one caller may make in a minute, counted in this process's memory. The API runs as one process
 * (one Render instance; a self-hosted copy too), so a count here is the whole count. A restart forgets it, which at
 * worst lets one more minute of calls through. Used by the MCP server (mcp-server.ts): per connected assistant, and
 * per caller address for the tools that need no sign-in.
 */
export class CallLimit {
  private readonly counts = new Map<string, { start: number; calls: number }>();

  constructor(
    /** The most calls in one window. */
    readonly perWindow: number,
    readonly windowMs = 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  /** Counts `calls` calls for `key` (a batch counts each message); false when they go over the limit (then none is counted). */
  take(key: string, calls = 1): boolean {
    const now = this.now();
    const seen = this.counts.get(key);
    if (!seen || now - seen.start >= this.windowMs) {
      // A full map holds only spent windows after a minute: clear it rather than grow without end.
      if (!seen && this.counts.size >= 100_000) this.forgetSpent(now);
      if (calls > this.perWindow) return false;
      this.counts.set(key, { start: now, calls });
      return true;
    }
    if (seen.calls + calls > this.perWindow) return false;
    seen.calls += calls;
    return true;
  }

  private forgetSpent(now: number): void {
    for (const [key, seen] of this.counts) if (now - seen.start >= this.windowMs) this.counts.delete(key);
    if (this.counts.size >= 100_000) this.counts.clear();
  }
}
