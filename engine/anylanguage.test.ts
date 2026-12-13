// The patient answers in a language that is not the one the greeting was said in. The app notices which
// language it is (any language Sarvam can hear), says the greeting again in it, and goes on in it.
import { describe, expect, it } from 'vitest';
import script from './script.json';
import { type Effect, type Event, type MachineState, initialState, step } from './machine';

const TELUGU_YES = 'అవును నేను ఒంటరిగా ఉన్నాను';
const TELUGU_STORY = 'నాకు మూడు రోజులుగా జ్వరం మరియు కడుపు నొప్పి ఉంది';
const TAMIL_CONFUSED = 'எனக்கு புரியவில்லை நீங்கள் என்ன சொல்கிறீர்கள்';
const GREETING_EN = script.lines.greeting.en;

interface Run {
  state: MachineState;
  effects: Effect[]; // from the last event
  all: Effect[];
}

/** Starts an intake with a key (or without) on Sunita's appointment, greeting said in Hindi. */
function started(ai = true): Run {
  let state = initialState('hi', 'apt-sunita', ai);
  state = step(state, { type: 'tap' }).state;
  const r = step(state, { type: 'status', status: { status: 'none' } });
  return { state: r.state, effects: r.effects, all: r.effects };
}

function feed(run: Run, ...events: Event[]): Run {
  let { state, effects } = run;
  const all = [...run.all];
  for (const ev of events) {
    const r = step(state, ev);
    state = r.state;
    effects = r.effects;
    all.push(...r.effects);
  }
  return { state, effects, all };
}

const said = (effects: Effect[], key: string) => effects.filter((e): e is Extract<Effect, { type: 'say' }> => e.type === 'say' && e.key === key);
const of = <T extends Effect['type']>(effects: Effect[], type: T) => effects.filter((e): e is Extract<Effect, { type: T }> => e.type === type);
const ended = (effects: Effect[]) => of(effects, 'ended')[0]?.outcome;
const reply = (text: string, lang?: string): Event => ({ type: 'utterance', text, ...(lang ? { lang } : {}) });
const classified = (intent: string | null): Event => ({ type: 'classified', intent });
/** The model has read her story (nothing found): the follow-up is chosen from the rules alone. */
const understood = (result: { modules: string[]; covered: string[]; flags: string[] } | null = null): Event => ({ type: 'understood', result });
const lines = (lang: string, l: Record<string, string>, failed: string[] = []): Event => ({ type: 'lines', lang, lines: l, failed });
/** A short reply in a language the rules do not know: the page asks the model, and feeds its answer back. */
const turn = (run: Run, text: string, intent: string | null, lang = 'te'): Run => feed(run, reply(text, lang), classified(intent));

