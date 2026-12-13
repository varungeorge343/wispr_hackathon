// Optional language-model helper. With no key the app runs on its rules and this answers "key not set".
// With a key, her words go to the model service for this one request: nothing is stored or logged here.
// The demo uses Sarvam's hosted API; production would point LLM_BASE_URL at a private deployment.
import { Router, raw } from 'express';
import { NOT_FOR_MODEL, cleanAiResult } from '../../engine/ai';
import { BANK } from '../../engine/extract';
import { type BulbulVoice, isCore, languageOf, rulesLang, shortCode } from '../../engine/languages';
import script from '../../engine/script.json';
import type { AiCapabilities } from '../../shared/types';
import { createIntent } from '../intent';
import { createTranslator, isFixedSpoken } from '../lines';
import { INDIRECT_WORDS, createUnderstand } from '../understand';
import { sessionOf } from '../store';

type Env = Record<string, string | undefined>;
type Send = (url: string, init: RequestInit) => Promise<Response>;

const MAX_UTTERANCES = 40;
const MAX_CHARS = 2000;
const PER_MINUTE = 30;
/** Per browser, so one tester cannot use up everyone's allowance. */
const PER_SESSION_MINUTE = 10;
/** Both tries together: she waits for this in silence, so it is kept short. The rules answer after it. */
const BUDGET_MS = 10_000;
/** A second try with less time than this left would only be cut off. */
const MIN_TRY_MS = 3000;

function key(env: Env): string | undefined {
  const k = env.SARVAM_API_KEY?.trim();
  return k && !k.startsWith('your_') ? k : undefined;
}
const model = (env: Env) => env.LLM_MODEL?.trim() || 'sarvam-105b-conversations';

export function aiCapabilities(env: Env = process.env): AiCapabilities {
  return key(env) ? { mode: 'ai', model: model(env) } : { mode: 'zero-key' };
}

const ASKABLE = BANK.filter((i) => !NOT_FOR_MODEL.includes(i.id) && i.privacy !== 'B');

/**
 * `lang` is any language Sarvam can detect. For the four with hand-written summary sentences the model also
 * writes the everyday words that go into them. For every other language it only reads: the summary she hears
 * is the English one, translated, so the model leaves those fields empty.
 */
