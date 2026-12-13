import { describe, expect, it } from 'vitest';
import { cleanAiResult } from './ai';
import { extract, isYes, readSeverity } from './extract';
import { type Event, type MachineState, initialState, step } from './machine';
import { buildBrief, emptyIntake } from './summary';

// As Saaras writes mixed speech: Hindi in Hindi letters, English in English.
const SAID = [
  'मुझे तीन दिन से पेट में बहुत दर्द हो रहा है, and I am having some headache, and I cannot sleep for the last three days',
  'I applied a hot water bag',
];
const symptom = (clinical_term: string, quote: string, say: string) => ({ clinical_term, quote, say });
const answer = (id: string, text: string, quote: string, say: string) => ({ [id]: { answer: text, quote, say } });
const record = (slots: object) => ({
  symptoms: [symptom('abdominal pain', 'पेट में बहुत दर्द', 'पेट में दर्द'), symptom('headache', 'headache', 'सिर दर्द'), symptom('insomnia', 'I cannot sleep', 'नींद न आना')],
  slots,
});
const build = (slots: object, lang: 'hi' | 'ta' = 'hi') => {
  const data = { ...emptyIntake(lang), utterances: SAID };
  return buildBrief({ ...data, ai: cleanAiResult(record(slots), SAID, lang) }, 'a');
};
const TREATMENT = answer('C7', 'Hot water bag', 'I applied a hot water bag', 'आपने गरम पानी की थैली से सेंक किया है');

describe('English mixed into Hindi, written in English letters', () => {
  it('reads everything back in Hindi: no English reaches her', () => {
    const b = build(TREATMENT);
    expect(b.summary_patient).toContain('नींद न आने');
    expect(b.summary_patient).toContain('सिर दर्द');
    expect(b.summary_patient).toContain('आपने गरम पानी की थैली से सेंक किया है');
    expect(b.summary_patient).not.toMatch(/[a-z]/i);
    expect(b.summary_en).toContain('insomnia (AI)');
    expect(b.summary_en).toContain('Hot water bag (AI)');
  });

  it('makes a clause the model returns fit before “की तकलीफ़”', () => {
    for (const [say, read] of [['नींद नहीं आ रही', 'नींद न आने'], ['सो नहीं पा रही हूँ', 'सो न पाने'], ['आप सो नहीं पा रही', 'सो न पाने']]) {
      const ai = cleanAiResult({ symptoms: [symptom('insomnia', 'I cannot sleep', say)] }, SAID, 'hi');
      const b = buildBrief({ ...emptyIntake('hi'), utterances: SAID, ai }, 'a');
      expect(b.summary_patient, say).toContain(`${read} की तकलीफ़`);
      expect(b.summary_patient, say).not.toContain(`आप ${read}`);
    }
  });

  it('takes the model’s sentence only in her language, and never one that adds a "not"', () => {
    for (const say of ['You used a hot bag', 'आपने कोई इलाज नहीं लिया']) {
      const r = cleanAiResult(record(answer('C7', 'Hot water bag', 'I applied a hot water bag', say)), SAID, 'hi');
      expect(r.slots.C7?.say, say).toBeUndefined();
    }
  });

  it('answers a Tamil speaker in Tamil, not with the Hindi wording of the phrase list', () => {
    const said = ['எனக்கு 3 நாட்களாக headache இருக்கிறது'];
    const ai = cleanAiResult({ symptoms: [symptom('headache', 'headache', 'தலைவலி')] }, said, 'ta');
    const b = buildBrief({ ...emptyIntake('ta'), utterances: said, ai }, 'a');
    expect(b.summary_patient).toContain('தலைவலி');
    expect(b.summary_patient).not.toMatch(/[ऀ-ॿ]/);
  });

  it('keeps only the name when the model returns the whole sentence around it', () => {
    const r = cleanAiResult({ symptoms: [symptom('insomnia', 'I cannot sleep', 'आपको नींद न आने की तकलीफ़ है')] }, SAID, 'hi');
    expect(r.symptoms[0].say).toBe('नींद न आने');
  });

  it('lists a complaint the model reports with the others, not as an afterthought', () => {
    const b = build({});
    expect(b.summary_en).toBe('For 3 days: abdominal pain (severe), headache and insomnia (AI).');
    expect(b.summary_patient).toContain('पेट में दर्द, सिर दर्द और नींद न आने की तकलीफ़');
    expect(b.summary_patient).not.toContain('साथ में');
  });

  it('keeps the more exact name when the phrase list only knows "pain"', () => {
    const said = ['எனக்கு 3 நாட்களாக வயிற்று வலி இருக்கிறது'];
    const ai = cleanAiResult({ symptoms: [symptom('abdominal pain', 'வயிற்று வலி', 'வயிற்று வலி')] }, said, 'ta');
    const b = buildBrief({ ...emptyIntake('ta'), utterances: said, ai }, 'a');
    expect(b.summary_en).toBe('For 3 days: abdominal pain.');
    expect(b.summary_patient).toContain('வயிற்று வலி');
  });

  it('keeps a length of time said in English with its own complaint', () => {
    const said = ['I have a headache for the last two days and itching for the last two weeks'];
    const timed = (clinical_term: string, quote: string, since_quote: string) => ({ clinical_term, quote, since_quote });
    const r = cleanAiResult({ symptoms: [timed('headache', 'headache', 'last two days'), timed('itching', 'itching', 'last two weeks')] }, said);
    expect(r.symptoms.map((s) => s.since)).toEqual([{ n: '2', unit: 'day' }, { n: '2', unit: 'week' }]);
  });

  it('hears how long and how bad in English', () => {
    expect(extract('headache for the last three days').duration).toEqual({ n: '3', unit: 'day' });
    expect(readSeverity('a very bad headache')).toBe('Severe');
  });

  it('understands English for yes and for being done', () => {
    for (const text of ['Yeah, send it', 'yes please', 'Go ahead']) expect(isYes(text), text).toBe(true);
    let state: MachineState = initialState('hi', 'a');
    const say = (e: Event) => (state = step(state, e).state);
    for (const e of [{ type: 'tap' }, { type: 'status', status: { status: 'none' } }] as Event[]) say(e);
    for (const text of ['haan', 'teen din se pet mein dard hai', 'bas']) say({ type: 'utterance', text });
    say({ type: 'utterance', text: "That's all, you can proceed." });
    expect(state.phase).toBe('regather');
    expect(state.data.utterances).toHaveLength(1);
  });
});

describe('English puts "no" before the word', () => {
  const negated = (text: string) => extract(text, ['discharge']).terms.map((t) => t.negated);

  it('hears "there is no bad smell" and "no pain" as absent', () => {
    for (const text of ['पानी पीला सा है, and there is no bad smell', 'I have no pain', 'without any itching']) expect(negated(text), text).toContain(true);
    const b = buildBrief({ ...emptyIntake('hi'), utterances: ['safed paani aa raha hai', 'and there is no bad smell'] }, 'a');
    expect(b.summary_en).toContain('No foul smell');
    expect(b.summary_patient).not.toContain('बदबू भी है');
  });

  it('still hears a complaint after a "no" that answers something else', () => {
    for (const text of ['no, I have pain', 'nahi mujhe dard hai', 'I have a bad smell', 'pain is there']) expect(negated(text), text).not.toContain(true);
  });
});

