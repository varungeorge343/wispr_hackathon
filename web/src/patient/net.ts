import { api } from '../demoSession';

// Dev A: requests with a limit. A stalled network fails like a dropped one, so the retry and the
// "could not send" line are reached instead of the screen staying busy.

/** Longer than the server takes to give up on the model (12 s). */
export const SLOW_MS = 15_000;
const QUICK_MS = 8000;

export const request = (url: string, init: RequestInit = {}, ms = QUICK_MS) => api(url, { ...init, signal: AbortSignal.timeout(ms) });

export const postJson = (url: string, body: unknown, ms = QUICK_MS) =>
  request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, ms);
