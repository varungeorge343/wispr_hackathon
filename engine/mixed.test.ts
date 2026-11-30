import { describe, expect, it } from 'vitest';
import { cleanAiResult } from './ai';
import { extract } from './extract';
import { type Event, type MachineState, initialState, step } from './machine';
import { buildBrief, emptyIntake } from './summary';

// A tester's conversation: Hindi with English mixed in, written by the browser in Hindi letters.
const SAID = [
  'मुझे तीन दिन से पेट में बहुत दर्द हो रहा है और नीचे सफेद पानी भी आ रहा है और आई एम हेविंग सोम हेडाचे कैन नॉट एबल टू स्लीप फॉर द लास्ट थ्री डेज',
  'नहीं बस इतना ही है',
];
const intake = { ...emptyIntake('hi'), utterances: SAID };
const symptom = (clinical_term: string, quote: string, say = '') => ({ clinical_term, quote, say });
const reply = (insomniaSay: string) => ({
  symptoms: [symptom('abdominal pain', 'पेट में बहुत दर्द'), symptom('vaginal discharge', 'सफेद पानी'), symptom('headache', 'हेडाचे', 'सिर दर्द'), symptom('insomnia', 'एबल टू स्लीप', insomniaSay)],
});
const brief = (say: string) => buildBrief({ ...intake, ai: cleanAiResult(reply(say), SAID, 'hi') }, 'a');

describe('English mixed into Hindi', () => {
  it('knows headache written in Hindi letters, with or without a key', () => {
    expect(extract('आई एम हेविंग सोम हेडाचे').terms.map((t) => t.id)).toContain('headache');
    expect(buildBrief(intake, 'a').summary_patient).toContain('सिर दर्द');
  });

  it('reads every complaint back in Hindi, naming an unlisted one with the model’s everyday word', () => {
    const b = brief('नींद न आने');
    expect(b.summary_patient).toContain('नींद न आने');
    expect(b.summary_patient).toContain('सिर दर्द');
    expect(b.summary_patient).not.toMatch(/एबल|हेडाचे|आपने कहा/);
    expect(b.summary_en).toContain('insomnia (AI)');
    expect(b.summary_en).toContain('headache');
  });

  it('fits a Hindi word ending in ना into the sentence', () => {
    expect(brief('नींद न आना').summary_patient).toContain('नींद न आने की तकलीफ़');
  });

  it('quotes the whole clause, never a piece that drops the "not", when there is no everyday word', () => {
    expect(brief('').summary_patient).toContain('कैन नॉट एबल टू स्लीप');
  });

  it('takes the model’s word only in her language, short, and without a length of time', () => {
    for (const bad of ['trouble sleeping', 'তন্দ্রা', 'तीन दिन से नींद न आने', 'नींद '.repeat(20)]) {
      expect(cleanAiResult(reply(bad), SAID, 'hi').symptoms.find((s) => s.clinical_term === 'insomnia')?.say, bad).toBeUndefined();
    }
  });

  it('keeps "safed paani" when no other colour was given', () => {
    const b = buildBrief({ ...intake, answers: [{ index: 1, itemIds: ['D1', 'D2'] }] }, 'a');
    expect(b.summary_patient).toContain('नीचे सफ़ेद पानी');
  });

  it('hears "nahi, bas itna hi hai" as being done', () => {
    let state: MachineState = initialState('hi', 'a');
    const say = (e: Event) => (state = step(state, e).state);
    for (const e of [{ type: 'tap' }, { type: 'status', status: { status: 'none' } }] as Event[]) say(e);
    for (const text of ['haan', 'teen din se pet mein dard hai', 'bas']) say({ type: 'utterance', text });
    expect(state.phase).toBe('invite');
    say({ type: 'utterance', text: 'नहीं बस इतना ही है' });
    expect(state.phase).toBe('regather');
    expect(state.data.utterances).toHaveLength(1);
  });
});
