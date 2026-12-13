// Optional language-model helper. With no key the app runs on its rules and this answers "key not set".
// With a key, her words go to the model service for this one request: nothing is stored or logged here.
// The demo uses Sarvam's hosted API; production would point LLM_BASE_URL at a private deployment.
import { Router, raw } from 'express';
import { NOT_FOR_MODEL, cleanAiResult } from '../../engine/ai';
import { BANK, type Lang } from '../../engine/extract';
import script from '../../engine/script.json';
import type { AiCapabilities } from '../../shared/types';

type Env = Record<string, string | undefined>;
type Send = (url: string, init: RequestInit) => Promise<Response>;

const LANGUAGES: Record<Lang, true> = { hi: true, mr: true, ta: true, bn: true };
const MAX_UTTERANCES = 40;
const MAX_CHARS = 2000;
const PER_MINUTE = 30;
const TIMEOUT_MS = 12_000;

function key(env: Env): string | undefined {
  const k = env.SARVAM_API_KEY?.trim();
  return k && !k.startsWith('your_') ? k : undefined;
}
const model = (env: Env) => env.LLM_MODEL?.trim() || 'sarvam-105b-conversations';

export function aiCapabilities(env: Env = process.env): AiCapabilities {
  return key(env) ? { mode: 'ai', model: model(env) } : { mode: 'zero-key' };
}

const ASKABLE = BANK.filter((i) => !NOT_FOR_MODEL.includes(i.id) && i.privacy !== 'B');

const NAMES: Record<Lang, string> = { hi: 'Hindi', mr: 'Marathi', ta: 'Tamil', bn: 'Bengali' };

function prompt(known: string[], lang: Lang): string {
  const ids = ASKABLE.map((i) => `${i.id} = ${i.label_en}`);
  const name = NAMES[lang];
  // The sentence her read-back is built from, so the model's names fit into it.
  const sentence = script.summary[lang].lead.replace('{duration}', '').replace('{symptoms}', '___');
  return `You turn what a patient in an Indian women's health clinic said before her appointment into one record. She speaks Hindi, Tamil, Bengali or Marathi, often mixed with English. Never diagnose, never add facts.
Her utterances are in order, separated by " | ". A later utterance corrects an earlier one.
First read the whole conversation, sentence by sentence and in both languages. Every complaint and every answer to a topic below that she states must be in the record; anything she did not say is left out.
- symptoms: every complaint she says she HAS, each exactly once, even if she mentions it several times. Look for all of them, including ones worded with "not", such as not being able to sleep or eat. Not treatments, not symptoms she says she does not have, not whether it is getting worse. For each:
  clinical_term: English medical wording, never empty. If she says where it hurts, name it ("abdominal pain", not "pain").
  quote: her shortest words that name this complaint, including any "not" or "cannot" that belongs to it. her_phrase: those words in Latin letters.
  say: the everyday ${name} words a patient would use for this complaint, in ${name} script, 1 to 5 words, with no time and not how bad, reading correctly in the blank of "${sentence}": give only the words for the blank, never the sentence around them${lang === 'hi' ? ' (for example "सिर दर्द" or "नींद न आने")' : ''}. If she spoke English, translate it into ${name}. Keep the meaning: what she cannot do stays "cannot".
  location: where THIS complaint is, in English, and location_quote: her words saying so.
  since_quote: her words for how long THIS complaint has lasted. severity_quote: her words for how bad THIS complaint is.
  Use "" for anything she did not say about it. Never give one complaint another's place, time or severity.
- slots: one entry for each topic below that she actually spoke about, and no others: never an entry with an empty answer. answer is short English saying what she said (for treatment, name the treatment), never the topic's name. "C5" answers only Getting worse, Getting better or About the same. Never answer "No" unless she said no.
  say: one short sentence in ${name}, in ${name} script, telling her back what she said about this topic, spoken to her${lang === 'hi' ? ' (starting "आपने" or "आप")' : ''}. Translate any English. Add nothing she did not say.
State only what she says directly: do not work out how severe it is, whether periods are regular, or any diagnosis.
Every quote is copied exactly from her utterances: the same words, in the same order and script, with nothing left out.
Topics: ${ids.join('; ')}.
Names already used for complaints she mentioned: ${JSON.stringify(known)}. When a complaint is one of these, use exactly that name.
Reply with only this JSON: {"symptoms": [{"clinical_term": "", "quote": "", "her_phrase": "", "say": "", "location": "", "location_quote": "", "since_quote": "", "severity_quote": ""}], "slots": [{"id": "", "quote": "", "answer": "", "say": ""}]}`;
}

