// The app's own fixed lines in any language Sarvam can detect. Four languages have hand-written lines in
// engine/script.json; for every other one the English line is translated by Sarvam-Translate the first time
// she speaks that language, and kept for the next patient. Only these fixed lines are ever kept: a summary
// built from her words is translated for her, returned, and forgotten.
import { BANK } from '../engine/extract';
import { STORY_CHARS } from './story';
import script from '../engine/script.json';
import { LANGUAGES, isCore, languageOf } from '../engine/languages';

type Env = Record<string, string | undefined>;
type Send = (url: string, init: RequestInit) => Promise<Response>;

const TRANSLATE_URL = 'https://api.sarvam.ai/translate';
const MAX_ITEMS = 40;
const MAX_CHARS = 600;
/** Her own words can be long: up to what Sarvam-Translate takes in one request. */
const MAX_SAID_CHARS = 2000;
const TRY_MS = 6000;
const PARALLEL = 6;
const PER_MINUTE = 60;
const PER_SESSION_MINUTE = 20;

/**
 * Sarvam has two translators. Sarvam-Translate covers all 23 languages but speaks formally. Mayura covers 11 of
 * them (and English) and has a colloquial mode, which may suit speech better. Which one reads her words into
 * English is chosen here; a language Mayura does not cover always uses Sarvam-Translate.
 */
export type TranslateModel = 'sarvam-translate:v1' | 'mayura:v1';
const MAYURA_LANGUAGES = new Set(['hi', 'bn', 'gu', 'kn', 'ml', 'mr', 'od', 'pa', 'ta', 'te', 'en']);
/** Mayura takes less text in one request than Sarvam-Translate. */
const MAYURA_MAX_CHARS = 1000;
/**
 * Mayura, in colloquial mode, for the 11 languages it covers. Checked live on three Telugu, Tamil and Malayalam
 * sentences: Mayura kept fever, bleeding, dizziness and "very severe"; Sarvam-Translate turned fever into "flu",
 * bleeding into vomiting and dizzy into a headache. A small sample, not a measure.
 */
const DEFAULT_TO_ENGLISH: TranslateModel = 'mayura:v1';

function modelFor(code: string, requested: unknown, text: string): TranslateModel {
  const want: TranslateModel = requested === 'mayura:v1' || requested === 'sarvam-translate:v1' ? requested : DEFAULT_TO_ENGLISH;
  return want === 'mayura:v1' && MAYURA_LANGUAGES.has(code) && text.length <= MAYURA_MAX_CHARS ? 'mayura:v1' : 'sarvam-translate:v1';
}

function key(env: Env): string | undefined {
  const k = env.SARVAM_API_KEY?.trim();
  return k && !k.startsWith('your_') ? k : undefined;
}

const doctor = script.doctor as Record<string, string>;
const lines = script.lines as unknown as Record<string, Record<string, string>>;
const fill = (text: string, code: string) => text.replace('{doctor}', doctor[code] ?? doctor.en);

/** The English of every fixed line, with the doctor's name in. Only these may be translated and kept. */
export const FIXED_ENGLISH: ReadonlySet<string> = new Set([...Object.values(lines).map(l => fill(l.en, 'en')), ...BANK.map(item => item.ask.en).filter(Boolean)]);

/** `${code}|${text}`: the app's own lines as spoken, so their audio can be kept. Hand-written ones from the start. */
const fixedSpoken = new Set<string>();
for (const line of Object.values(lines)) {
  for (const l of LANGUAGES) if (isCore(l.code) && line[l.code]) fixedSpoken.add(`${l.code}|${fill(line[l.code], l.code)}`);
}
export const isFixedSpoken = (code: string, text: string): boolean => fixedSpoken.has(`${code}|${text}`);

export interface TranslateItem {
  key: string;
  text: string;
}

