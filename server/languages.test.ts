// Every language Sarvam can detect: hearing it, speaking it, translating the app's lines into it, and reading
// what a short reply in it meant.
import { describe, expect, it, vi } from 'vitest';
import script from '../engine/script.json';
import { LANGUAGES } from '../engine/languages';
import { createIntent } from './intent';
import { INDIRECT_WORDS, createUnderstand, MODULES, TOPIC_IDS } from './understand';
import { FIXED_ENGLISH, createTranslator, isFixedSpoken } from './lines';
import { createExtractor, createSpeech } from './routes/ai';

const KEY = { SARVAM_API_KEY: 'test-key' };
const AUDIO = Buffer.from('not really audio');
const json = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }));
type Mocked = { mock: { calls: unknown[][] } };
const sent = (send: Mocked, n = 0) => send.mock.calls[n] as unknown as [string, RequestInit];
const body = (send: Mocked, n = 0) => JSON.parse(sent(send, n)[1].body as string);

const GREETING = script.lines.greeting.en;

describe('hearing every language', () => {
  const heard = async (code: string) => {
    const send = json({ transcript: 'text', language_code: code });
    return createSpeech(send).transcribe(AUDIO, 'audio/webm', 'auto', KEY);
  };

  for (const l of LANGUAGES.filter((x) => x.code !== 'en')) {
    it(`reports ${l.name} as "${l.code}"`, async () => {
      expect((await heard(l.sarvam)).body).toEqual({ text: 'text', lang: l.code });
    });
  }

  it('keeps English as English, without switching the conversation to it', async () => {
    expect((await heard('en-IN')).body).toEqual({ text: 'text', lang: null });
  });

  it('falls back for a language that is not one of Sarvam\'s', async () => {
    expect((await heard('fr-FR')).code).toBe(422);
  });

  it('names the language to Saaras once the conversation has settled on one, in any language', async () => {
    for (const [short, sarvam] of [['te', 'te-IN'], ['kok', 'kok-IN'], ['sat', 'sat-IN'], ['od', 'od-IN']]) {
      const send = json({ transcript: 'x', language_code: sarvam });
      await createSpeech(send).transcribe(AUDIO, 'audio/webm', short, KEY);
      expect((sent(send)[1].body as FormData).get('language_code')).toBe(sarvam);
    }
  });
});

describe('speaking every language', () => {
  const speak = async (lang: string) => {
    const send = json({ audios: [Buffer.from('sound').toString('base64')] });
    const r = await createSpeech(send).speak({ text: 'text', lang }, KEY);
    return { r, send };
  };

  it('uses Bulbul\'s own female voice where it has one', async () => {
    for (const [lang, language_code, model, speaker] of [
      ['te', 'te-IN', 'bulbul:v4-flash', 'kavitha_te_conversation'],
      ['kn', 'kn-IN', 'bulbul:v4-flash', 'chaitra_kn_conversation'],
      ['gu', 'gu-IN', 'bulbul:v4-flash', 'pooja_gu_conversational'],
      ['ml', 'ml-IN', 'bulbul:v3', 'ishita'], // v4 Flash has no Malayalam voice
      ['od', 'od-IN', 'bulbul:v3', 'ishita'],
      ['pa', 'pa-IN', 'bulbul:v3', 'ishita'],
    ]) {
      const { r, send } = await speak(lang);
      expect(r.code).toBe(200);
      expect(body(send)).toMatchObject({ language_code, model, speaker });
    }
  });

  it('lends a language written in the same script the voice it lacks', async () => {
    const nepali = await speak('ne');
    expect(body(nepali.send)).toMatchObject({ language_code: 'hi-IN', speaker: 'ritu_hi_medical' });
    const assamese = await speak('as');
    expect(body(assamese.send)).toMatchObject({ language_code: 'bn-IN', speaker: 'roopa_bn_conversational' });
  });

  it('says so, without calling Bulbul, when nothing can read the language', async () => {
    for (const lang of ['ur', 'ks', 'sd', 'sat', 'mni']) {
      const { r, send } = await speak(lang);
      expect(r.code).toBe(422);
      expect(send).not.toHaveBeenCalled();
    }
  });

  it('still has the four original voices unchanged', async () => {
    for (const [lang, speaker] of [['hi', 'ritu_hi_medical'], ['mr', 'ishita_mr_conversational'], ['ta', 'ritu_hi_medical'], ['bn', 'roopa_bn_conversational']]) {
      expect(body((await speak(lang)).send).speaker).toBe(speaker);
    }
  });
});

