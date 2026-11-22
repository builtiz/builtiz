'use client';

import { toast } from 'sonner';

/** A toast that says something was not done. It stays until it is closed, so it is never missed (review, 21 Nov). */
export function failureToast(message: string): void {
  toast(message, { duration: Number.POSITIVE_INFINITY, closeButton: true });
}