export function createTranslator(send: Send = fetch, now: () => number = Date.now) {
  /** `${code}|${english}` → translation. Fixed lines only. */
  const kept = new Map<string, string>();
  let recent: number[] = [];
  const bySession = new Map<string, number[]>();

  const allowed = (session: string | undefined) => {
    const t = now();
    recent = recent.filter((x) => t - x < 60_000);
    const mine = session ? (bySession.get(session) ?? []).filter((x) => t - x < 60_000) : [];
    if (recent.length >= PER_MINUTE || mine.length >= PER_SESSION_MINUTE) return false;
    recent.push(t);
    if (session) {
      if (bySession.size > 1000) bySession.clear();
      bySession.set(session, [...mine, t]);
    }
    return true;
  };

  async function one(apiKey: string, source: string, target: string, text: string, model: TranslateModel = 'sarvam-translate:v1'): Promise<string | undefined> {
    try {
      const res = await send(TRANSLATE_URL, {
        method: 'POST',
        signal: AbortSignal.timeout(TRY_MS),
        headers: { 'Content-Type': 'application/json', 'api-subscription-key': apiKey },
        body: JSON.stringify({ input: text, source_language_code: source, target_language_code: target, model, mode: model === 'mayura:v1' ? 'modern-colloquial' : 'formal' }),
      });
      if (!res.ok) return undefined;
      const reply = (await res.json()) as { translated_text?: unknown };
      return typeof reply.translated_text === 'string' && reply.translated_text.trim() ? reply.translated_text.trim() : undefined;
    } catch {
      return undefined; // the reason is not worth logging: it may have carried her words
    }
  }

  // Keep every chunk, in order. If one fails, fall back for the entire turn.
  async function translateTurn(apiKey: string, source: string, target: string, text: string, choice?: unknown) {
    const translated: string[] = [];
    let rest = text.trim();
    while (rest) {
      const prefix = rest.slice(0, MAX_SAID_CHARS);
      const boundary = Math.max(prefix.lastIndexOf(' '), prefix.lastIndexOf('।'), prefix.lastIndexOf('.'));
      const length = rest.length > MAX_SAID_CHARS && boundary > 0 ? boundary + 1 : prefix.length;
      const part = rest.slice(0, length);
      const result = await one(apiKey, source, target, part, target === 'en-IN' ? modelFor(source.split('-')[0], choice, part) : 'sarvam-translate:v1');
      if (!result) return undefined;
      translated.push(result);
      rest = rest.slice(length).trimStart();
    }
    return translated.join(' ');
  }

  /**
   * `fixed` means these are the app's own lines: they are checked against the script, kept, and their audio
   * may be kept too. Anything else (her summary) is translated and not kept.
   * `direction: 'to_en'` is the other way: what she said, in her language, into English, so the rules (which
   * know English) can read it. Never kept, never logged.
   */
  return async function translate(body: unknown, env: Env = process.env, session?: string): Promise<{ code: number; body: object }> {
    const apiKey = key(env);
    if (!apiKey) return { code: 503, body: { error: 'key not set', fallback: true } };

    const { lang, items, fixed, direction, model } = (body ?? {}) as { lang?: unknown; items?: unknown; fixed?: unknown; direction?: unknown; model?: unknown };
    const toEnglish = direction === 'to_en';
    const info = typeof lang === 'string' ? languageOf(lang) : undefined;
    const valid =
      info &&
      Array.isArray(items) &&
      items.length > 0 &&
      items.length <= MAX_ITEMS &&
      items.every((i) => i && typeof i.key === 'string' && i.key.length <= 40 && typeof i.text === 'string' && i.text.trim() && i.text.length <= (toEnglish || (i.key === 'summary' && !fixed) ? STORY_CHARS : MAX_CHARS));
    if (!valid || !info) return { code: 400, body: { error: 'bad request' } };
    const asked = items as TranslateItem[];
    const keep = fixed === true && !toEnglish;
    if (keep && !asked.every((i) => FIXED_ENGLISH.has(i.text))) return { code: 400, body: { error: 'not a fixed line' } };

    // English needs no translation, either way.
    if (info.code === 'en') return { code: 200, body: { lines: Object.fromEntries(asked.map((i) => [i.key, i.text])), failed: [] } };

    const out: Record<string, string> = {};
    const todo: TranslateItem[] = [];
    for (const item of asked) {
      const hit = keep ? kept.get(`${info.code}|${item.text}`) : undefined;
      if (hit) out[item.key] = hit;
      else todo.push(item);
    }
    if (todo.length && !allowed(session)) return { code: 429, body: { error: 'too many requests', fallback: true } };

    const failed: string[] = [];
    for (let i = 0; i < todo.length; i += PARALLEL) {
      await Promise.all(
        todo.slice(i, i + PARALLEL).map(async (item) => {
          // Only her own words can choose the translator; the app's lines always use Sarvam-Translate.
          const text = toEnglish ? await translateTurn(apiKey, info.sarvam, 'en-IN', item.text, model) : await translateTurn(apiKey, 'en-IN', info.sarvam, item.text);
          if (!text) return void failed.push(item.key);
          out[item.key] = text;
          if (keep) {
            kept.set(`${info.code}|${item.text}`, text);
            fixedSpoken.add(`${info.code}|${text}`);
          }
        }),
      );
    }
    if (!Object.keys(out).length) return { code: 502, body: { error: 'translation unavailable', fallback: true } };
    return { code: 200, body: { lines: out, failed } };
  };
}
