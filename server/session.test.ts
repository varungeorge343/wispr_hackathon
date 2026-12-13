import { describe, expect, it, vi } from 'vitest';
import script from '../engine/script.json';
import mockBrief from '../shared/mockBrief.json';
import type { BriefInput } from '../shared/types';
import { createExtractor, createSpeech } from './routes/ai';
import { createStore, store, storeFor } from './store';

const brief = mockBrief as BriefInput;
const req = (session?: string) => ({ get: (name: string) => (name === 'x-demo-session' ? session : undefined) });
const A = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const B = 'ffffeeeeddddccccbbbbaaaa99998888';

describe('one demo per browser', () => {
  it('gives two browsers separate demos', () => {
    storeFor(req(A)).reset();
    storeFor(req(B)).reset();
    expect(storeFor(req(A)).approve(brief).code).toBe(200);
    expect(storeFor(req(A)).status(brief.appointment_id).body.status).toBe('locked');
    expect(storeFor(req(B)).status(brief.appointment_id).body.status).toBe('none');
  });

  it('a Reset in one browser leaves the other alone', () => {
    storeFor(req(A)).reset();
    storeFor(req(B)).reset();
    storeFor(req(A)).approve(brief);
    storeFor(req(B)).reset();
    expect(storeFor(req(A)).status(brief.appointment_id).body.status).toBe('locked');
  });

  it('the same id always reaches the same demo, as the doctor window needs', () => {
    expect(storeFor(req(A))).toBe(storeFor(req(A)));
  });

  it('a request with no id, or a malformed one, uses the shared demo', () => {
    expect(storeFor(req())).toBe(store);
    expect(storeFor(req('short'))).toBe(store);
    expect(storeFor(req('../../etc/passwd'))).toBe(store);
  });

  it('forgets a demo left idle for over two hours', () => {
    const t0 = Date.parse('2026-12-13T10:00:00Z');
    const first = storeFor(req(A), t0);
    expect(storeFor(req(A), t0 + 60_000)).toBe(first);
    storeFor(req(B), t0 + 3 * 60 * 60_000); // any later request sweeps idle demos
    expect(storeFor(req(A), t0 + 3 * 60 * 60_000)).not.toBe(first);
  });
});

describe('sending a brief', () => {
  it('answers with the status only, never the brief back', () => {
    const s = createStore();
    const r = s.approve(brief);
    expect(r.code).toBe(200);
    expect(r.body).toEqual({ status: 'locked' });
  });
});

describe('allowance per browser on a public link', () => {
  const KEY = { SARVAM_API_KEY: 'test-key' };
  const BODY = { utterances: ['teen din se khujli hai'], lang: 'hi' };
  const ok = () => new Response(JSON.stringify({ choices: [{ message: { content: '{"symptoms":[],"slots":[]}' } }], audios: ['eA=='] }), { status: 200 });

  it('one browser cannot use up understanding for everyone', async () => {
    const extract = createExtractor(vi.fn(async () => ok()));
    for (let i = 0; i < 10; i++) expect((await extract(BODY, KEY, A)).code).toBe(200);
    expect((await extract(BODY, KEY, A)).code).toBe(429);
    expect((await extract(BODY, KEY, B)).code).toBe(200);
  });

  it('one browser cannot use up speech for everyone', async () => {
    const now = Date.UTC(2026, 11, 13);
    const speech = createSpeech(vi.fn(async () => ok()), () => now);
    for (let i = 0; i < 30; i++) expect((await speech.speak({ text: 'x', lang: 'hi' }, KEY, A)).code).toBe(200);
    expect((await speech.speak({ text: 'x', lang: 'hi' }, KEY, A)).code).toBe(429);
    expect((await speech.speak({ text: 'x', lang: 'hi' }, KEY, B)).code).toBe(200);
  });

  it('understanding gives up within its time budget, so the rules take over', async () => {
    // The service never answers: each try waits until its signal aborts it.
    const hang = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted')))));
    const started = Date.now();
    const r = await createExtractor(hang)(BODY, KEY, A.replace('a', 'c'));
    expect(r.code).toBe(502);
    expect(Date.now() - started).toBeLessThan(11_000);
    expect(hang).toHaveBeenCalledTimes(1); // no second try once the budget is spent
  }, 15_000);
});

describe('the app voice', () => {
  const KEY = { SARVAM_API_KEY: 'test-key' };
  const audio = () => vi.fn(async () => new Response(JSON.stringify({ audios: ['eA=='] }), { status: 200 }));

  it('keeps a fixed line after the first time, so it plays at once and costs nothing again', async () => {
    const send = audio();
    const speech = createSpeech(send);
    const line = { text: script.lines.anything_else.hi, lang: 'hi' };
    expect((await speech.speak(line, KEY)).code).toBe(200);
    expect((await speech.speak(line, KEY)).code).toBe(200);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('never keeps anything built from her words', async () => {
    const send = audio();
    const speech = createSpeech(send);
    const summary = { text: 'आपको तीन हफ़्ते से खुजली की तकलीफ़ है।', lang: 'hi' };
    await speech.speak(summary, KEY);
    await speech.speak(summary, KEY);
    expect(send).toHaveBeenCalledTimes(2);
  });
});

describe('with the phone line on', () => {
  it('gives every browser the store a call writes to', () => {
    const before = process.env.PHONE_STREAM_SECRET;
    process.env.PHONE_STREAM_SECRET = 'secret';
    try {
      expect(storeFor({ get: () => 'a'.repeat(32) })).toBe(store);
    } finally {
      if (before === undefined) delete process.env.PHONE_STREAM_SECRET;
      else process.env.PHONE_STREAM_SECRET = before;
    }
  });
});