describe('translating the app\'s lines', () => {
  const translated = (suffix = '') => vi.fn(async (_url: string, init: RequestInit) => new Response(JSON.stringify({ translated_text: `T(${JSON.parse(init.body as string).input})${suffix}` }), { status: 200 }));

  it('does nothing without a key', async () => {
    const send = translated();
    expect((await createTranslator(send)({ lang: 'te', items: [{ key: 'greeting', text: GREETING }], fixed: true }, {})).code).toBe(503);
    expect(send).not.toHaveBeenCalled();
  });

  it('translates a fixed line with Sarvam-Translate, from English into her language', async () => {
    const send = translated();
    const r = await createTranslator(send)({ lang: 'te', items: [{ key: 'greeting', text: GREETING }], fixed: true }, KEY);
    expect(r).toEqual({ code: 200, body: { lines: { greeting: `T(${GREETING})` }, failed: [] } });
    expect(sent(send)[0]).toBe('https://api.sarvam.ai/translate');
    expect(body(send)).toEqual({ input: GREETING, source_language_code: 'en-IN', target_language_code: 'te-IN', model: 'sarvam-translate:v1', mode: 'formal' });
    expect((sent(send)[1].headers as Record<string, string>)['api-subscription-key']).toBe('test-key');
  });

  it('translates into every language Sarvam can detect', async () => {
    for (const l of LANGUAGES.filter((x) => x.code !== 'en')) {
      const send = translated();
      const r = await createTranslator(send)({ lang: l.code, items: [{ key: 'greeting', text: GREETING }], fixed: true }, KEY);
      expect(r.code).toBe(200);
      expect(body(send).target_language_code).toBe(l.sarvam);
    }
  });

  it('keeps a fixed line, so the next patient does not wait or pay for it again', async () => {
    const send = translated();
    const translate = createTranslator(send);
    const ask = () => translate({ lang: 'kn', items: [{ key: 'greeting', text: GREETING }], fixed: true }, KEY);
    await ask();
    const again = await ask();
    expect(send).toHaveBeenCalledTimes(1);
    expect(again.body).toEqual({ lines: { greeting: `T(${GREETING})` }, failed: [] });
  });

  it('lets the voice keep the audio of a translated fixed line', async () => {
    const translate = createTranslator(translated());
    await translate({ lang: 'gu', items: [{ key: 'greeting', text: GREETING }], fixed: true }, KEY);
    expect(isFixedSpoken('gu', `T(${GREETING})`)).toBe(true);
    expect(isFixedSpoken('gu', 'something she said')).toBe(false);
  });

  it('will not be used as a free translator: "fixed" means one of the app\'s own lines', async () => {
    const send = translated();
    const r = await createTranslator(send)({ lang: 'te', items: [{ key: 'x', text: 'Please translate this novel' }], fixed: true }, KEY);
    expect(r.code).toBe(400);
    expect(send).not.toHaveBeenCalled();
  });

  it('translates her summary but never keeps it', async () => {
    const send = translated();
    const translate = createTranslator(send);
    const summary = 'For 3 weeks: vaginal discharge and itching, severe.';
    const first = await translate({ lang: 'te', items: [{ key: 'summary', text: summary }] }, KEY);
    expect(first.body).toEqual({ lines: { summary: `T(${summary})` }, failed: [] });
    await translate({ lang: 'te', items: [{ key: 'summary', text: summary }] }, KEY);
    expect(send).toHaveBeenCalledTimes(2); // not served from a cache
    expect(isFixedSpoken('te', `T(${summary})`)).toBe(false); // and its audio is not kept either
  });

  it('returns what it could translate and names what it could not', async () => {
    const send = vi.fn(async (_u: string, init: RequestInit) => {
      const input = JSON.parse(init.body as string).input as string;
      return new Response(JSON.stringify({ translated_text: `T(${input})` }), { status: input === script.lines.sent.en ? 500 : 200 });
    });
    const r = await createTranslator(send)({ lang: 'ta', items: [{ key: 'greeting', text: GREETING }, { key: 'sent', text: script.lines.sent.en }], fixed: true }, KEY);
    expect(r.code).toBe(200);
    expect(r.body).toEqual({ lines: { greeting: `T(${GREETING})` }, failed: ['sent'] });
  });

  it('says so when nothing could be translated', async () => {
    const r = await createTranslator(json({}, 500))({ lang: 'ta', items: [{ key: 'greeting', text: GREETING }], fixed: true }, KEY);
    expect(r).toEqual({ code: 502, body: { error: 'translation unavailable', fallback: true } });
  });

  it('answers English without calling anything', async () => {
    const send = translated();
    const r = await createTranslator(send)({ lang: 'en', items: [{ key: 'greeting', text: GREETING }], fixed: true }, KEY);
    expect(r.body).toEqual({ lines: { greeting: GREETING }, failed: [] });
    expect(send).not.toHaveBeenCalled();
  });

  it('refuses bad requests', async () => {
    const translate = createTranslator(translated());
    for (const bad of [null, {}, { lang: 'fr', items: [{ key: 'a', text: 'x' }] }, { lang: 'te', items: [] }, { lang: 'te', items: [{ key: 'a', text: 'x'.repeat(601) }] }, { lang: 'te', items: Array.from({ length: 41 }, (_, i) => ({ key: `k${i}`, text: 'x' })) }]) {
      expect((await translate(bad, KEY)).code).toBe(400);
    }
  });

  it('limits how often one browser can ask', async () => {
    const translate = createTranslator(translated());
    let last = 200;
    for (let i = 0; i < 21; i++) last = (await translate({ lang: 'te', items: [{ key: 'a', text: `summary ${i}` }] }, KEY, 'a1b2c3d4e5f60718293a4b5c6d7e8f90')).code;
    expect(last).toBe(429);
  });

  it('can translate every fixed line the engine says', async () => {
    // The page asks for these by their English text, so every one must be on the allowed list.
    for (const line of Object.values(script.lines)) expect(FIXED_ENGLISH.has(line.en.replace('{doctor}', script.doctor.en))).toBe(true);
  });
});