const str = { type: 'string' } as const;
const object = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
/** The service is made to reply in exactly this shape. */
const SCHEMA = object({
  symptoms: {
    type: 'array',
    items: object({ clinical_term: { type: 'string', minLength: 1 }, quote: str, her_phrase: str, say: str, location: str, location_quote: str, since_quote: str, severity_quote: str }),
  },
  slots: { type: 'array', items: object({ id: { type: 'string', enum: ASKABLE.map((i) => i.id) }, quote: str, answer: str, say: str }) },
});

function parse(content: string): Record<string, unknown> {
  const start = content.indexOf('{');
  const end = content.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('no json');
  const reply = JSON.parse(content.slice(start, end + 1)) as Record<string, unknown>;
  // The slot list becomes a map by topic id.
  if (Array.isArray(reply.slots)) reply.slots = Object.fromEntries(reply.slots.map((x: { id?: unknown }) => [String(x?.id), x]));
  return reply;
}

export function createExtractor(send: Send = fetch) {
  let recent: number[] = [];

  return async function extract(body: unknown, env: Env = process.env): Promise<{ code: number; body: object }> {
    const apiKey = key(env);
    if (!apiKey) return { code: 503, body: { error: 'key not set', fallback: true } };

    const { utterances, lang, known } = (body ?? {}) as { utterances?: unknown; lang?: unknown; known?: unknown };
    const valid =
      Array.isArray(utterances) &&
      utterances.length > 0 &&
      utterances.length <= MAX_UTTERANCES &&
      utterances.every((u) => typeof u === 'string' && u.length <= MAX_CHARS) &&
      typeof lang === 'string' &&
      Object.hasOwn(LANGUAGES, lang);
    if (!valid) return { code: 400, body: { error: 'bad request' } };

    const now = Date.now();
    recent = recent.filter((t) => now - t < 60_000);
    if (recent.length >= PER_MINUTE) return { code: 429, body: { error: 'too many requests', fallback: true } };
    recent.push(now);

    const knownPhrases = Array.isArray(known) ? known.filter((k): k is string => typeof k === 'string').slice(0, 30) : [];
    const base = (env.LLM_BASE_URL?.trim() || 'https://api.sarvam.ai/v1').replace(/\/$/, '');
    const ask = async (format: object): Promise<Record<string, unknown>> => {
      const res = await send(`${base}/chat/completions`, {
        method: 'POST',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { 'Content-Type': 'application/json', 'api-subscription-key': apiKey, Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: model(env),
          temperature: 0.1,
          reasoning_effort: null, // reasoning is on by default and too slow for a spoken conversation
          max_tokens: 2000,
          stop: ['\t\t\t\t', '\n\n\n\n'], // the enforced shape can get stuck writing blank space
          response_format: format,
          messages: [
            { role: 'system', content: prompt(knownPhrases, lang as Lang) },
            { role: 'user', content: (utterances as string[]).join(' | ') },
          ],
        }),
      });
      if (!res.ok) throw new Error(`AI service answered ${res.status}`);
      const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
      return parse(data.choices?.[0]?.message?.content ?? '');
    };

    // The enforced shape is the most reliable; if a reply comes back unreadable, try once as plain JSON.
    const formats = [
      { type: 'json_schema', json_schema: { name: 'intake', strict: true, schema: SCHEMA } },
      { type: 'json_object' },
    ];
    for (const format of formats) {
      try {
        const result = cleanAiResult(await ask(format), utterances as string[], lang as Lang);
        return { code: 200, body: { result } };
      } catch (e) {
        // The reason only, never bodies.
        console.error(e instanceof Error && e.message.startsWith('AI service') ? e.message : 'AI reply could not be read');
      }
    }
    return { code: 502, body: { error: 'ai unavailable', fallback: true } };
  };
}

