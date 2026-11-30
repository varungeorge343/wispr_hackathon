import { describe, expect, it, vi } from 'vitest';
import { aiCapabilities, createExtractor } from './routes/ai';

const KEY = { SARVAM_API_KEY: 'test-key' };
const BODY = { utterances: ['teen din se khujli hai'], lang: 'hi', known: ['khujli'] };
const reply = (content: string, status = 200) => vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status }));

describe('AI helper', () => {
  it('reports zero-key mode without a key, including the placeholder from .env.example', () => {
    expect(aiCapabilities({})).toEqual({ mode: 'zero-key' });
    expect(aiCapabilities({ SARVAM_API_KEY: '' })).toEqual({ mode: 'zero-key' });
    expect(aiCapabilities({ SARVAM_API_KEY: 'your_sarvam_api_key_here' })).toEqual({ mode: 'zero-key' });
    expect(aiCapabilities(KEY)).toEqual({ mode: 'ai', model: 'sarvam-105b-conversations' });
  });

  it('answers "key not set" and calls nothing without a key', async () => {
    const send = reply('{}');
    const r = await createExtractor(send)(BODY, {});
    expect(r).toEqual({ code: 503, body: { error: 'key not set', fallback: true } });
    expect(send).not.toHaveBeenCalled();
  });

  it('sends the key in a header and returns only checked fields', async () => {
    const send = reply('```json\n{"summary_en":"Itching for three days.","symptoms":[{"clinical_term":"itching","quote":"khujli","confidence":"High"}],"secret":"x"}\n```');
    const r = await createExtractor(send)(BODY, KEY);
    expect(r.code).toBe(200);
    expect(r.body).toEqual({ result: { symptoms: [{ clinical_term: 'itching', her_phrase: 'itching', quote: 'khujli' }], slots: {} } });
    const [url, init] = send.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.sarvam.ai/v1/chat/completions');
    expect((init.headers as Record<string, string>)['api-subscription-key']).toBe('test-key');
    expect(JSON.parse(init.body as string).model).toBe('sarvam-105b-conversations');
  });

  it('asks for the exact reply shape and reads the record', async () => {
    const send = reply('{"symptoms":[{"clinical_term":"itching","quote":"khujli","since_quote":"teen din se"}],"slots":[{"id":"C7","answer":"Applied oil","quote":"khujli hai"}]}');
    const r = await createExtractor(send)(BODY, KEY);
    expect(r.body).toMatchObject({ result: { symptoms: [{ since: { n: '3', unit: 'day' } }], slots: { C7: { answer: 'Applied oil' } } } });
    const [, init] = send.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string).response_format.type).toBe('json_schema');
  });

  it('refuses malformed or oversized requests', async () => {
    const extract = createExtractor(reply('{}'));
    for (const body of [null, {}, { utterances: [], lang: 'hi' }, { utterances: ['x'], lang: 'fr' }, { utterances: ['x'.repeat(3000)], lang: 'hi' }]) {
      expect((await extract(body, KEY)).code).toBe(400);
    }
  });

  it('falls back when the service fails or answers with junk', async () => {
    expect((await createExtractor(reply('{}', 500))(BODY, KEY)).code).toBe(502);
    expect((await createExtractor(reply('not json'))(BODY, KEY)).code).toBe(502);
    expect((await createExtractor(vi.fn(async () => { throw new Error('offline'); }))(BODY, KEY)).code).toBe(502);
  });

  it('tries once more as plain JSON when a reply cannot be read', async () => {
    const replies = ['{"symptoms": [{"clinical_term": "cut off', '{"symptoms":[],"slots":[]}'];
    const send = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: replies.shift() } }] })));
    const r = await createExtractor(send)(BODY, KEY);
    expect(r.code).toBe(200);
    expect(send).toHaveBeenCalledTimes(2);
    const [, init] = send.mock.calls[1] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string).response_format.type).toBe('json_object');
  });

  it('limits how often a public link can use the key', async () => {
    const extract = createExtractor(reply('{}'));
    let last = 200;
    for (let i = 0; i < 31; i++) last = (await extract(BODY, KEY)).code;
    expect(last).toBe(429);
  });
});
