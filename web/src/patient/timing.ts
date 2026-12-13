// Local numeric measurements for a replay harness. No transcript, audio or patient identifier.
import { api } from '../demoSession';

export function timing(stage: string, duration: number) {
  window.dispatchEvent(new CustomEvent('intake-timing', { detail: { stage, ms: Math.round(duration) } }));
}

export async function timedApi(path: string, init?: RequestInit) {
  const start = performance.now();
  try {
    return await api(path, init);
  } finally {
    timing(path.split('?')[0].split('/').pop()!, performance.now() - start);
  }
}
