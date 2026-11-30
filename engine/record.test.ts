import { describe, expect, it } from 'vitest';
import { cleanAiResult } from './ai';
import { extract } from './extract';
import { buildBrief, emptyIntake } from './summary';

// A tester's conversation: the open answer, "I don't know" to colour and smell, then the colour.
const SAID = [
  'मुझे 3 दिन से पेट में बहुत दर्द हो रहा है और नीचे भी सफेद पानी भी आ रहा है',
  'पता नहीं',
  'पानी सफेद रंग का ही है नीचे',
];
const intake = { ...emptyIntake('hi'), utterances: SAID, answers: [{ index: 1, itemIds: ['D1', 'D2'] }] };
const row = (brief: ReturnType<typeof buildBrief>, id: string) => brief.coverage.find((c) => c.item_id === id);

// What a model reply looks like, including a place borrowed from the wrong sentence.
const symptom = (clinical_term: string, quote: string, more: Record<string, string> = {}) => ({
  clinical_term, quote, her_phrase: '', location: '', location_quote: '', since_quote: '', severity_quote: '', ...more,
});
const REPLY = {
  symptoms: [
    symptom('abdominal pain', 'पेट में बहुत दर्द', { location: 'abdomen', location_quote: 'पेट में', since_quote: '3 दिन से', severity_quote: 'बहुत दर्द' }),
    symptom('vaginal discharge', 'सफेद पानी'),
  ],
  slots: {},
};

describe('without a key', () => {
  const brief = buildBrief(intake, 'a');

  it('reads a pain phrase with "बहुत" inside it, and still hears how bad', () => {
    const ex = extract(SAID[0]);
    expect(ex.terms.map((t) => t.id)).toContain('abdominal_pain');
    expect(ex.severity).toBe('Severe');
    expect(brief.summary_en).toBe('For 3 days: abdominal pain and vaginal discharge, severe. Discharge is white.');
  });

  it('keeps "I do not know" for a topic even when another topic asked with it is answered later', () => {
    expect(row(brief, 'D2')?.status).toBe('did_not_share');
    expect(row(brief, 'D1')?.answer).toBe('White');
  });

  it('does not read the white colour back a second time', () => {
    expect(brief.summary_patient).toBe('आपको तीन दिन से पेट में दर्द और नीचे सफ़ेद पानी की तकलीफ़ है, तकलीफ़ बहुत ज़्यादा है।');
  });
});