describe('what a short reply meant', () => {
  const replying = (intent: string) => vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ intent }) } }] }), { status: 200 }));

  it('does nothing without a key', async () => {
    const send = replying('alone');
    expect((await createIntent(send)({ text: 'avunu', kind: 'greeting', lang: 'te' }, {})).code).toBe(503);
    expect(send).not.toHaveBeenCalled();
  });

  it('asks the model which of the allowed answers she meant, naming her language', async () => {
    const send = replying('proceed');
    const r = await createIntent(send)({ text: 'అవును', kind: 'greeting', lang: 'te' }, KEY);
    expect(r).toEqual({ code: 200, body: { intent: 'proceed' } });
    const req = body(send);
    expect(req.messages[0].content).toContain('Telugu');
    expect(req.messages[1].content).toBe('అవును');
    expect(req.response_format.json_schema.schema.properties.intent.enum).toEqual(['proceed', 'pause', 'repeat', 'story']);
    expect(req.temperature).toBe(0);
  });

  it('asks for the route and nothing else: no reasoning comes back', async () => {
    const send = replying('pause');
    await createIntent(send)({ text: 'wait', kind: 'greeting', lang: 'hi' }, KEY);
    const req = body(send);
    expect(Object.keys(req.response_format.json_schema.schema.properties)).toEqual(['intent']);
    expect(req.response_format.json_schema.schema.required).toEqual(['intent']);
    expect(req.max_tokens).toBeLessThanOrEqual(20);
    expect(req.messages[0].content).toContain('with no explanation');
  });

  it('tells the model the rules for the first question: a request to wait wins, and unsure means repeat', async () => {
    const send = replying('repeat');
    await createIntent(send)({ text: 'x', kind: 'greeting', lang: 'hi' }, KEY);
    const prompt = body(send).messages[0].content as string;
    expect(prompt).toContain('"wait, yes I am alone" -> pause');
    expect(prompt).toContain('If you are not sure, the answer is repeat');
    expect(prompt).toContain('"I am alone, I have had itching for three days" -> story');
  });

  it('offers a different set of answers for each question', async () => {
    const choices = async (kind: string) => {
      const send = replying('yes');
      await createIntent(send)({ text: 'x', kind, lang: 'hi' }, KEY);
      return body(send).response_format.json_schema.schema.properties.intent.enum as string[];
    };
    expect(await choices('confirm')).toEqual(['yes', 'no', 'remove', 'correction', 'repeat', 'pause', 'quit']);
    expect(await choices('menu')).toEqual(['withdraw', 'add', 'unclear']);
    expect(await choices('answer')).toContain('done');
  });

  it('refuses an answer that is not one of the allowed ones', async () => {
    const r = await createIntent(replying('delete everything'))({ text: 'x', kind: 'greeting', lang: 'te' }, KEY);
    expect(r.code).toBe(502);
  });

  it('refuses a language that is not one of Sarvam\'s, an unknown question, and long text', async () => {
    const intent = createIntent(replying('alone'));
    expect((await intent({ text: 'x', kind: 'greeting', lang: 'fr' }, KEY)).code).toBe(400);
    expect((await intent({ text: 'x', kind: 'nonsense', lang: 'te' }, KEY)).code).toBe(400);
    expect((await intent({ text: 'x'.repeat(401), kind: 'greeting', lang: 'te' }, KEY)).code).toBe(400);
  });

  it('says so when the service fails or the reply cannot be read', async () => {
    expect((await createIntent(json({}, 500))({ text: 'x', kind: 'greeting', lang: 'te' }, KEY)).code).toBe(502);
    expect((await createIntent(json({ choices: [{ message: { content: 'no json' } }] }))({ text: 'x', kind: 'greeting', lang: 'te' }, KEY)).code).toBe(502);
  });

  it('limits how often one browser can ask', async () => {
    const intent = createIntent(replying('proceed'));
    let last = 200;
    for (let i = 0; i < 61; i++) last = (await intent({ text: 'x', kind: 'greeting', lang: 'te' }, KEY, 'a1b2c3d4e5f60718293a4b5c6d7e8f90')).code;
    expect(last).toBe(429);
  });
});

