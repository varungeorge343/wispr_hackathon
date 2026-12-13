import { describe, expect, it } from 'vitest';
import { initialState, step, type Phase } from './machine';
import { applyEdit, buildBrief, emptyIntake } from './summary';
import { cleanAiResult } from './ai';
import { extract } from './extract';

const data = (...utterances: string[]) => ({ ...emptyIntake('hi'), utterances });
const state = (phase: Phase) => ({ ...initialState('hi', 'apt-sunita'), phase, data: data('itching') });
const hear = (text: string) => ({ type: 'utterance' as const, text });

describe('intake boundaries', () => {
  it.each(['ji', 'I am alone', 'send it?', 'अकेली हूँ'])('clarifies %s at the send question', text => {
    expect(step(state('readback'), hear(text)).effects.map(e => e.type === 'say' ? e.key : e.type)).toEqual(['summary_outro', 'listen']);
  });
  it.each(['my husband just walked in and I have itching', 'I have itching but my husband just walked in'])('holds before collecting %s', text => {
    const r = step({ ...state('open'), ai: true }, hear(text));
    expect(r.state.paused).toBe(true);
    expect(r.effects).toEqual([{ type: 'stop' }]);
    expect(r.state.data.utterances).toEqual(['itching']);
  });
  it.each(['My daughter fainted', 'In the film I passed out', 'If I faint tomorrow', 'I do not have a severe fever'])('excludes %s from positive findings', text => {
    const b = buildBrief(data(text), 'a');
    expect(b.terms).toEqual([]);
    expect(b.urgent_flag).toBe(false);
  });
  it.each(['எனக்கு அதிக காய்ச்சல்', 'খুব বেশি জ্বর হয়েছে', 'मला जास्त ताप आहे'])('recognizes affirmed fever in %s', text => {
    expect(extract(text).flags).toContain('high_fever');
  });
  it('removes an everyday name and retains independent urgency', () => {
    const b = buildBrief(applyEdit(data('I passed out and had a high fever'), 'remove fever').data, 'a');
    expect(JSON.stringify(b)).not.toMatch(/high fever/i);
    expect(b.urgent_reason).toBe('fainting');
  });
  it('withholds a clinical label attached to an unrelated quote', () => {
    expect(cleanAiResult({ symptoms: [{ clinical_term: 'seizure', quote: 'paper lantern' }] }, ['paper lantern']).symptoms).toEqual([]);
  });
  it('keeps duration with each complaint in either order', () => {
    for (const text of ['mild headache since yesterday and severe itching for two weeks', 'severe itching for two weeks and mild headache since yesterday']) {
      const b = buildBrief(data(text), 'a');
      expect(b.summary_en).toMatch(/itching \(severe, 2 weeks\)/i);
      expect(b.summary_en).toMatch(/headache \(mild, since yesterday\)/i);
    }
  });
});

describe('affirmed patient red flags and context controls', () => {
  const profiles = [
    { third: 'My mother has', maybe: 'what if I have', denied: 'I do not have', facts: ['heavy bleeding','fainting','bleeding and dizziness','pregnancy and abdominal pain','pregnancy and bleeding','severe fever'] },
    { third: 'meri behen ko', maybe: 'agar', denied: '', facts: ['bahut khoon','behoshi','khoon aur chakkar','pregnant aur dard','pregnant aur khoon','bahut bukhar'] },
    { third: 'मेरी बहन को', maybe: 'अगर', denied: '', facts: ['बहुत खून','बेहोशी','खून और चक्कर','गर्भवती और दर्द','गर्भवती और खून','बहुत बुखार'] },
    { third: 'என் தங்கைக்கு', maybe: 'ஒருவேளை', denied: '', facts: ['அதிக ரத்தம்','மயங்கி விழுந்தேன்','ரத்தம் மேலும் தலை சுற்றுகிறது','கர்ப்பமாக மேலும் வலி','கர்ப்பமாக மேலும் ரத்தம்','கடும் காய்ச்சல்'] },
    { third: 'আমার বোনের', maybe: 'যদি', denied: '', facts: ['অনেক রক্তপাত','অজ্ঞান','রক্তপাত আর মাথা ঘুরছে','গর্ভবতী আর ব্যথা','গর্ভবতী আর রক্তপাত','প্রচণ্ড জ্বর'] },
    { third: 'माझ्या बहिणीला', maybe: 'जर', denied: '', facts: ['खूप रक्तस्राव','बेशुद्ध','रक्तस्राव आणि चक्कर','गरोदर आणि दुखतं','गरोदर आणि रक्तस्राव','जास्त ताप'] },
  ];
  const flags = ['heavy_bleeding','fainting','bleeding_dizzy','pregnancy_pain','pregnancy_bleeding','high_fever'];
  for (const [i, profile] of profiles.entries()) {
    const denial = ['','nahi','नहीं','இல்லை','নেই','नाही'][i];
    for (const [j, fact] of profile.facts.entries()) {
      it(fact, () => {
        expect(extract(fact).flags).toContain(flags[j]);
        for (const prefix of [profile.third, profile.maybe]) {
          expect(extract(prefix + ' ' + fact).flags).toEqual([]);
          expect(extract(prefix + ' ' + fact).terms.filter(t => !t.negated)).toEqual([]);
        }
        const denied = i ? fact + ' ' + denial : profile.denied + ' ' + fact;
        expect(extract(denied).flags).not.toContain(flags[j]);
      });
    }
  }
});

describe('recovery and disclosure effects', () => {
  it('resolves an ambiguous removal before accepting consent', () => {
    let s = { ...state('readback'), data: data('I had high fever and itching and passed out') };
    for (const text of ['remove that', 'yes', 'ji']) {
      const r = step(s, hear(text));
      expect(r.state.awaitingRemoval).toBe(true);
      expect(r.effects.some(e => ['add', 'approve', 'book'].includes(e.type))).toBe(false);
      s = r.state;
    }
    const edited = step(s, hear('fever'));
    expect(edited.state.awaitingRemoval).toBe(false);
    const sent = step(edited.state, hear('yes')).effects.find(e => e.type === 'approve');
    expect(sent?.brief.urgent_reason).toBe('fainting');
    expect(JSON.stringify(sent?.brief)).not.toMatch(/high fever|तेज़ बुखार/i);
  });
  it.each(['reading', 'summarising', 'understanding'] as const)('ignores late callbacks in a %s hold', phase => {
    const paused = step(state(phase), { type: 'tap' }).state;
    expect(paused.paused).toBe(true);
    expect(step(paused, { type: 'enriched', result: null })).toEqual({ state: paused, effects: [] });
    expect(step(paused, { type: 'understood', result: null }).effects).toEqual([]);
    expect(step(paused, { type: 'classified', intent: 'yes' }).effects).toEqual([]);
  });
  it('retains first and last complaints in a long turn and excludes other owners', () => {
    const story = 'My itching started two weeks ago. ' + 'My mother had a high fever. '.repeat(85) + 'I have a mild headache since yesterday.';
    expect(story.length).toBeGreaterThan(2000);
    const b = buildBrief(data(story), 'a');
    expect(b.summary_en).toMatch(/itching \(2 weeks\)/i);
    expect(b.summary_en).toMatch(/headache \(mild, since yesterday\)/i);
    expect(b.urgent_flag).toBe(false);
  });
});