describe('with the record from the model', () => {
  const brief = buildBrief({ ...intake, ai: cleanAiResult(REPLY, SAID) }, 'a');

  it('says each symptom once, with how bad on the one it belongs to', () => {
    expect(brief.summary_en).toBe('For 3 days: abdominal pain (severe) and vaginal discharge. Discharge is white.');
    expect(brief.summary_patient).toBe('आपको तीन दिन से पेट में दर्द और नीचे सफ़ेद पानी की तकलीफ़ है। पेट में दर्द बहुत ज़्यादा है।');
    expect(brief.terms.map((t) => t.clinical_term)).toEqual(['abdominal pain', 'vaginal discharge']);
  });

  it('fills "Where" from the pain, marked as from the model', () => {
    expect(row(brief, 'C4')?.answer).toBe('Abdomen (AI)');
  });

  it('refuses a place, time or severity taken from the words about another symptom', () => {
    const wrong = { symptoms: [symptom('abdominal pain', 'पेट में बहुत दर्द', { location: 'genital', location_quote: 'नीचे' }), symptom('vaginal discharge', 'सफेद पानी', { severity_quote: 'बहुत दर्द', since_quote: '3 दिन से' })] };
    const [pain, discharge] = cleanAiResult(wrong, SAID).symptoms;
    expect(pain.location).toBeUndefined();
    expect(discharge.severity).toBeUndefined();
    expect(discharge.since).toBeUndefined();
  });

  it('accepts a place she gave in an answer that names no symptom', () => {
    const said = ['kai din se dard hai', 'kamar ke paas'];
    const r = cleanAiResult({ symptoms: [symptom('pain', 'dard', { location: 'lower back', location_quote: 'kamar ke paas' })] }, said);
    expect(r.symptoms[0].location).toBe('lower back');
  });

  it('says different lengths of time symptom by symptom', () => {
    const said = ['teen din se pet mein dard hai', 'do hafte se safed paani hai'];
    const reply = { symptoms: [symptom('abdominal pain', 'pet mein dard', { since_quote: 'teen din se' }), symptom('vaginal discharge', 'safed paani', { since_quote: 'do hafte se' })] };
    const b = buildBrief({ ...emptyIntake('hi'), utterances: said, ai: cleanAiResult(reply, said) }, 'a');
    expect(b.summary_en).toBe('Abdominal pain (3 days) and vaginal discharge (2 weeks).');
    expect(b.summary_patient).toBe('आपको तीन दिन से पेट में दर्द और दो हफ़्ते से नीचे सफ़ेद पानी की तकलीफ़ है।');
    expect(row(b, 'C2')?.answer).toBe('Abdominal pain: 3 days; vaginal discharge: 2 weeks (AI)');
  });

  it('adds a complaint the phrase list does not know, once, in her words', () => {
    const said = ['teen din se pet mein dard hai, raat ko neend nahi aati'];
    const reply = { symptoms: [symptom('abdominal pain', 'pet mein dard'), symptom('difficulty sleeping', 'raat ko neend nahi aati', { her_phrase: 'neend nahi aati' })] };
    const b = buildBrief({ ...emptyIntake('hi'), utterances: said, ai: cleanAiResult(reply, said) }, 'a');
    expect(b.summary_en).toBe('For 3 days: abdominal pain and difficulty sleeping (AI).');
    expect(b.summary_patient).toBe('आपको तीन दिन से पेट में दर्द की तकलीफ़ है। आपने कहा: raat ko neend nahi aati।');
    expect(row(b, 'C1')?.answer).toBe('Abdominal pain, difficulty sleeping (AI)');
  });

  it('names where a bare pain is, and reads those words back to her', () => {
    const said = ['do hafte se kamar ke neeche bahut dard hai'];
    const reply = { symptoms: [symptom('lower back pain', 'kamar ke neeche bahut dard', { location: 'lower back', location_quote: 'kamar ke neeche', severity_quote: 'bahut' })] };
    const b = buildBrief({ ...emptyIntake('hi'), utterances: said, ai: cleanAiResult(reply, said) }, 'a');
    expect(b.summary_en).toBe('For 2 weeks: pain in the lower back, severe.');
    expect(b.summary_patient).toBe('आपको दो हफ़्ते से kamar ke neeche bahut dard की तकलीफ़ है।');
  });

  it('reads back a place she gave in a later answer', () => {
    const said = ['kai din se dard hai', 'kamar ke paas'];
    const reply = { symptoms: [symptom('pain', 'dard', { location: 'lower back', location_quote: 'kamar ke paas' })] };
    const b = buildBrief({ ...emptyIntake('hi'), utterances: said, ai: cleanAiResult(reply, said) }, 'a');
    expect(b.summary_en).toBe('For many days: pain in the lower back.');
    expect(b.summary_patient).toContain('आपने कहा: kamar ke paas');
  });

  it('drops an answer that only repeats the topic', () => {
    const r = cleanAiResult({ slots: { C7: { answer: 'Treatment tried', quote: 'sek kiya tha' } } }, ['sek kiya tha']);
    expect(r.slots).toEqual({});
  });

  it('drops a topic answer that only says the complaint again', () => {
    const reply = { ...REPLY, slots: { P1: { answer: 'abdominal pain', quote: 'पेट में बहुत दर्द' } } };
    const b = buildBrief({ ...intake, ai: cleanAiResult(reply, SAID) }, 'a');
    expect(b.summary_en).not.toContain('Type of pain');
    expect(b.summary_patient).not.toContain('आपने कहा');
  });

  it('does not say "bahut" twice when her words already say it', () => {
    const said = ['do hafte se kamar ke neeche bahut dard hai aur neend nahi aati'];
    const reply = { symptoms: [symptom('lower back pain', 'kamar ke neeche bahut dard', { location: 'lower back', location_quote: 'kamar ke neeche', severity_quote: 'bahut' }), symptom('insomnia', 'neend nahi aati')] };
    const b = buildBrief({ ...emptyIntake('hi'), utterances: said, ai: cleanAiResult(reply, said) }, 'a');
    expect(b.summary_en).toBe('For 2 weeks: pain in the lower back (severe) and insomnia (AI).');
    expect(b.summary_patient).toBe('आपको दो हफ़्ते से kamar ke neeche bahut dard की तकलीफ़ है। आपने कहा: neend nahi aati।');
  });

  it('hears how bad from the words naming the complaint, even if the model does not point to them', () => {
    const forgot = { symptoms: [symptom('abdominal pain', 'पेट में बहुत दर्द'), symptom('vaginal discharge', 'सफेद पानी')] };
    const b = buildBrief({ ...intake, ai: cleanAiResult(forgot, SAID) }, 'a');
    expect(b.summary_en).toBe('For 3 days: abdominal pain (severe) and vaginal discharge. Discharge is white.');
  });

  it('never reports a fever, or another topic, from how long a different complaint has lasted', () => {
    const said = ['teen hafte se safed paani aa raha hai'];
    const symptoms = [symptom('vaginal discharge', 'safed paani', { since_quote: 'teen hafte se' })];
    const answer = { answer: '3 weeks', quote: 'teen hafte se' };
    expect(cleanAiResult({ symptoms, slots: { F1: answer, B7: answer } }, said).slots).toEqual({});
    expect(cleanAiResult({ slots: { F1: answer } }, said).slots).toEqual({});
    expect(Object.keys(cleanAiResult({ slots: { F1: { answer: '3 days', quote: 'teen din se bukhar' } } }, ['teen din se bukhar hai']).slots)).toEqual(['F1']);
  });

  it('does not take "at night" as how long', () => {
    const said = ['teen hafte se safed paani hai, aur raat ko neend nahi aati'];
    const reply = { symptoms: [symptom('insomnia', 'neend nahi aati', { since_quote: 'raat ko' })] };
    expect(cleanAiResult(reply, said).symptoms[0].since_said).toBeUndefined();
  });

  it('keeps a symptom the model left out', () => {
    const b = buildBrief({ ...intake, ai: cleanAiResult({ symptoms: [REPLY.symptoms[0]] }, SAID) }, 'a');
    expect(b.summary_en).toContain('vaginal discharge');
  });
});

