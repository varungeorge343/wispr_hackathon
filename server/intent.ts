// What a patient meant by a short reply, in any language Sarvam can detect. The conversation is scripted and the
// rules read Hindi, Tamil, Bengali and Marathi; for every other language (and whenever the rules are unsure) the
// model answers one question: which of these did she mean? It never writes anything she hears or the doctor sees.
import { languageOf } from '../engine/languages';

type Env = Record<string, string | undefined>;
type Send = (url: string, init: RequestInit) => Promise<Response>;

/** What the app asked, and the only answers allowed. */
export const INTENT_CHOICES = {
  // "Are you alone?" Three routes, and a fourth when she skips the answer and starts telling her problem.
  greeting: ['proceed', 'pause', 'repeat', 'story'],
  // While she is telling it, or after a follow-up, or after "anything else?"
  answer: ['answer', 'done', 'nothing', 'think', 'yes', 'repeat', 'pause', 'quit'],
  // After the summary is read back: "shall I send it?" or "what should I change?"
  confirm: ['unclear', 'yes', 'no', 'remove', 'correction', 'repeat', 'pause', 'quit'],
  // "Do you want to take it back, or add something?"
  menu: ['withdraw', 'add', 'unclear'],
} as const;

export type IntentKind = keyof typeof INTENT_CHOICES;

const MAX_CHARS = 400;
const TRY_MS = 4500;
const PER_MINUTE = 240;
const PER_SESSION_MINUTE = 60;

function key(env: Env): string | undefined {
  const k = env.SARVAM_API_KEY?.trim();
  return k && !k.startsWith('your_') ? k : undefined;
}
const model = (env: Env) => env.LLM_MODEL?.trim() || 'sarvam-105b-conversations';

const QUESTION: Record<IntentKind, string> = {
  greeting: 'The app asked a patient, in her language: "Are you alone right now? You can tell your problem here, in private." Her reply may be in any Indian language. The app needs to know whether to go on with the private questions.',
  answer: 'A patient is telling an app about her health problem by voice, answering its questions. Her reply may be in any Indian language.',
  confirm: 'The app read a summary of her health problem back to a patient and asked whether to send it to the doctor, or what to change. Her reply may be in any Indian language.',
  menu: 'The app told a patient it already has her summary and asked: do you want to take it back (withdraw), or add something more? Her reply may be in any Indian language.',
};

const MEANING: Record<string, string> = {
  story: 'she skips the question and starts describing her health problem',
  unclear: 'none of the above, or you cannot tell',
  answer: 'she is telling something about her health or answering a question, even briefly',
  done: 'she has finished and has nothing more to say (that is all, enough, done)',
  nothing: 'she says no, none, nothing to add to this one question',
  think: 'she asks for a moment to think or remember',
  yes: 'yes, agreed, go ahead, send it',
  no: 'no, not yet, do not send it as it is',
  remove: 'she wants something left out of what is sent',
  correction: 'she gives a correction or a new fact to change the summary',
  repeat: 'she asks the app to say it again',
  pause: 'she asks the app to stop or wait',
  quit: 'she wants to cancel everything and discard it',
  withdraw: 'she wants to take back what she sent',
  add: 'she wants to add something more',
};

/** Yes and no in many of the languages, so a bare one is read as the answer it is. */
const YES_NO_HINT = `Yes is said: haan, हाँ, అవును (avunu), ಹೌದು (houdu), ஆம் or ஆமாம், അതെ (athe), હા, ਹਾਂ, হ্যাঁ, ହଁ, جی ہاں, yes. No is said: nahi, नहीं, లేదు (ledu), ಇಲ್ಲ (illa), இல்லை, ഇല്ല, ના, ਨਹੀਂ, না, ନା, نہیں, no.`;

/** The first question's answers mean something of their own, so they are told apart from the others'. */
const GREETING_MEANING: Record<string, string> = {
  proceed: 'she clearly says she is alone (yes, I am alone, nobody is here) and does not ask to wait',
  pause: 'someone is with her, or she says no, or she asks to wait or stop, even if she also says she is alone',
  repeat: 'she did not understand, asks the app to say it again, or you cannot tell what she meant',
  story: 'she skips the question and starts describing her health problem',
};