function prompt(known: string[], lang: string): string {
  const ids = ASKABLE.map((i) => `${i.id} = ${i.label_en}`);
  const name = languageOf(lang)?.name ?? 'Hindi';
  const core = isCore(lang);
  // The sentence her read-back is built from, so the model's names fit into it.
  const sentence = core ? script.summary[lang].lead.replace('{duration}', '').replace('{symptoms}', '___') : '';
  const sayComplaint = core
    ? `the everyday ${name} words a patient would use for this complaint, in ${name} script, 1 to 5 words, with no time and not how bad, reading correctly in the blank of "${sentence}": give only the words for the blank, never the sentence around them${lang === 'hi' ? ' (for example "सिर दर्द" or "नींद न आने")' : ''}. If she spoke English, translate it into ${name}. Keep the meaning: what she cannot do stays "cannot".`
    : 'always "" (empty). Do not fill this in.';
  const saySlot = core
    ? `one short sentence in ${name}, in ${name} script, telling her back what she said about this topic, spoken to her${lang === 'hi' ? ' (starting "आपने" or "आप")' : ''}. Translate any English. Add nothing she did not say.`
    : 'always "" (empty). Do not fill this in.';
  const who = core ? 'She speaks Hindi, Tamil, Bengali or Marathi, often mixed with English.' : `She speaks ${name}, often mixed with English.`;
  return `You turn what a patient in an Indian women's health clinic said before her appointment into one record. ${who} Never diagnose, never add facts.
Her utterances are in order, separated by " | ". A later utterance corrects an earlier one.
${INDIRECT_WORDS}
First read the whole conversation, sentence by sentence and in both languages. Every complaint and every answer to a topic below that she states must be in the record; anything she did not say is left out.
- symptoms: every complaint she says she HAS, each exactly once, even if she mentions it several times. Look for all of them, including ones worded with "not", such as not being able to sleep or eat. Not treatments, not symptoms she says she does not have, not whether it is getting worse. For each:
  clinical_term: English medical wording, never empty. If she says where it hurts, name it ("abdominal pain", not "pain").
  quote: her shortest words that name this complaint, including any "not" or "cannot" that belongs to it. her_phrase: those words in Latin letters.
  say: ${sayComplaint}
  location: where THIS complaint is, in English, and location_quote: her words saying so.
  since_quote: her words for how long THIS complaint has lasted. since_n and since_unit: that length as digits ("3") and one of day, week, month, year; "" for both if she gave no length or it is unclear. severity_quote: her words for how bad THIS complaint is.
  Use "" for anything she did not say about it. Never give one complaint another's place, time or severity.
- slots: one entry for each topic below that she actually spoke about, and no others: never an entry with an empty answer. answer is short English saying what she said (for treatment, name the treatment), never the topic's name. "C5" answers only Getting worse, Getting better or About the same. Never answer "No" unless she said no.
  say: ${saySlot}
State only what she says directly: do not work out how severe it is, whether periods are regular, or any diagnosis.
Every quote is copied exactly from her utterances: the same words, in the same order and script, with nothing left out.
Topics: ${ids.join('; ')}.
Names already used for complaints she mentioned: ${JSON.stringify(known)}. When a complaint is one of these, use exactly that name.
Reply with only this JSON: {"symptoms": [{"clinical_term": "", "quote": "", "her_phrase": "", "say": "", "location": "", "location_quote": "", "since_quote": "", "since_n": "", "since_unit": "", "severity_quote": ""}], "slots": [{"id": "", "quote": "", "answer": "", "say": ""}]}`;
}

