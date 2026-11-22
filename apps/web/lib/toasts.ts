'use client';

import { toast, type ExternalToast } from 'sonner';
import { toastMs } from './toast-time';

/**
 * A message. Every message that goes away by itself goes through here, so one of 2 or more sentences always
 * stays at least 10 seconds (lib/toast-time.ts). The two that stay until they are closed (`failureToast`, and the
 * offer to update a post after leaving it) need no such rule.
 */
export function say(message: string, options: ExternalToast = {}): void {
  toast(message, { ...options, duration: toastMs(message, options.duration) });
}

/** A toast that says something was not done. It stays until it is closed, so it is never missed (review, 21 Nov). */
export function failureToast(message: string): void {
  toast(message, { duration: Number.POSITIVE_INFINITY, closeButton: true });
}