/** Examples for the first question, where a wrong "proceed" would start private questions with someone listening. */
const GREETING_EXAMPLES = `Examples (her reply, then the answer):
"no one is here with me" -> proceed
"wait, yes I am alone" -> pause
"I did not understand" -> repeat
"I am alone, I have had itching for three days" -> story
A request to wait or stop beats everything else. If she says anyone is with her, even after a yes, the answer is pause. If you are not sure, the answer is repeat. Never answer proceed unless she clearly says she is alone or clearly starts telling her health problem.`;

function prompt(kind: IntentKind, langName: string): string {
  const choices = INTENT_CHOICES[kind];
  return `${QUESTION[kind]} The app expects her to be speaking ${langName}.
Decide what she meant, by meaning and not by exact words. Choose exactly one:
${choices.map((c) => `- ${c}: ${(kind === 'greeting' ? GREETING_MEANING : MEANING)[c]}`).join('\n')}
${YES_NO_HINT}
${kind === 'confirm' ? 'Only an affirmative reply to the send question can authorize sharing. A question, polite acknowledgement, or statement about being alone is unclear. A change must be read back first.' : ''}
A short yes or no is a real answer to a yes or no question. Use "unclear" only when her reply has nothing to do with the question. Never guess a symptom or a fact.${kind === 'greeting' ? `\n${GREETING_EXAMPLES}` : ''}
Reply with only this JSON and nothing else, with no explanation: {"intent": "<one of the above>"}`;
}

export function createIntent(send: Send = fetch, now: () => number = Date.now) {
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

  return async function intent(body: unknown, env: Env = process.env, session?: string): Promise<{ code: number; body: object }> {
    const apiKey = key(env);
    if (!apiKey) return { code: 503, body: { error: 'key not set', fallback: true } };

    const { text, kind, lang } = (body ?? {}) as { text?: unknown; kind?: unknown; lang?: unknown };
    const info = typeof lang === 'string' ? languageOf(lang) : undefined;
    if (typeof text !== 'string' || !text.trim() || text.length > MAX_CHARS || typeof kind !== 'string' || !Object.hasOwn(INTENT_CHOICES, kind) || !info) {
      return { code: 400, body: { error: 'bad request' } };
    }
    if (!allowed(session)) return { code: 429, body: { error: 'too many requests', fallback: true } };

    const choices = INTENT_CHOICES[kind as IntentKind];
    const base = (env.LLM_BASE_URL?.trim() || 'https://api.sarvam.ai/v1').replace(/\/$/, '');
    try {
      const res = await send(`${base}/chat/completions`, {
        method: 'POST',
        signal: AbortSignal.timeout(TRY_MS),
        headers: { 'Content-Type': 'application/json', 'api-subscription-key': apiKey, Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: model(env),
          temperature: 0,
          reasoning_effort: null, // too slow for a spoken turn
          max_tokens: 20, // the route and nothing else
          response_format: {
            type: 'json_schema',
            // The reply is the route and nothing else: no reasoning comes back.
            json_schema: { name: 'intent', strict: true, schema: { type: 'object', properties: { intent: { type: 'string', enum: [...choices] } }, required: ['intent'], additionalProperties: false } },
          },
          messages: [
            { role: 'system', content: prompt(kind as IntentKind, info.name) },
            { role: 'user', content: text },
          ],
        }),
      });
      if (!res.ok) throw new Error(`AI service answered ${res.status}`);
      const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
      const content = data.choices?.[0]?.message?.content ?? '';
      const start = content.indexOf('{');
      const end = content.lastIndexOf('}');
      const answer = (JSON.parse(content.slice(start, end + 1)) as { intent?: unknown }).intent;
      if (typeof answer !== 'string' || !(choices as readonly string[]).includes(answer)) throw new Error('not one of the choices');
      return { code: 200, body: { intent: answer } };
    } catch (e) {
      // The reason only, never what she said.
      console.error(e instanceof Error && e.message.startsWith('AI service') ? e.message : 'intent reply could not be read');
      return { code: 502, body: { error: 'ai unavailable', fallback: true } };
    }
  };
}