describe('she answers in a language the greeting was not said in', () => {
  it('a core language: the greeting is said again in her language, at once', () => {
    // Hindi greeting; she answers in Tamil, and the model cannot tell what she meant.
    const r = feed(started(), reply(TAMIL_CONFUSED, 'ta'));
    expect(r.state.spoken).toBe('ta');
    expect(of(r.effects, 'classify')[0]).toMatchObject({ kind: 'greeting', lang: 'ta', text: TAMIL_CONFUSED });
    const again = feed(r, classified('repeat'));
    expect(said(again.effects, 'greeting')[0].text).toBe(script.lines.greeting.ta); // hand-written, no waiting
    expect(again.state.phase).toBe('greeting');
    expect(again.state.spoken).toBe('ta');
  });

  it('any other language Sarvam can hear: its greeting is translated, then said', () => {
    const r = feed(started(), reply(TELUGU_STORY.slice(0, 20) + ' ' + 'అర్థం కాలేదు', 'te'));
    expect(r.state.spoken).toBe('te');
    expect(r.state.lang).toBe('hi'); // the rules read Telugu as the nearest core language
    expect(of(r.effects, 'classify')[0]).toMatchObject({ kind: 'greeting', lang: 'te' });

    const waiting = feed(r, classified('repeat'));
    expect(waiting.state.phase).toBe('translating');
    const asked = of(waiting.all, 'translate')[0]; // asked the moment she spoke the language, while the model reads
    expect(asked).toMatchObject({ lang: 'te', fixed: true });
    expect(asked.items.map((i) => i.key)).toContain('greeting');
    expect(asked.items.find((i) => i.key === 'greeting')?.text).toBe(GREETING_EN);
    expect(asked.rest.length).toBeGreaterThan(20); // the rest of the lines follow in the background
    expect(said(waiting.effects, 'greeting')).toHaveLength(0); // nothing is said in the wrong language meanwhile

    const spoken = feed(waiting, lines('te', { greeting: 'నమస్కారం. మీరు ఒంటరిగా ఉన్నారా?', open_question: 'చెప్పండి', not_alone: 'సరే' }));
    expect(spoken.state.phase).toBe('greeting');
    expect(said(spoken.effects, 'greeting')[0]).toMatchObject({ text: 'నమస్కారం. మీరు ఒంటరిగా ఉన్నారా?', en: GREETING_EN });
    expect(said(spoken.effects, 'greeting')[0].lang).toBeUndefined(); // spoken in the language she speaks
  });

  it('works for every language Sarvam can hear', () => {
    for (const code of ['te', 'kn', 'ml', 'gu', 'pa', 'od', 'as', 'ne', 'kok', 'mai', 'doi', 'brx', 'sa', 'ur', 'ks', 'sd', 'sat', 'mni']) {
      const r = feed(started(), reply('అర్థం కాలేదు నాకు ఏమీ', code), classified('repeat'));
      expect(r.state.spoken, code).toBe(code);
      expect(of(r.all, 'translate')[0]?.lang, code).toBe(code);
    }
  });

  it('a clear answer in her language is not a reason to say the greeting again', () => {
    const r = feed(started(), reply(TELUGU_YES, 'te'), classified('proceed'));
    expect(r.state.phase).toBe('translating'); // waits for the open question in Telugu, not the greeting
    const next = feed(r, lines('te', { open_question: 'చెప్పండి, ఏమి సమస్య?', greeting: 'g', not_alone: 'n' }));
    expect(next.state.phase).toBe('open');
    expect(said(next.effects, 'open_question')[0].text).toBe('చెప్పండి, ఏమి సమస్య?');
    expect(said(next.effects, 'greeting')).toHaveLength(0);
  });

  it('"someone is with me" in her language ends the intake, in her language', () => {
    const r = feed(started(), reply('లేదు నా భర్త నా పక్కన ఉన్నారు', 'te'), classified('pause'), lines('te', { not_alone: 'సరే. మీరు ఒంటరిగా ఉన్నప్పుడు బటన్ నొక్కండి.', greeting: 'g', open_question: 'o' }));
    expect(ended(r.effects)).toBe('not_alone');
    expect(said(r.effects, 'not_alone')[0].text).toBe('సరే. మీరు ఒంటరిగా ఉన్నప్పుడు బటన్ నొక్కండి.');
  });

  it('a story told straight away in her language is kept, and the lines follow in the background', () => {
    const r = feed(started(), reply(TELUGU_STORY, 'te'), classified('story'));
    expect(r.state.phase).toBe('open');
    expect(r.state.data.utterances).toEqual([TELUGU_STORY]);
    expect(of(r.all, 'translate')).toHaveLength(1);
  });
});

describe('when the translation cannot be had', () => {
  it('says the greeting in English rather than not at all, and marks it as English', () => {
    const r = feed(started(), reply('అర్థం కాలేదు నాకు ఏమీ', 'te'), classified('repeat'), lines('te', {}, ['greeting', 'open_question', 'not_alone']));
    expect(r.state.phase).toBe('greeting');
    const greeting = said(r.effects, 'greeting')[0];
    expect(greeting.text).toBe(GREETING_EN);
    expect(greeting.lang).toBe('en'); // the page speaks it with an English voice, not a Telugu one
  });

  it('a late answer for a language she has left is ignored', () => {
    const r = feed(started(), reply('అర్థం కాలేదు నాకు ఏమీ', 'te'), classified('repeat'));
    const late = feed(r, lines('kn', { greeting: 'ಕನ್ನಡ' }));
    expect(late.state.phase).toBe('translating');
    expect(late.effects).toEqual([]);
  });

  it('the rest of the lines arriving does not end the wait for the one she needs', () => {
    const r = feed(started(), reply('అర్థం కాలేదు నాకు ఏమీ', 'te'), classified('repeat'));
    const rest = feed(r, lines('te', { sent: 'పంపాను' }));
    expect(rest.state.phase).toBe('translating');
    expect(rest.state.extra.sent).toBe('పంపాను'); // but it is kept
  });
});

