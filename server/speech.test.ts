import { describe, expect, it, vi } from 'vitest';
import { initialState, step } from '../engine/machine';
import { createSpeech } from './routes/ai';

const KEY = { SARVAM_API_KEY: 'test-key' };
const AUDIO = Buffer.from('not really audio');
const json = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }));
const call = (send: ReturnType<typeof json>) => send.mock.calls[0] as unknown as [string, RequestInit];

describe('listening through Sarvam', () => {
  it('does nothing without a key', async () => {
    const send = json({});
    expect((await createSpeech(send).transcribe(AUDIO, 'audio/webm', 'auto', {})).code).toBe(503);
    expect(send).not.toHaveBeenCalled();
  });

  it('sends the clip to Saaras, asking it to detect the language', async () => {
    const send = json({ transcript: 'எனக்கு வலி', language_code: 'ta-IN' });
    const r = await createSpeech(send).transcribe(AUDIO, 'audio/webm;codecs=opus', 'auto', KEY);
    expect(r).toEqual({ code: 200, body: { text: 'எனக்கு வலி', lang: 'ta' } });
    const [url, init] = call(send);
    expect(url).toBe('https://api.sarvam.ai/speech-to-text');
    const form = init.body as FormData;
    expect([form.get('model'), form.get('mode'), form.get('language_code')]).toEqual(['saaras:v4', 'codemix', 'unknown']);
    expect((form.get('file') as File).type).toBe('audio/webm');
    expect((init.headers as Record<string, string>)['api-subscription-key']).toBe('test-key');
  });

  it('names the language once the conversation has settled on one', async () => {
    const send = json({ transcript: 'हाँ', language_code: 'hi-IN' });
    await createSpeech(send).transcribe(AUDIO, 'audio/webm', 'mr', KEY);
    expect((call(send)[1].body as FormData).get('language_code')).toBe('mr-IN');
  });

  it('falls back for another language, bad input and service errors', async () => {
    const english = createSpeech(json({ transcript: "That's all.", language_code: 'en-IN' }));
    expect(await english.transcribe(AUDIO, 'audio/webm', 'auto', KEY)).toEqual({ code: 200, body: { text: "That's all.", lang: null } });
    const other = createSpeech(json({ transcript: 'bonjour', language_code: 'fr-FR' }));
    expect((await other.transcribe(AUDIO, 'audio/webm', 'auto', KEY)).code).toBe(422);
    const speech = createSpeech(json({}, 500));
    expect((await speech.transcribe(Buffer.alloc(0), 'audio/webm', 'auto', KEY)).code).toBe(400);
    expect((await speech.transcribe({}, 'audio/webm', 'auto', KEY)).code).toBe(400);
    expect((await speech.transcribe(AUDIO, 'audio/webm', 'fr', KEY)).code).toBe(400);
    expect((await speech.transcribe(AUDIO, 'audio/webm', 'auto', KEY)).code).toBe(502);
  });
});

describe('speaking through Sarvam', () => {
  it('asks Bulbul for a female voice at normal speed and returns the audio', async () => {
    const send = json({ audios: [Buffer.from('sound').toString('base64')] });
    const r = await createSpeech(send).speak({ text: 'नमस्ते', lang: 'hi' }, KEY);
    expect(r.code).toBe(200);
    expect(r.audio?.toString()).toBe('sound');
    const [url, init] = call(send);
    expect(url).toBe('https://api.sarvam.ai/text-to-speech');
    expect(JSON.parse(init.body as string)).toEqual({ text: 'नमस्ते', language_code: 'hi-IN', model: 'bulbul:v4-flash', speaker: 'ritu_hi_medical', pace: 1, temperature: 0.01, output_audio_codec: 'mp3' });
  });

  it('refuses long or malformed requests, and says when the service fails', async () => {
    const speech = createSpeech(json({}));
    expect((await speech.speak({ text: 'x'.repeat(2500), lang: 'hi' }, KEY)).code).toBe(400);
    expect((await speech.speak({ text: 'x', lang: 'fr' }, KEY)).code).toBe(400);
    expect((await speech.speak({ text: 'x', lang: 'hi' }, KEY)).code).toBe(502); // no audio in the reply
    expect((await speech.speak({ text: 'x', lang: 'hi' }, {})).code).toBe(503);
  });

  it('caps what a public link can spend in a minute and in a day', async () => {
    let now = Date.UTC(2026, 10, 30);
    const speech = createSpeech(json({ audios: ['eA=='] }), () => now);
    const ask = async () => (await speech.speak({ text: 'x', lang: 'hi' }, KEY)).code;
    for (let i = 0; i < 60; i++) expect(await ask()).toBe(200);
    expect(await ask()).toBe(429);
    let allowed = 60;
    for (let minute = 1; minute < 20; minute++) {
      now += 61_000;
      for (let i = 0; i < 60; i++) if ((await ask()) === 200) allowed++;
    }
    expect(allowed).toBe(600);
    now += 24 * 3600_000;
    expect(await ask()).toBe(200);
  });
});

describe('the language Sarvam heard', () => {
  const greeted = () => step(step(initialState('hi', 'a'), { type: 'tap' }).state, { type: 'status', status: { status: 'none' } }).state;

  it('switches the conversation on a reply long enough to judge, only at the start', () => {
    const long = step(greeted(), { type: 'utterance', text: 'तब्येत फारच खराब वाटते', lang: 'mr' }).state; // no marker words of its own
    expect(long.lang).toBe('mr');
    expect(step(greeted(), { type: 'utterance', text: 'हो', lang: 'ta' }).state.lang).toBe('hi');
    const later = { ...greeted(), phase: 'invite' as const };
    expect(step(later, { type: 'utterance', text: 'one two three four', lang: 'ta' }).state.lang).toBe('hi');
  });
});
