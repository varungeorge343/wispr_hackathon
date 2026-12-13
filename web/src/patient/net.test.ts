import { afterEach, describe, expect, it, vi } from 'vitest';
import { postJson } from './net';

describe('a stalled network', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('gives up on a request that never answers', async () => {
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => new Promise((_ok, fail) => init.signal!.addEventListener('abort', () => fail(init.signal!.reason))));
    await expect(postJson('/api/intake/approve', {}, 10)).rejects.toThrow();
  });
});