describe('an answer that cannot be understood never lets the conversation go on', () => {
  it('without a model, asks again, and stops after two tries', () => {
    let r = started(false);
    r = feed(r, reply('mmm'));
    expect(said(r.effects, 'greeting')).toHaveLength(1);
    expect(r.state.phase).toBe('greeting');
    r = feed(r, reply('hmm achha'));
    expect(said(r.effects, 'greeting')).toHaveLength(1);
    r = feed(r, reply('kya'));
    expect(ended(r.effects)).toBe('not_alone');
  });

  it('with a model, a reply the rules cannot read is asked of the model, even in Hindi', () => {
    const r = feed(started(), reply('mujhe samajh nahi aaya'));
    expect(of(r.effects, 'classify')[0]).toMatchObject({ kind: 'greeting', lang: 'hi' });
    expect(r.state.data.utterances).toEqual([]); // not kept as a complaint
    expect(said(feed(r, classified('repeat')).effects, 'greeting')).toHaveLength(1);
  });

  it('with a model that cannot be reached, it asks again rather than going on', () => {
    const r = feed(started(), reply('mere pet mein bahut zor se kuch ho raha hai kal raat se'), classified(null));
    expect(r.state.data.utterances).toEqual([]);
    expect(said(r.effects, 'greeting')).toHaveLength(1);
  });

  it('a route that is not one of the allowed ones is also asked again', () => {
    const r = feed(started(), reply('mujhe samajh nahi aaya'), classified('something else'));
    expect(said(r.effects, 'greeting')).toHaveLength(1);
  });

  it('the four languages the rules know are not sent to the model when the rules are sure', () => {
    for (const yes of ['haan', 'nahi koi nahi hai', 'No, I am alone']) {
      const r = feed(started(), reply(yes));
      expect(of(r.effects, 'classify'), yes).toHaveLength(0);
    }
  });
});