describe('her words into English', () => {
  const translated = () => vi.fn(async (_url: string, init: RequestInit) => new Response(JSON.stringify({ translated_text: `EN(${JSON.parse(init.body as string).input})` }), { status: 200 }));
  const TELUGU = 'నాకు జ్వరం ఉంది';

  it('translates what she said from her language into English, and keeps nothing', async () => {
    const send = translated();
    const translate = createTranslator(send);
    const ask = () => translate({ lang: 'te', direction: 'to_en', items: [{ key: 'said', text: TELUGU }] }, KEY);
    expect((await ask()).body).toEqual({ lines: { said: `EN(${TELUGU})` }, failed: [] });
    expect(body(send)).toEqual({ input: TELUGU, source_language_code: 'te-IN', target_language_code: 'en-IN', model: 'mayura:v1', mode: 'modern-colloquial' });
    await ask();
    expect(send).toHaveBeenCalledTimes(2); // asked again: not served from anything kept
    expect(isFixedSpoken('en', `EN(${TELUGU})`)).toBe(false); // and never eligible for kept audio
  });

  it('reads her words with Mayura (colloquial) where it covers the language, Sarvam-Translate where it does not', async () => {
    for (const [lang, model, mode] of [['te', 'mayura:v1', 'modern-colloquial'], ['ta', 'mayura:v1', 'modern-colloquial'], ['ml', 'mayura:v1', 'modern-colloquial'], ['ur', 'sarvam-translate:v1', 'formal'], ['ne', 'sarvam-translate:v1', 'formal'], ['kok', 'sarvam-translate:v1', 'formal']] as const) {
      const send = translated();
      await createTranslator(send)({ lang, direction: 'to_en', items: [{ key: 'said', text: TELUGU }] }, KEY);
      expect(body(send), lang).toMatchObject({ model, mode });
    }
  });

  it('can be asked for the other translator, and falls back when Mayura cannot take it', async () => {
    const asked = translated();
    await createTranslator(asked)({ lang: 'te', direction: 'to_en', model: 'sarvam-translate:v1', items: [{ key: 'said', text: TELUGU }] }, KEY);
    expect(body(asked)).toMatchObject({ model: 'sarvam-translate:v1', mode: 'formal' });
    const long = translated();
    await createTranslator(long)({ lang: 'te', direction: 'to_en', items: [{ key: 'said', text: 'క'.repeat(1200) }] }, KEY);
    expect(body(long)).toMatchObject({ model: 'sarvam-translate:v1' }); // over Mayura's 1000 characters
  });

  it('never uses Mayura for the app\'s own lines', async () => {
    const send = translated();
    await createTranslator(send)({ lang: 'te', fixed: true, model: 'mayura:v1', items: [{ key: 'greeting', text: GREETING }] }, KEY);
    expect(body(send)).toMatchObject({ model: 'sarvam-translate:v1', mode: 'formal' });
  });

  it('takes her long words (up to 2000 characters), while a line of the app stays at 600', async () => {
    const translate = createTranslator(translated());
    const long = 'క'.repeat(1500);
    expect((await translate({ lang: 'te', direction: 'to_en', items: [{ key: 'said', text: long }] }, KEY)).code).toBe(200);
    expect((await translate({ lang: 'te', items: [{ key: 'x', text: long }] }, KEY)).code).toBe(400);
  });
});

