// Shared by all three views: one demo per browser on a shared live link. The id is kept in localStorage,
// so the doctor view in a second window of the same browser sees this window's patient, while another
// mentor's browser (or an incognito window) gets a demo of its own. It holds no health information.

const KEY = 'intake-demo-session';

function randomId(): string {
  // randomUUID needs a secure context; a plain-http link still gets an id.
  const uuid = globalThis.crypto?.randomUUID?.();
  if (uuid) return uuid.replace(/-/g, '');
  return Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
}

export function sessionId(): string {
  try {
    let id = localStorage.getItem(KEY);
    if (!id) {
      id = randomId();
      localStorage.setItem(KEY, id);
    }
    return id;
  } catch {
    // Storage blocked: this page still gets one id for as long as it is open.
    fallback ??= randomId();
    return fallback;
  }
}
let fallback: string | undefined;

/** fetch, with this browser's demo session attached. */
export function api(url: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('x-demo-session', sessionId());
  return fetch(url, { ...init, headers });
}