const str = { type: 'string' } as const;
const object = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
/** The service is made to reply in exactly this shape. */
const SCHEMA = object({
  symptoms: {
    type: 'array',
    items: object({ clinical_term: { type: 'string', minLength: 1 }, quote: str, her_phrase: str, say: str, location: str, location_quote: str, since_quote: str, since_n: str, since_unit: { type: 'string', enum: ['', 'day', 'week', 'month', 'year'] }, severity_quote: str }),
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

/** The English of her utterances, by index, if it came in the same shape: text or null for each. Anything else is ignored. */
function englishOf(v: unknown, length: number): (string | null)[] {
  if (!Array.isArray(v) || v.length !== length) return [];
  return v.map((x) => (typeof x === 'string' && x.length <= MAX_CHARS ? x : null));
}

export function createExtractor(send: Send = fetch) {
  let recent: number[] = [];
  const bySession = new Map<string, number[]>();

  /** `session` is the browser's demo id, when it sent one. */
  return async function extract(body: unknown, env: Env = process.env, session?: string): Promise<{ code: number; body: object }> {
    const apiKey = key(env);
    if (!apiKey) return { code: 503, body: { error: 'key not set', fallback: true } };

    const { utterances, lang, known, english } = (body ?? {}) as { utterances?: unknown; lang?: unknown; known?: unknown; english?: unknown };
    const valid =
      Array.isArray(utterances) &&
      utterances.length > 0 &&
      utterances.length <= MAX_UTTERANCES &&
      utterances.every((u) => typeof u === 'string' && u.length <= MAX_CHARS) &&
      typeof lang === 'string' &&
      Boolean(languageOf(lang));
    if (!valid) return { code: 400, body: { error: 'bad request' } };

    const now = Date.now();
    recent = recent.filter((t) => now - t < 60_000);
    const mine = session ? (bySession.get(session) ?? []).filter((t) => now - t < 60_000) : [];
    if (recent.length >= PER_MINUTE || mine.length >= PER_SESSION_MINUTE) return { code: 429, body: { error: 'too many requests', fallback: true } };
    recent.push(now);
    if (session) {
      if (bySession.size > 1000) bySession.clear();
      bySession.set(session, [...mine, now]);
    }

    const knownPhrases = Array.isArray(known) ? known.filter((k): k is string => typeof k === 'string').slice(0, 30) : [];
    const base = (env.LLM_BASE_URL?.trim() || 'https://api.sarvam.ai/v1').replace(/\/$/, '');
    const ask = async (format: object, ms: number): Promise<Record<string, unknown>> => {
      const res = await send(`${base}/chat/completions`, {
        method: 'POST',
        signal: AbortSignal.timeout(ms),
        headers: { 'Content-Type': 'application/json', 'api-subscription-key': apiKey, Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: model(env),
          temperature: 0.1,
          reasoning_effort: null, // reasoning is on by default and too slow for a spoken conversation
          max_tokens: 2000,
          stop: ['\t\t\t\t', '\n\n\n\n'], // the enforced shape can get stuck writing blank space
          response_format: format,
          messages: [
            { role: 'system', content: prompt(knownPhrases, lang as string) },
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
    const deadline = Date.now() + BUDGET_MS;
    for (const format of formats) {
      const left = deadline - Date.now();
      if (left < MIN_TRY_MS) break;
      try {
        const result = cleanAiResult(await ask(format, left), utterances as string[], rulesLang(lang as string), englishOf(english, (utterances as string[]).length));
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
/**
 * The Bulbul voice and language code for a language: its own female voice, or (for a language Bulbul cannot
 * speak) the voice of a language written in the same script. Undefined when nothing can read it. See
 * engine/languages.ts. v4-flash at the lowest temperature keeps the voice and its speed steady from line to
 * line; with v3 the same sentence varied by more than half in length, so v3 is used only where v4 has no voice.
 */
function voiceFor(code: string): { voice: BulbulVoice; language_code: string } | undefined {
  const info = languageOf(code);
  if (!info) return undefined;
  if (info.voice) return { voice: info.voice, language_code: info.sarvam };
  const lender = languageOf(info.voiceLike);
  return lender?.voice ? { voice: lender.voice, language_code: lender.sarvam } : undefined;
}
const MAX_AUDIO_BYTES = 2_000_000;
const MAX_SPOKEN_CHARS = 2000;
const SPEECH_TIMEOUT_MS = 8000;
/** Speech costs far more than understanding, so a public link is capped per minute and per day. */
const SPEECH_PER_MINUTE = 60;
const SPEECH_PER_DAY = 600;
/** One browser's share: a full intake uses about 25 calls, so this is several intakes a day each. */
const SESSION_SPEECH_PER_MINUTE = 30;
const SESSION_SPEECH_PER_DAY = 150;

/** `peek` says whether a call is allowed without counting it; `take` counts it. */
function limiter(now: () => number, perMinute = SPEECH_PER_MINUTE, perDay = SPEECH_PER_DAY) {
  let recent: number[] = [];
  let day = '';
  let today = 0;
  const peek = () => {
    const t = now();
    const date = new Date(t).toISOString().slice(0, 10);
    if (date !== day) [day, today] = [date, 0];
    recent = recent.filter((x) => t - x < 60_000);
    return recent.length < perMinute && today < perDay;
  };
  const take = () => {
    recent.push(now());
    today++;
  };
  return { peek, take };
}

type Limiter = ReturnType<typeof limiter>;

/** Allowed only when both the whole link and this browser are under their caps. Counts against both. */
function allowed(global: Limiter, mine: Limiter | undefined): boolean {
  if (!global.peek() || (mine && !mine.peek())) return false;
  global.take();
  mine?.take();
  return true;
}

/** How a spoken line comes back. A phone call needs raw 8 kHz samples; the browser takes MP3. */
export interface SpeechFormat {
  codec: 'mp3' | 'linear16';
  rate?: number;
}

/**
 * The app's own fixed lines (greeting, questions, closings), as the engine speaks them: hand-written, or
 * translated once by lines.ts. Only these are kept as audio, so a line is synthesised once and then plays at
 * once, without using the allowance. Anything built from her words (her summary, follow-ups that quote her)
 * is never kept.
 */
const MAX_KEPT_LINES = 800;

export function createSpeech(send: Send = fetch, now: () => number = Date.now) {
  const allow = { listen: limiter(now), speak: limiter(now) };
  const kept = new Map<string, Buffer>();
  const bySession = new Map<string, { listen: Limiter; speak: Limiter }>();
  const mine = (session: string | undefined) => {
    if (!session) return undefined;
    let s = bySession.get(session);
    if (!s) {
      if (bySession.size > 1000) bySession.clear();
      s = {
        listen: limiter(now, SESSION_SPEECH_PER_MINUTE, SESSION_SPEECH_PER_DAY),
        speak: limiter(now, SESSION_SPEECH_PER_MINUTE, SESSION_SPEECH_PER_DAY),
      };
      bySession.set(session, s);
    }
    return s;
  };
  const NO_KEY = { code: 503, body: { error: 'key not set', fallback: true } };
  const BAD = { code: 400, body: { error: 'bad request' } };
  const BUSY = { code: 429, body: { error: 'too many requests', fallback: true } };
  const DOWN = { code: 502, body: { error: 'speech unavailable', fallback: true } };

  /** The reason only, never what was said. */
  const failed = (what: string, e: unknown) => console.error(`${what} failed: ${e instanceof Error && /^\d+$/.test(e.message) ? e.message : 'no usable reply'}`);

  return {
    /** One short clip of her speech to text. `lang` is 'auto' while the language is still open. */
    async transcribe(audio: unknown, contentType: string, lang: unknown, env: Env = process.env, session?: string): Promise<{ code: number; body: object }> {
      const apiKey = key(env);
      if (!apiKey) return NO_KEY;
      const spoken = typeof lang === 'string' ? languageOf(lang) : undefined;
      if (!Buffer.isBuffer(audio) || !audio.length || audio.length > MAX_AUDIO_BYTES || (lang !== 'auto' && !spoken)) return BAD;
      if (!allowed(allow.listen, mine(session)?.listen)) return BUSY;
      const type = contentType.split(';')[0].trim() || 'audio/webm';
      const form = new FormData();
      form.set('file', new File([new Uint8Array(audio)], `speech.${type.split('/')[1] ?? 'webm'}`, { type }));
      form.set('model', 'saaras:v4');
      form.set('mode', 'codemix'); // English words stay in English letters, the rest in her script
      form.set('language_code', spoken ? spoken.sarvam : 'unknown');
      try {
        const res = await send(`${SPEECH_URL}/speech-to-text`, { method: 'POST', signal: AbortSignal.timeout(SPEECH_TIMEOUT_MS), headers: { 'api-subscription-key': apiKey }, body: form });
        if (!res.ok) throw new Error(String(res.status));
        const reply = (await res.json()) as { transcript?: unknown; language_code?: unknown };
        if (typeof reply.transcript !== 'string') throw new Error('no transcript');
        // "te-IN" → "te", "kok-IN" → "kok": Saaras names every one of the 22 languages it can hear.
        const heardCode = typeof reply.language_code === 'string' ? shortCode(reply.language_code) : undefined;
        const heard = languageOf(heardCode);
        // Something that is not one of its 22 languages: the browser's text is used instead.
        if (heardCode && !heard) return { code: 422, body: { error: 'other language', fallback: true } };
        // An English reply is kept as English, and the conversation stays in the language it is in.
        return { code: 200, body: { text: reply.transcript.trim(), lang: heard && heard.code !== 'en' ? heard.code : null } };
      } catch (e) {
        failed('Listening', e);
        return DOWN;
      }
    },

    /** One line of the app to audio. */
    async speak(body: unknown, env: Env = process.env, session?: string, format: SpeechFormat = { codec: 'mp3' }): Promise<{ code: number; body: object; audio?: Buffer }> {
      const apiKey = key(env);
      if (!apiKey) return NO_KEY;
      const { text, lang } = (body ?? {}) as { text?: unknown; lang?: unknown };
      if (typeof text !== 'string' || !text.trim() || text.length > MAX_SPOKEN_CHARS || typeof lang !== 'string' || !languageOf(lang)) return BAD;
      const code = languageOf(lang)!.code;
      const voice = voiceFor(code);
      // No Bulbul voice can read this language: the page uses the browser's voice, or shows the text only.
      if (!voice) return { code: 422, body: { error: 'no voice for this language', fallback: true } };
      const fixed = isFixedSpoken(code, text) ? `${format.codec}|${format.rate ?? ''}|${code}|${text}` : undefined;
      const hit = fixed && kept.get(fixed);
      if (hit) return { code: 200, body: {}, audio: hit };
      if (!allowed(allow.speak, mine(session)?.speak)) return BUSY;
      try {
        const res = await send(`${SPEECH_URL}/text-to-speech`, {
          method: 'POST',
          signal: AbortSignal.timeout(SPEECH_TIMEOUT_MS),
          headers: { 'Content-Type': 'application/json', 'api-subscription-key': apiKey },
          body: JSON.stringify({ text, language_code: voice.language_code, model: voice.voice.model, speaker: voice.voice.speaker, pace: 1, temperature: 0.01, output_audio_codec: format.codec, ...(format.rate ? { speech_sample_rate: format.rate } : {}) }),
        });
        if (!res.ok) throw new Error(String(res.status));
        const { audios } = (await res.json()) as { audios?: string[] };
        if (!audios?.length) throw new Error('no audio');
        const audio = Buffer.from(audios.join(''), 'base64');
        if (fixed) {
          if (kept.size >= MAX_KEPT_LINES) kept.delete(kept.keys().next().value as string);
          kept.set(fixed, audio);
        }
        return { code: 200, body: {}, audio };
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
  const r = await extractor(req.body, process.env, sessionOf(req));
  res.set('Cache-Control', 'no-store').status(r.code).json(r.body);
});

const speech = createSpeech();

router.post('/stt', raw({ type: 'audio/*', limit: MAX_AUDIO_BYTES }), async (req, res) => {
  const r = await speech.transcribe(req.body, req.get('content-type') ?? '', req.query.lang, process.env, sessionOf(req));
  res.set('Cache-Control', 'no-store').status(r.code).json(r.body);
});

router.post('/tts', async (req, res) => {
  const r = await speech.speak(req.body, process.env, sessionOf(req));
  res.set('Cache-Control', 'no-store').status(r.code);
  if (r.audio) res.type('audio/mpeg').send(r.audio);
  else res.json(r.body);
});

// The app's lines in the language she speaks, and her summary in it: translated by Sarvam-Translate.
const translator = createTranslator();
router.post('/translate', async (req, res) => {
  const r = await translator(req.body, process.env, sessionOf(req));
  res.set('Cache-Control', 'no-store').status(r.code).json(r.body);
});

// What a short reply meant (yes, done, a correction ...), asked of the model when the rules cannot tell.
const intent = createIntent();
router.post('/intent', async (req, res) => {
  const r = await intent(req.body, process.env, sessionOf(req));
  res.set('Cache-Control', 'no-store').status(r.code).json(r.body);
});

// What she has already told, as ids from fixed lists: which complaints, which topics answered, which red flags.
const understander = createUnderstand();
router.post('/understand', async (req, res) => {
  const r = await understander(req.body, process.env, sessionOf(req));
  res.set('Cache-Control', 'no-store').status(r.code).json(r.body);
});

export default router;
