// What she said in any language, read through its English, and through the model's ids.
import { describe, expect, it } from 'vitest';
import { cleanAiResult } from './ai';
import { buildFollowUp } from './invitation';
import { type Effect, type Event, initialState, step } from './machine';
import { buildBrief, derive, emptyIntake } from './summary';

const TELUGU = 'నాకు మూడు రోజులుగా జ్వరం మరియు కడుపు నొప్పి ఉంది, చాలా తీవ్రంగా ఉంది';
const ENGLISH = 'I have had fever and stomach pain for three days, it is very severe';

const intake = (utterance: string, english?: string) => {
  const d = emptyIntake('hi');
  d.utterances.push(utterance);
  if (english) d.english = [english];
  return d;
};

describe('her words read through their English', () => {
  it('reads nothing from Telugu alone, and fever, pain, three days and how bad from its English', () => {
    const alone = buildBrief(intake(TELUGU), 'a');
    expect(alone.terms).toEqual([]);
    const brief = buildBrief(intake(TELUGU, ENGLISH), 'a');
    expect(brief.terms.map((t) => t.clinical_term)).toEqual(expect.arrayContaining(['fever', 'abdominal pain']));
    const status = (id: string) => brief.coverage.find((c) => c.item_id === id);
    // Read only through a translation, so the doctor sees them marked and confirms.
    expect(status('C2')?.answer).toBe('3 days (AI)');
    expect(status('C3')?.answer).toBe('Severe (AI)');
  });

  it('marks what was read through a translation for the doctor to confirm, in the English words that matched', () => {
    const fever = buildBrief(intake(TELUGU, ENGLISH), 'a').terms.find((t) => t.clinical_term === 'fever');
    expect(fever).toMatchObject({ confidence: 'Low', source: 'model', her_phrase: 'fever' });
  });

  it('keeps translated findings for confirmation without independently raising urgency', () => {
    const brief = buildBrief(intake('నేను చాలా రక్తస్రావం మరియు మూర్ఛపోయాను', 'I am bleeding heavily and I fainted'), 'a');
    expect(brief.urgent_flag).toBe(false);
    expect(brief.terms.some(t => t.clinical_term === 'heavy bleeding')).toBe(true);
  });

  it('keeps her own words first: Hindi the rules read is not overridden by a translation', () => {
    const d = intake('teen hafte se neeche safed paani aa raha hai', 'it has been going on for three months');
    expect(derive(d).terms.map((t) => t.id)).toEqual(['discharge']);
    expect(derive(d).duration).toEqual({ n: '3', unit: 'week' }); // her own "teen hafte", not the translation's months
  });

  it('adds English wording to what the rules know: the common ones', () => {
    for (const [english, term] of [['I keep vomiting', 'nausea or vomiting'], ['I have back pain', 'lower back pain'], ['I passed out yesterday', 'fainting'], ['burning when passing urine', 'burning while passing urine']] as const) {
      expect(derive(intake('x', english)).terms.map((t) => t.clinical_term), english).toContain(term);
    }
  });
});

describe('what the model read before the follow-up', () => {
  const read = (u: { modules?: string[]; covered?: string[]; flags?: string[] }) => ({ ...intake(TELUGU), understood: { modules: [], covered: [], flags: [], ...u } });

  it('a complaint it names brings in the topics for it', () => {
    const none = derive(intake(TELUGU));
    expect(none.modules.has('fever')).toBe(false);
    expect(derive(read({ modules: ['fever'] })).modules.has('fever')).toBe(true);
  });

  it('a topic it says she answered is not asked again', () => {
    const covered = buildBrief(read({ covered: ['C2', 'C3'] }), 'a').coverage;
    expect(buildFollowUp(covered, 'hi', [])?.itemIds).not.toContain('C2');
    expect(buildFollowUp(covered, 'hi', [])?.itemIds).not.toContain('C3');
    expect(covered.find((c) => c.item_id === 'C2')?.answer).toContain('not understood'); // until the read-back fills it
  });

  it('ignores a model-only flag and an unknown topic ID', () => {
    expect(buildBrief(read({ flags: ['fainting'] }), 'a').urgent_flag).toBe(false);
    expect(buildBrief(read({ covered: ['ZZ9'] }), 'a').coverage.some((c) => c.item_id === 'ZZ9')).toBe(false);
  });
});