describe('two lengths of time', () => {
  const said = ['महीने भर से सर भारी भारी रहता है और तीन दिन से उल्टी जैसा लगता है'];
  const heard = { ...emptyIntake('hi'), utterances: said };
  const reply = (headacheSince: string, words = said) =>
    cleanAiResult(
      { symptoms: [symptom('headache', 'सर भारी भारी रहता है', { since_quote: headacheSince }), symptom('nausea or vomiting', 'उल्टी जैसा', { since_quote: 'तीन दिन से' })] },
      words,
    );

  it('reads "a whole month" or "a whole week", but not "all day"', () => {
    expect(extract('महीने भर से सर भारी है').duration).toEqual({ n: '1', unit: 'month' });
    expect(extract('hafte bhar se dard hai').duration).toEqual({ n: '1', unit: 'week' });
    expect(extract('din bhar dard rehta hai').duration).toBeUndefined();
  });

  it('gives each complaint its own, and says no complaint twice', () => {
    const b = buildBrief({ ...heard, ai: reply('महीने भर से') }, 'a');
    expect(b.summary_en).toBe('Nausea or vomiting (3 days) and headache (1 month) (AI).');
    expect(b.summary_patient).toContain('आपने कहा: महीने भर से सर भारी भारी रहता है');
    expect(row(b, 'C2')?.answer).toBe('Nausea or vomiting: 3 days; headache: 1 month (AI)');
  });

  it('never lends a length of time to a complaint whose own words the rules cannot read', () => {
    const words = ['pichli diwali se सर भारी भारी रहता है और तीन दिन से उल्टी जैसा लगता है'];
    const b = buildBrief({ ...heard, utterances: words, ai: reply('pichli diwali se', words) }, 'a');
    expect(b.summary_en).toBe('Nausea or vomiting (3 days) and headache (AI).');
    expect(b.summary_patient).toContain('pichli diwali se सर भारी भारी रहता है');
  });

  it('does not add "Also" for the only complaint, which the first sentence already names', () => {
    const b = buildBrief({ ...emptyIntake('hi'), utterances: ['तीन दिन से उल्टी जैसा लगता है'] }, 'a');
    expect(b.summary_en).toBe('For 3 days: nausea or vomiting.');
    expect(b.summary_patient.match(/उल्टी/g)).toHaveLength(1);
  });
});

describe('lengths of time as the speech service writes them', () => {
  it('reads Tamil and Marathi "for 3 days" written as one word', () => {
    for (const said of ['எனக்கு 3 நாட்களாக வயிற்று வலி இருக்கிறது.', 'मला 3 दिवसांपासून पोटात खूप त्रास आहे।']) expect(extract(said).duration).toEqual({ n: '3', unit: 'day' });
  });
});