describe('going on in a language the app has no lines of its own for', () => {
  /** Telugu, the model on, in the open question with the lines already here. */
  function inTelugu(): Run {
    return feed(
      started(),
      reply(TELUGU_YES, 'te'),
      classified('proceed'),
      lines('te', { open_question: 'చెప్పండి', greeting: 'g', not_alone: 'n' }),
      lines('te', { anything_else: 'ఇంకేమైనా?', followup_intro: 'మీకు ఇష్టమైతేనే చెప్పండి.', ask_C2: 'ఇది ఎప్పటి నుండి ఉంది?', ask_C3: 'ఎంత ఇబ్బందిగా ఉంది?', followup_associated: 'దీనితో పాటు ఏమి జరుగుతుంది?', followup_health: 'మీ ఆరోగ్యం గురించి చెప్పండి.', regather: 'ఇంకా చెప్పాలా?', summary_intro: 'డాక్టర్‌కు ఇది చెబుతాను:', summary_outro: 'పంపమంటారా?', what_change: 'ఏమి మార్చాలి?', sent: 'పంపాను.' }),
    );
  }

  /** Her story, then "that is all" to the follow-up and to "anything more?": the model is about to read it. */
  function atSummarising(): Run {
    let r = turn(inTelugu(), TELUGU_STORY, 'answer');
    r = feed(turn(r, 'సరిపోయింది', 'done'), understood()); // finished: the model reads it, the follow-up is asked
    r = turn(r, 'వద్దు', 'done'); // nothing for it: "anything more?"
    return turn(r, 'అంతే', 'done'); // nothing more
  }

  it('asks the model what a short reply meant, because the rules know no Telugu words', () => {
    const r = turn(inTelugu(), TELUGU_STORY, 'answer');
    expect(r.state.phase).toBe('open');
    const done = feed(r, reply('సరిపోయింది', 'te'));
    expect(of(done.effects, 'classify')[0]).toMatchObject({ kind: 'answer', lang: 'te', text: 'సరిపోయింది' });
    expect(done.state.phase).toBe('understanding');
    const reading = feed(done, classified('done'));
    expect(reading.state.phase).toBe('reading'); // the model reads her story first
    expect(of(reading.effects, 'understand')[0]).toMatchObject({ lang: 'te' });
    const next = feed(reading, understood());
    expect(next.state.phase).toBe('invite'); // then the follow-up
  });

  it('the follow-up question is in her language once its lines have come', () => {
    const r = feed(turn(turn(inTelugu(), TELUGU_STORY, 'answer'), 'సరిపోయింది', 'done'), understood());
    const q = said(r.effects, 'followup')[0];
    expect(q.text.startsWith('మీకు ఇష్టమైతేనే చెప్పండి.')).toBe(true); // the intro, then the question for the group
    expect(q.text).toMatch(/దీనితో పాటు|ఇది ఎప్పటి నుండి/);
    expect(q.lang).toBeUndefined(); // spoken in her language, not English
  });

  it('a long reply is her telling it: the model is not asked', () => {
    const long = 'నాకు మూడు రోజులుగా జ్వరం మరియు కడుపు నొప్పి ఉంది మరియు చాలా నీరసంగా కూడా ఉంది';
    const r = feed(inTelugu(), reply(long, 'te'));
    expect(of(r.effects, 'classify')).toHaveLength(0);
    expect(r.state.data.utterances).toEqual([long]);
  });

  it('a model that cannot be reached leaves the rules to read it as well as they can', () => {
    const r = turn(turn(inTelugu(), TELUGU_STORY, 'answer'), 'ఇంకా', null);
    expect(r.state.phase).toBe('open');
    expect(r.state.data.utterances.length).toBeGreaterThan(0);
  });

  it('reads the summary back in her language: the English one, translated', () => {
    // She finishes, the model reads her words, then the summary is translated for her.
    let r = atSummarising();
    expect(r.state.phase).toBe('summarising');
    const enrich = of(r.effects, 'enrich')[0];
    expect(enrich.lang).toBe('te'); // the model is told her language
    r = feed(r, { type: 'enriched', result: null });
    expect(r.state.phase).toBe('translating');
    const asked = of(r.effects, 'translate')[0];
    expect(asked).toMatchObject({ lang: 'te', fixed: false, rest: [] });
    expect(asked.items[0].key).toBe('summary');
    const english = asked.items[0].text;
    expect(english).not.toBe('');

    r = feed(r, lines('te', { summary: 'మూడు రోజులుగా జ్వరం, కడుపు నొప్పి.' }));
    expect(r.state.phase).toBe('readback');
    expect(said(r.effects, 'summary')[0]).toMatchObject({ text: 'మూడు రోజులుగా జ్వరం, కడుపు నొప్పి.', en: english });
    expect(said(r.effects, 'summary')[0].lang).toBeUndefined();

    // "Yes, send it": the model says so, and what goes to the server names her language.
    r = turn(r, 'సరే పంపండి', 'yes');
    const approve = of(r.effects, 'approve')[0];
    expect(approve.brief.language_spoken).toContain('Telugu');
    expect(approve.brief.summary_patient).toBe('మూడు రోజులుగా జ్వరం, కడుపు నొప్పి.');
    expect(approve.brief.summary_en).toBe(english); // the doctor reads English
  });

  it('a summary that could not be translated is read in English, marked as English', () => {
    let r = atSummarising();
    r = feed(r, { type: 'enriched', result: null }, lines('te', {}, ['summary']));
    expect(r.state.phase).toBe('readback');
    const summary = said(r.effects, 'summary')[0];
    expect(summary.lang).toBe('en');
    expect(summary.text).toBe(summary.en);
  });

  it('a change at the read-back means the summary is translated again', () => {
    let r = atSummarising();
    r = feed(r, { type: 'enriched', result: null }, lines('te', { summary: 'పాత సారాంశం' }));
    expect(r.state.data.patientText).toBe('పాత సారాంశం');
    r = turn(r, 'కాదు', 'no');
    expect(r.state.phase).toBe('edit');
    r = turn(r, 'రెండు నెలలుగా ఉంది', 'correction');
    expect(r.state.data.patientText).toBeUndefined(); // the old translation is no longer hers
    expect(['summarising', 'translating']).toContain(r.state.phase); // re-read, then re-translated
  });

  it('"yes" spoken over the summary is not consent', () => {
    let r = atSummarising();
    r = feed(r, { type: 'enriched', result: null }, lines('te', { summary: 'సారాంశం' }));
    r = feed(r, { type: 'utterance', text: 'సరే', interrupted: true }, classified('yes'));
    expect(of(r.effects, 'approve')).toHaveLength(0);
    expect(r.state.phase).toBe('readback');
  });

  it('a language she moves to later is translated in the background, without stopping the conversation', () => {
    // In Hindi, in the open question, she carries on in Telugu.
    let r = started();
    r = feed(r, reply('haan'));
    expect(r.state.phase).toBe('open');
    r = feed(r, reply(TELUGU_STORY, 'te'));
    expect(r.state.spoken).toBe('te');
    const asked = of(r.effects, 'translate');
    expect(asked).toHaveLength(1);
    expect(r.effects[0].type).toBe('translate'); // first, so it starts at once
    expect(of(r.effects, 'classify')).toHaveLength(1); // from now on the model reads her short replies
    r = feed(r, classified('answer'));
    expect(r.state.phase).toBe('open'); // and the conversation was not stopped
    expect(r.state.data.utterances).toEqual([TELUGU_STORY]);
  });
});

describe('the four languages with hand-written lines are untouched', () => {
  it('Tamil needs no translation and no model for a plain yes', () => {
    const r = feed(started(), reply('ஆமா', 'ta'));
    expect(of(r.effects, 'classify')).toHaveLength(0);
    expect(of(r.effects, 'translate')).toHaveLength(0);
    expect(r.state.spoken).toBe('ta');
    expect(said(r.effects, 'open_question')[0].text).toBe(script.lines.open_question.ta);
  });

  it('without a key, the language still follows her, from her words', () => {
    const r = feed(started(false), reply('எனக்கு அரிப்பு இருக்கு', 'ta'));
    expect(r.state.spoken).toBe('ta');
    expect(of(r.all, 'translate')).toHaveLength(0);
  });
});