describe('the model\'s own answers, checked against the English', () => {
  // A correct reading of the Telugu: fever and stomach pain, for three days, very bad.
  const raw = {
    symptoms: [{ clinical_term: 'fever', quote: 'జ్వరం', her_phrase: 'jvaram', say: '', location: '', location_quote: '', since_quote: 'మూడు రోజులుగా', severity_quote: 'చాలా తీవ్రంగా ఉంది' }],
    slots: { F1: { quote: 'మూడు రోజులుగా జ్వరం', answer: '3 days', say: '' } },
  };

  it('is thrown away by the Hindi and English word lists without the English (as before)', () => {
    const r = cleanAiResult(raw, [TELUGU], 'hi');
    expect(r.symptoms[0].since).toBeUndefined();
    expect(r.symptoms[0].severity).toBeUndefined();
    expect(r.slots).toEqual({});
  });

  it('keeps the duration, the severity and the topic when the English supports them', () => {
    const r = cleanAiResult(raw, [TELUGU], 'hi', [ENGLISH]);
    expect(r.symptoms[0].since).toEqual({ n: '3', unit: 'day' });
    expect(r.symptoms[0].severity).toBe('Severe');
    expect(r.slots.F1?.answer).toBe('3 days');
  });

  it('still drops a claim the English does not support', () => {
    const r = cleanAiResult(raw, [TELUGU], 'hi', ['I have a fever']);
    expect(r.symptoms[0].since).toBeUndefined();
    expect(r.symptoms[0].severity).toBeUndefined();
  });

  it('does not guess a duration when the English gives two', () => {
    const r = cleanAiResult(raw, [TELUGU], 'hi', ['I have fever for three days and pain for two weeks']);
    expect(r.symptoms[0].since).toBeUndefined();
  });
});

describe('the machine asks for the English, and for the model\'s reading', () => {
  const of = <T extends Effect['type']>(effects: Effect[], type: T) => effects.filter((e): e is Extract<Effect, { type: T }> => e.type === type);
  const open = (lang: string, ai = true) => {
    let s = initialState('hi', 'a', ai);
    s = step(s, { type: 'tap' }).state;
    s = step(s, { type: 'status', status: { status: 'none' } }).state;
    return step(s, { type: 'utterance', text: 'haan' }).state;
  };
  /** She says it; in a language the rules do not know, the model is asked what she meant, and says it is an answer. */
  const said = (s: ReturnType<typeof open>, text: string, lang?: string) => {
    const r = step(s, { type: 'utterance', text, ...(lang ? { lang } : {}) });
    if (r.state.phase !== 'understanding') return r;
    const c = step(r.state, { type: 'classified', intent: 'answer' });
    return { state: c.state, effects: [...r.effects, ...c.effects] };
  };

  it('translates what she says in another language, in the background', () => {
    const r = said(open('hi'), TELUGU, 'te');
    expect(of(r.effects, 'toEnglish')).toEqual([{ type: 'toEnglish', index: 0, text: TELUGU, lang: 'te' }]);
  });

  it('does not translate Hindi the rules can read, but does when they read nothing', () => {
    expect(of(said(open('hi'), 'teen hafte se khujli hai').effects, 'toEnglish')).toHaveLength(0);
    expect(of(said(open('hi'), 'mera sar bhari sa lagta hai bahut').effects, 'toEnglish')).toHaveLength(1);
  });

  it('never translates without a key', () => {
    expect(of(said(open('hi', false), TELUGU, 'te').effects, 'toEnglish')).toHaveLength(0);
  });

  it('keeps the English when it comes, and ignores one for words she has since added to', () => {
    const r = said(open('hi'), TELUGU, 'te');
    const got = step(r.state, { type: 'english', index: 0, source: TELUGU, text: ENGLISH });
    expect(got.state.data.english?.[0]).toBe(ENGLISH);
    const stale = step(r.state, { type: 'english', index: 0, source: 'something older', text: 'x' });
    expect(stale.state.data.english?.[0]).toBe('');
  });

  it('reads her story before the follow-up, once, and carries on if the reading fails', () => {
    const story = said(open('hi'), 'teen hafte se neeche safed paani aa raha hai').state;
    const done = step(story, { type: 'utterance', text: 'bas' });
    expect(done.state.phase).toBe('reading');
    expect(of(done.effects, 'understand')[0]).toMatchObject({ lang: 'hi', utterances: ['teen hafte se neeche safed paani aa raha hai'] });
    expect(step(done.state, { type: 'utterance', text: 'haan' }).effects).toEqual([]); // she is not heard while it reads
    const next = step(done.state, { type: 'understood', result: { modules: [], covered: [], flags: [] } });
    expect(next.state.phase).toBe('invite');
    expect(next.state.data.understood).toEqual({ modules: [], covered: [], flags: [] });
    expect(step(done.state, { type: 'understood', result: null }).state.phase).toBe('invite');
  });

  it('does not ask the model without a key', () => {
    const story = said(open('hi', false), 'teen hafte se neeche safed paani aa raha hai').state;
    expect(step(story, { type: 'utterance', text: 'bas' }).state.phase).toBe('invite');
  });
});

