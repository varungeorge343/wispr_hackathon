// What she has already told, read by the model before the follow-up is chosen. The rules read Hindi, English and a
// few phrases of three other languages; in any other language they find nothing, and the follow-up would ask what
// she already answered. The model reads her words in any language and answers with ids from fixed lists, never text:
//   modules  which complaints she described (so the right topics apply)
//   covered  which topics she has already answered (so they are not asked again)
//   flags    which red flags she clearly described (so the doctor is flagged, whatever the language)
// An id that is not on the list is dropped; nothing else needs checking.
import { BANK, FLAG_IDS, flagReason } from '../engine/extract';
import { languageOf } from '../engine/languages';

type Env = Record<string, string | undefined>;
type Send = (url: string, init: RequestInit) => Promise<Response>;

/** The complaint modules: the topics that apply only when she described that complaint. */
export const MODULES: readonly string[] = [...new Set(BANK.map((i) => i.module))].filter((m) => m !== 'core' && m !== 'background');
/** The topics the app asks about (not the intimate ones it never asks). */
export const TOPIC_IDS: readonly string[] = BANK.filter((i) => i.privacy !== 'B').map((i) => i.id);

/**
 * Told to both model calls (this one and the extraction at the read-back). Women often say these things
 * indirectly, in every language; the model reads them by meaning. At most four examples, in English.
 */
export const INDIRECT_WORDS = `She may use indirect words, euphemisms or local slang instead of medical words for her period, discharge, private parts and sex. Read them by meaning. A word for "month" can mean her period, so decide from the whole sentence. Examples: "the month did not come" means a missed period; "the date is late" means a late period; "water coming down there" means vaginal discharge; "burning in the private part" means burning or itching of the genitals.`;

const MAX_UTTERANCES = 40;
const MAX_CHARS = 2000;
/** One try, kept short: she waits for it in silence. The rules answer if it is late. */
const TRY_MS = 2500;
const PER_MINUTE = 120;
const PER_SESSION_MINUTE = 20;

function key(env: Env): string | undefined {
  const k = env.SARVAM_API_KEY?.trim();
  return k && !k.startsWith('your_') ? k : undefined;
}
const model = (env: Env) => env.LLM_MODEL?.trim() || 'sarvam-105b-conversations';

const MODULE_MEANING: Record<string, string> = {
  discharge: 'vaginal discharge, itching or burning down below, sores',
  pain: 'pain anywhere: belly, lower belly, back, cramps',
  periods: 'bleeding between periods, heavy or irregular periods, spotting',
  urinary: 'burning or frequent urination',
  fever: 'fever, dizziness, fainting',
  lump: 'a lump, swelling, something hanging down',
};

function prompt(langName: string): string {
  return `You read what a patient in an Indian women's health clinic said about her problem, before her appointment. She speaks ${langName}, often mixed with English. Her sentences are separated by " | ".
${INDIRECT_WORDS}
Answer three questions with ids from the lists, using only what she clearly said. Never guess. Use an empty list when nothing fits.
modules: which complaints she described:
${MODULES.map((m) => `- ${m}: ${MODULE_MEANING[m] ?? m}`).join('\n')}
covered: which of these topics she has already answered (she said it, even briefly):
${BANK.filter((i) => TOPIC_IDS.includes(i.id)).map((i) => `- ${i.id}: ${i.label_en}`).join('\n')}
flags: which red flags she clearly described:
${FLAG_IDS.map((f) => `- ${f}: ${flagReason(f)}`).join('\n')}
Reply with only this JSON and nothing else, with no explanation: {"modules": [], "covered": [], "flags": []}`;
}

export interface Understood {
  modules: string[];
  covered: string[];
  flags: string[];
}

const idList = (allowed: readonly string[]) => ({ type: 'array', items: { type: 'string', enum: [...allowed] } });

export function createUnderstand(send: Send = fetch, now: () => number = Date.now) {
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

  return async function understand(body: unknown, env: Env = process.env, session?: string): Promise<{ code: number; body: object }> {
    const apiKey = key(env);
    if (!apiKey) return { code: 503, body: { error: 'key not set', fallback: true } };

    const { utterances, lang } = (body ?? {}) as { utterances?: unknown; lang?: unknown };
    const info = typeof lang === 'string' ? languageOf(lang) : undefined;
    const valid = info && Array.isArray(utterances) && utterances.length > 0 && utterances.length <= MAX_UTTERANCES && utterances.every((u) => typeof u === 'string' && u.length <= MAX_CHARS);
    if (!valid || !info) return { code: 400, body: { error: 'bad request' } };
    if (!allowed(session)) return { code: 429, body: { error: 'too many requests', fallback: true } };

    const base = (env.LLM_BASE_URL?.trim() || 'https://api.sarvam.ai/v1').replace(/\/$/, '');
    try {
      const res = await send(`${base}/chat/completions`, {
        method: 'POST',
        signal: AbortSignal.timeout(TRY_MS),
        headers: { 'Content-Type': 'application/json', 'api-subscription-key': apiKey, Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: model(env),
          temperature: 0,
          reasoning_effort: null, // too slow for a spoken conversation
          max_tokens: 150, // ids only
          response_format: {
            type: 'json_schema',
            json_schema: {
              name: 'understood',
              strict: true,
              schema: { type: 'object', properties: { modules: idList(MODULES), covered: idList(TOPIC_IDS), flags: idList(FLAG_IDS) }, required: ['modules', 'covered', 'flags'], additionalProperties: false },
            },
          },
          messages: [
            { role: 'system', content: prompt(info.name) },
            { role: 'user', content: (utterances as string[]).join(' | ') },
          ],
        }),
      });
      if (!res.ok) throw new Error(`AI service answered ${res.status}`);
      const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
      const content = data.choices?.[0]?.message?.content ?? '';
      const parsed = JSON.parse(content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1)) as Record<string, unknown>;
      // An id that is not on the list is dropped, whatever the model said.
      const only = (v: unknown, ids: readonly string[]) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && ids.includes(x)))] : []);
      const result: Understood = { modules: only(parsed.modules, MODULES), covered: only(parsed.covered, TOPIC_IDS), flags: only(parsed.flags, FLAG_IDS) };
      return { code: 200, body: { result } };
    } catch (e) {
      // The reason only, never what she said.
      console.error(e instanceof Error && e.message.startsWith('AI service') ? e.message : 'understanding reply could not be read');
      return { code: 502, body: { error: 'ai unavailable', fallback: true } };
    }
  };
}
