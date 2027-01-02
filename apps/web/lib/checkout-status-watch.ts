// The last two reads land after the first minute, without spending more of the initial provider-read budget.
const RECHECK_DELAYS = [2_000, 4_000, 8_000, 16_000, 32_000, 32_000];

/** Read a pending order's existing status only, until the caller stops waiting or the retry budget runs out. */
export function watchCheckoutStatus(read: () => Promise<void | 'busy'>, finished: () => void): () => void {
  let stopped = false;
  let index = 0;
  let timer: ReturnType<typeof setTimeout>;
  const check = async () => {
    if (stopped) return;
    if (document.hidden) {
      document.addEventListener('visibilitychange', check);
      return;
    }
    document.removeEventListener('visibilitychange', check);
    const result = await read();
    if (stopped) return;
    // A manual refresh may have captured an older snapshot. Only spend a check on an actual read.
    if (result === 'busy') {
      timer = setTimeout(check, 1_000);
      return;
    }
    const delay = RECHECK_DELAYS[++index];
    if (delay === undefined) finished();
    else timer = setTimeout(check, delay);
  };
  timer = setTimeout(check, RECHECK_DELAYS[0]);
  return () => {
    stopped = true;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', check);
  };
}

/** A date on this device can prompt a status read. Only the server can change the plan. */
export function watchPlanDeadline(when: string | null, read: () => void): () => void {
  const at = when ? Date.parse(when) : NaN;
  // A delayed provider update may still report the same deadline after it passes.
  if (!(at > Date.now())) return () => {};
  let timer: ReturnType<typeof setTimeout>;
  function wait() {
    const remaining = at - Date.now();
    if (remaining <= 0) return read();
    // Annual subscriptions can outlast the browser's maximum timeout.
    timer = setTimeout(wait, Math.min(remaining, 2_147_483_647));
  }
  wait();
  return () => clearTimeout(timer);
}