describe('the model\'s own reading of how long, when nothing can confirm it', () => {
  const fever = { clinical_term: 'fever', quote: 'జ్వరం', her_phrase: 'jvaram', say: '', location: '', location_quote: '', since_quote: 'మూడు రోజులుగా', since_n: '3', since_unit: 'day', severity_quote: 'చాలా తీవ్రంగా ఉంది' };
  const briefOf = (symptom: Record<string, string>, english?: string) => {
    const d = intake(TELUGU, english);
    d.ai = cleanAiResult({ symptoms: [symptom], slots: [] }, [TELUGU], 'hi', english ? [english] : []);
    return { brief: buildBrief(d, 'a'), ai: d.ai };
  };

  it('is kept and shown to the doctor as "(AI)", without the English', () => {
    const { brief, ai } = briefOf(fever);
    expect(ai.symptoms[0]).toMatchObject({ since: { n: '3', unit: 'day' }, since_ai: true });
    expect(brief.coverage.find((c) => c.item_id === 'C2')?.answer).toBe('3 days (AI)');
    expect(brief.summary_en).toContain('For 3 days (AI)');
  });

  it('is not the model\'s own reading when the English confirms it (it is still marked: it came through a translation)', () => {
    const { brief, ai } = briefOf(fever, ENGLISH);
    expect(ai.symptoms[0].since_ai).toBeUndefined();
    expect(brief.coverage.find((c) => c.item_id === 'C2')?.answer).toBe('3 days (AI)');
  });

  it('is still not kept for how bad: that stays strict', () => {
    expect(briefOf(fever).ai.symptoms[0].severity).toBeUndefined();
  });

  it('needs her own words for it, and a number and unit it can use', () => {
    for (const bad of [{ since_quote: 'not her words' }, { since_n: 'a few' }, { since_n: '' }, { since_unit: 'fortnight' }, { since_unit: '' }]) {
      expect(briefOf({ ...fever, ...bad }).ai.symptoms[0].since, JSON.stringify(bad)).toBeUndefined();
    }
  });
});

describe('a translation can lose or invent a symptom', () => {
  // A live check: Tamil "stomach pain for three weeks and a lot of bleeding" came back as "abdominal pain and vomiting".
  const WRONG = 'I have been having abdominal pain and vomiting for the past three weeks';
  const withModel = (modules: string[] | null) => ({ ...intake('தமிழ்', WRONG), understood: modules ? { modules, covered: [], flags: [] } : modules });
  const terms = (d: ReturnType<typeof withModel>) => derive(d).terms.map((t) => t.clinical_term);

  it('without the model\'s reading (it failed, or none yet), the translation is used as it is', () => {
    expect(terms(withModel(null))).toEqual(expect.arrayContaining(['abdominal pain', 'nausea or vomiting']));
    expect(terms({ ...intake('x', WRONG) } as ReturnType<typeof withModel>)).toContain('nausea or vomiting');
  });

  it('with it, a term found only in the English must fit a complaint the model named', () => {
    expect(terms(withModel(['pain']))).toEqual(['abdominal pain']); // vomiting was never named by the model
    expect(terms(withModel(['periods']))).toEqual([]); // neither complaint fits what the model read
  });

  it('keeps her own words either way', () => {
    const own = { ...intake('mujhe teen din se fever hai', WRONG), understood: { modules: ['periods'], covered: [], flags: [] } };
    expect(derive(own).terms.map((t) => t.clinical_term)).toContain('fever');
  });
});