describe('what the model read of her story', () => {
  const replying = (answer: unknown) => vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }), { status: 200 }));
  const STORY = { utterances: ['నాకు మూడు రోజులుగా జ్వరం ఉంది'], lang: 'te' };

  it('does nothing without a key', async () => {
    const send = replying({});
    expect((await createUnderstand(send)(STORY, {})).code).toBe(503);
    expect(send).not.toHaveBeenCalled();
  });

  it('asks for ids from fixed lists only: no text, no reasoning', async () => {
    const send = replying({ modules: ['fever'], covered: ['C2'], flags: [] });
    const r = await createUnderstand(send)(STORY, KEY);
    expect(r).toEqual({ code: 200, body: { result: { modules: ['fever'], covered: ['C2'], flags: [] } } });
    const req = body(send);
    const props = req.response_format.json_schema.schema.properties;
    expect(Object.keys(props)).toEqual(['modules', 'covered', 'flags']);
    expect(props.modules.items.enum).toEqual(MODULES);
    expect(props.covered.items.enum).toEqual(TOPIC_IDS);
    expect(req.max_tokens).toBeLessThanOrEqual(150);
    expect(req.messages[0].content).toContain('with no explanation');
    expect(req.messages[0].content).toContain('Telugu');
    expect(req.messages[1].content).toBe(STORY.utterances[0]);
  });

  it('never offers the intimate topics, and only the complaints that bring their own questions', () => {
    expect(TOPIC_IDS).not.toContain('S1');
    expect(TOPIC_IDS).not.toContain('B6');
    expect(MODULES).toEqual(expect.arrayContaining(['discharge', 'pain', 'fever']));
    expect(MODULES).not.toContain('core');
  });

  it('drops any id that is not on the lists, whatever the model said', async () => {
    const r = await createUnderstand(replying({ modules: ['fever', 'spleen'], covered: ['C2', 'ZZ9', 'S1'], flags: ['fainting', 'made_up'] }))(STORY, KEY);
    expect(r.body).toEqual({ result: { modules: ['fever'], covered: ['C2'], flags: ['fainting'] } });
  });

  it('refuses bad requests, and says so when the service fails or the reply cannot be read', async () => {
    const ask = createUnderstand(replying({ modules: [], covered: [], flags: [] }));
    expect((await ask({ utterances: [], lang: 'te' }, KEY)).code).toBe(400);
    expect((await ask({ utterances: ['x'], lang: 'fr' }, KEY)).code).toBe(400);
    expect((await createUnderstand(json({}, 500))(STORY, KEY)).code).toBe(502);
    expect((await createUnderstand(json({ choices: [{ message: { content: 'nothing' } }] }))(STORY, KEY)).code).toBe(502);
  });

  it('limits how often one browser can ask', async () => {
    const ask = createUnderstand(replying({ modules: [], covered: [], flags: [] }));
    let last = 200;
    for (let i = 0; i < 21; i++) last = (await ask(STORY, KEY, 'a1b2c3d4e5f60718293a4b5c6d7e8f90')).code;
    expect(last).toBe(429);
  });
});