// ---------- speech: Sarvam's listening (Saaras) and voice (Bulbul), only with a key ----------

const SPEECH_URL = 'https://api.sarvam.ai';
const CODES: Record<Lang, string> = { hi: 'hi-IN', mr: 'mr-IN', ta: 'ta-IN', bn: 'bn-IN' };
/**
 * A female Bulbul voice for each language. v4-flash at the lowest temperature keeps the voice and its
 * speed steady from line to line; with v3 the same sentence varied by more than half in length.
 * There is no female Tamil voice in v4, so the Hindi one reads Tamil.
 */
const VOICES: Record<Lang, string> = { hi: 'ritu_hi_medical', mr: 'ishita_mr_conversational', ta: 'ritu_hi_medical', bn: 'roopa_bn_conversational' };
const MAX_AUDIO_BYTES = 2_000_000;
const MAX_SPOKEN_CHARS = 2000;
const SPEECH_TIMEOUT_MS = 8000;
/** Speech costs far more than understanding, so a public link is capped per minute and per day. */
const SPEECH_PER_MINUTE = 60;
const SPEECH_PER_DAY = 600;

function limiter(now: () => number) {
  let recent: number[] = [];
  let day = '';
  let today = 0;
  return () => {
    const t = now();
    const date = new Date(t).toISOString().slice(0, 10);
    if (date !== day) [day, today] = [date, 0];
    recent = recent.filter((x) => t - x < 60_000);
    if (recent.length >= SPEECH_PER_MINUTE || today >= SPEECH_PER_DAY) return false;
    recent.push(t);
    today++;
    return true;
  };
}

/** How a spoken line comes back. A phone call needs raw 8 kHz samples; the browser takes MP3. */
export interface SpeechFormat {
  codec: 'mp3' | 'linear16';
  rate?: number;
}

const isLang = (v: unknown): v is Lang => typeof v === 'string' && Object.hasOwn(LANGUAGES, v);

