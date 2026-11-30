import { describe, expect, it } from 'vitest';
import { cleanAiResult } from './ai';
import { extract } from './extract';
import { buildBrief, emptyIntake } from './summary';

const intake = (...u: string[]) => ({ ...emptyIntake('hi'), utterances: u });
const duration = (...u: string[]) => buildBrief(intake(...u), 'a').coverage.find((c) => c.item_id === 'C2')?.answer;

describe('found while testing with the model', () => {
  it('does not take "last period two months ago" as how long the problem has lasted', () => {
    expect(duration('mujhe do din se khujli hai', 'raat ko neend nahi aati aur pichli baar mahina do mahine pehle aaya tha')).toBe('2 days');
    expect(duration('दो दिन से खुजली है', 'पिछला महीना दो महीने पहले आया था')).toBe('2 days');
  });

  it('keeps her own words as she said them, apart from the problem she described', () => {
    const d = { ...intake('do din se khujli hai'), ai: { symptoms: [], slots: { B8: { answer: 'Diabetes medicine', quote: 'ek mahine se sugar ki dawa' } } } };
    expect(buildBrief(d, 'a').summary_patient).toContain('ek mahine se sugar ki dawa');
  });

  it('leaves her words alone when they hold two lengths of time, or nothing was corrected', () => {
    const two = buildBrief(intake('mujhe do din se kuch ajeeb lagta hai aur pichli baar mahina do mahine pehle aaya tha'), 'a');
    expect(two.summary_patient).toContain('do mahine pehle');
    expect(two.summary_patient).not.toContain('दो दिन pehle');
    expect(buildBrief(intake('mujhe do din se kuch ajeeb lagta hai'), 'a').summary_patient).toContain('mujhe do din se');
  });

  it('takes "better or worse" from the model only when her words speak of change', () => {
    const say = (quote: string) => cleanAiResult({ slots: { C5: { answer: 'About the same', quote } } }, ['raat ko neend nahi aati, waisa hi hai']).slots;
    expect(say('raat ko neend nahi aati')).toEqual({});
    expect(Object.keys(say('waisa hi hai'))).toEqual(['C5']);
  });

  it('always asks the doctor to confirm a term from the model', () => {
    const said = ['kuch ajeeb lagta hai'];
    const ai = cleanAiResult({ symptoms: [{ clinical_term: 'Abnormal discharge', quote: 'kuch ajeeb', confidence: 'Medium' }] }, said);
    expect(buildBrief({ ...intake(...said), ai }, 'a').terms[0].confidence).toBe('Low');
  });

  it('describes pain only when her words speak of pain', () => {
    const raw = { slots: { P1: { answer: 'Strange sensation', quote: 'kuch ajeeb' } } };
    expect(cleanAiResult(raw, ['kuch ajeeb lagta hai']).slots).toEqual({});
  });

  it('reads "something below" as discharge only when something is seen', () => {
    expect(extract('neeche kuch ajeeb sa lagta hai').terms).toEqual([]);
    expect(extract('मेरे नीचे कुछ पीले रंग का दिख रहा है').terms.map((t) => t.id)).toContain('discharge_seen');
  });

  it('drops a length of time filed under a topic that is not about time', () => {
    const raw = { slots: { D2: { answer: '3 weeks', quote: 'teen hafte se' }, C7: { answer: 'Home remedy for 3 weeks', quote: 'teen hafte se' } } };
    expect(Object.keys(cleanAiResult(raw, ['teen hafte se paani']).slots)).toEqual(['C7']);
  });
});