describe('the model\'s own answers in Telugu, through the route', () => {
  const TELUGU = 'నాకు మూడు రోజులుగా జ్వరం ఉంది, చాలా తీవ్రంగా ఉంది';
  const model = (symptom: Record<string, string>) =>
    vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ symptoms: [symptom], slots: [] }) } }] }), { status: 200 }));
  const fever = { clinical_term: 'fever', quote: 'జ్వరం', her_phrase: 'jvaram', say: '', location: '', location_quote: '', since_quote: 'మూడు రోజులుగా', severity_quote: 'చాలా తీవ్రంగా ఉంది' };

  it('keeps the duration and severity when the English comes with her words', async () => {
    const r = await createExtractor(model(fever))({ utterances: [TELUGU], english: ['I have had fever for three days, very severe'], lang: 'te', known: [] }, KEY);
    const symptom = (r.body as { result: { symptoms: { since?: unknown; severity?: string }[] } }).result.symptoms[0];
    expect(symptom.since).toEqual({ n: '3', unit: 'day' });
    expect(symptom.severity).toBe('Severe');
  });

  it('is as strict as before without it, and ignores English of the wrong shape', async () => {
    for (const english of [undefined, ['one', 'two'], 'text']) {
      const r = await createExtractor(model(fever))({ utterances: [TELUGU], ...(english ? { english } : {}), lang: 'te', known: [] }, KEY);
      expect((r.body as { result: { symptoms: { since?: unknown }[] } }).result.symptoms[0].since).toBeUndefined();
    }
  });
});

describe('indirect words, slang and "month"', () => {
  it('both model calls are told to read them by meaning, with no more than four examples', async () => {
    expect((INDIRECT_WORDS.match(/ means /g) ?? []).length).toBeLessThanOrEqual(4);
    expect(INDIRECT_WORDS).toContain('A word for "month" can mean her period');

    const understanding = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: '{"modules":[],"covered":[],"flags":[]}' } }] }), { status: 200 }));
    await createUnderstand(understanding)({ utterances: ['x'], lang: 'te' }, KEY);
    expect(body(understanding).messages[0].content).toContain(INDIRECT_WORDS);

    const extracting = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: '{"symptoms":[],"slots":[]}' } }] }), { status: 200 }));
    await createExtractor(extracting)({ utterances: ['x'], lang: 'te', known: [] }, KEY);
    expect(body(extracting).messages[0].content).toContain(INDIRECT_WORDS);
  });

  it('the extraction asks the model for a number and a unit for how long, from a fixed list of units', async () => {
    const send = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: '{"symptoms":[],"slots":[]}' } }] }), { status: 200 }));
    await createExtractor(send)({ utterances: ['x'], lang: 'te', known: [] }, KEY);
    const item = body(send).response_format.json_schema.schema.properties.symptoms.items.properties;
    expect(item.since_unit.enum).toEqual(['', 'day', 'week', 'month', 'year']);
    expect(item.since_n.type).toBe('string');
  });
});