export function createSpeech(send: Send = fetch, now: () => number = Date.now) {
  const allow = { listen: limiter(now), speak: limiter(now) };
  const NO_KEY = { code: 503, body: { error: 'key not set', fallback: true } };
  const BAD = { code: 400, body: { error: 'bad request' } };
  const BUSY = { code: 429, body: { error: 'too many requests', fallback: true } };
  const DOWN = { code: 502, body: { error: 'speech unavailable', fallback: true } };

  /** The reason only, never what was said. */
  const failed = (what: string, e: unknown) => console.error(`${what} failed: ${e instanceof Error && /^\d+$/.test(e.message) ? e.message : 'no usable reply'}`);

  return {
    /** One short clip of her speech to text. `lang` is 'auto' while the language is still open. */
    async transcribe(audio: unknown, contentType: string, lang: unknown, env: Env = process.env): Promise<{ code: number; body: object }> {
      const apiKey = key(env);
      if (!apiKey) return NO_KEY;
      if (!Buffer.isBuffer(audio) || !audio.length || audio.length > MAX_AUDIO_BYTES || (lang !== 'auto' && !isLang(lang))) return BAD;
      if (!allow.listen()) return BUSY;
      const type = contentType.split(';')[0].trim() || 'audio/webm';
      const form = new FormData();
      form.set('file', new File([new Uint8Array(audio)], `speech.${type.split('/')[1] ?? 'webm'}`, { type }));
      form.set('model', 'saaras:v4');
      form.set('mode', 'codemix'); // English words stay in English letters, the rest in her script
      form.set('language_code', lang === 'auto' ? 'unknown' : CODES[lang as Lang]);
      try {
        const res = await send(`${SPEECH_URL}/speech-to-text`, { method: 'POST', signal: AbortSignal.timeout(SPEECH_TIMEOUT_MS), headers: { 'api-subscription-key': apiKey }, body: form });
        if (!res.ok) throw new Error(String(res.status));
        const reply = (await res.json()) as { transcript?: unknown; language_code?: unknown };
        if (typeof reply.transcript !== 'string') throw new Error('no transcript');
        const heard = typeof reply.language_code === 'string' ? reply.language_code.slice(0, 2) : undefined;
        // A language the app cannot answer in: the browser's text is used instead. An English reply is
        // kept, and the conversation stays in the language it is in.
        if (heard && !isLang(heard) && heard !== 'en') return { code: 422, body: { error: 'other language', fallback: true } };
        return { code: 200, body: { text: reply.transcript.trim(), lang: isLang(heard) ? heard : null } };
      } catch (e) {
        failed('Listening', e);
        return DOWN;
      }
    },

    /** One line of the app to audio. */
    async speak(body: unknown, env: Env = process.env, format: SpeechFormat = { codec: 'mp3' }): Promise<{ code: number; body: object; audio?: Buffer }> {
      const apiKey = key(env);
      if (!apiKey) return NO_KEY;
      const { text, lang } = (body ?? {}) as { text?: unknown; lang?: unknown };
      if (typeof text !== 'string' || !text.trim() || text.length > MAX_SPOKEN_CHARS || !isLang(lang)) return BAD;
      if (!allow.speak()) return BUSY;
      try {
        const res = await send(`${SPEECH_URL}/text-to-speech`, {
          method: 'POST',
          signal: AbortSignal.timeout(SPEECH_TIMEOUT_MS),
          headers: { 'Content-Type': 'application/json', 'api-subscription-key': apiKey },
          body: JSON.stringify({ text, language_code: CODES[lang], model: 'bulbul:v4-flash', speaker: VOICES[lang], pace: 1, temperature: 0.01, output_audio_codec: format.codec, ...(format.rate ? { speech_sample_rate: format.rate } : {}) }),
        });
        if (!res.ok) throw new Error(String(res.status));
        const { audios } = (await res.json()) as { audios?: string[] };
        if (!audios?.length) throw new Error('no audio');
        return { code: 200, body: {}, audio: Buffer.from(audios.join(''), 'base64') };
      } catch (e) {
        failed('Speaking', e);
        return DOWN;
      }
    },
  };
}

const router = Router();
const extractor = createExtractor();

// Said once at start, so whoever runs the app sees what the optional key adds. Never the key itself.
// Deferred so that a local .env has been loaded.
if (!process.env.VITEST) {
  setImmediate(() => {
    const caps = aiCapabilities();
    console.log(
      caps.mode === 'ai'
        ? `AI mode: on (${caps.model}). Her words are sent to the model service to be understood.`
        : 'AI mode: off, built-in rules only. Add SARVAM_API_KEY to .env to understand free speech (see README).',
    );
  });
}

router.get('/capabilities', (_req, res) => {
  res.json(aiCapabilities());
});

router.post('/extract', async (req, res) => {
  const r = await extractor(req.body);
  res.set('Cache-Control', 'no-store').status(r.code).json(r.body);
});

const speech = createSpeech();

router.post('/stt', raw({ type: 'audio/*', limit: MAX_AUDIO_BYTES }), async (req, res) => {
  const r = await speech.transcribe(req.body, req.get('content-type') ?? '', req.query.lang);
  res.set('Cache-Control', 'no-store').status(r.code).json(r.body);
});

router.post('/tts', async (req, res) => {
  const r = await speech.speak(req.body);
  res.set('Cache-Control', 'no-store').status(r.code);
  if (r.audio) res.type('audio/mpeg').send(r.audio);
  else res.json(r.body);
});

export default router;
