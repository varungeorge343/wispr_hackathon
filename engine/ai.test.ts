import { describe, expect, it } from 'vitest';
import type { AiResult } from '../shared/types';
import { cleanAiResult } from './ai';
import { type Effect, type Event, type MachineState, initialState, step } from './machine';
import { applyEdit, buildBrief, emptyIntake } from './summary';

const SAID = 'mujhe kuch ajeeb sa lagta hai neeche';
const AI: AiResult = {
  symptoms: [{ her_phrase: 'ajeeb sa lagta hai', clinical_term: 'unusual genital sensation', quote: 'ajeeb sa lagta hai' }],
  slots: { C5: { answer: 'Getting worse', quote: 'pehle se zyada' } },
};
const intake = (...u: string[]) => ({ ...emptyIntake('hi'), utterances: u });

describe('checking what the model returns', () => {
  const SPOKEN = ['teen din se khujli hai aur bhari bhari sa hai', 'badboo nahi hai', 'अजीब सा लगता है'];
  const clean = (raw: unknown) => cleanAiResult(raw, SPOKEN);
  const slot = (answer: string, quote: string) => ({ answer, quote });
  const raw = {
    summary_en: 'She is not pregnant.',
    summary_patient: 'आप गर्भ से नहीं हैं।',
    symptoms: [
      { her_phrase: 'bhari bhari', quote: 'bhari bhari sa', clinical_term: 'pelvic heaviness', confidence: 'High' },
      { her_phrase: 'अजीब सा', quote: 'अजीब सा', clinical_term: 'unusual sensation' },
    ],
    slots: { D2: slot('No foul smell', 'badboo nahi hai'), ZZ: slot('x', 'khujli'), C1: slot('x', 'khujli'), C2: slot('3 days', 'teen din se') },
  };

  it('keeps only the checked parts of a symptom: no confidence from the model', () => {
    expect(clean(raw).symptoms[0]).toEqual({ her_phrase: 'bhari bhari', clinical_term: 'pelvic heaviness', quote: 'bhari bhari sa' });
  });

  it('takes no symptom from words that deny one or that only answer a topic', () => {
    const said = ['badboo nahi hai', 'ghar ka nuskha kiya aur badh raha hai', 'raat ko neend nahi aati'];
    const symptom = (clinical_term: string, quote: string) => ({ clinical_term, quote });
    const r = cleanAiResult({ symptoms: [symptom('Vaginal odour', 'badboo nahi hai'), symptom('Home remedy', 'ghar ka nuskha kiya'), symptom('Progression', 'badh raha hai'), symptom('Sleep disturbance', 'neend nahi aati')] }, said);
    expect(r.symptoms.map((t) => t.clinical_term)).toEqual(['Sleep disturbance']);
  });

  it('keeps the doctor in English: other scripts are dropped or replaced', () => {
    expect(clean(raw).symptoms[1].her_phrase).toBe('unusual sensation');
    expect(clean({ slots: { D2: slot('बदबू', 'badboo') } }).slots).toEqual({});
  });

  it('keeps an answer or a symptom only when it quotes her', () => {
    // What, since when and where come from the symptom list, never as separate answers.
    expect(clean(raw).slots).toEqual({ D2: slot('No foul smell', 'badboo nahi hai') });
    const invented = {
      slots: { B3: slot('No', 'not pregnant'), B9: slot('No', ''), B7: 'No', C8: slot('Not specified', 'khujli') },
      symptoms: [{ her_phrase: 'bukhar', quote: 'tez bukhar', clinical_term: 'fever' }, { clinical_term: 'cough' }],
    };
    expect(clean(invented)).toEqual({ symptoms: [], slots: {} });
  });

  it('accepts a "no" only when her quoted words say no', () => {
    expect(Object.keys(clean({ slots: { B9: slot('No allergies', 'khujli hai'), D2: slot('No smell', 'badboo nahi') } }).slots)).toEqual(['D2']);
  });

  it('never takes "how bad" from the model, and only set answers for which way it is going', () => {
    expect(clean({ slots: { C3: slot('Severe', 'khujli'), C5: slot('worse', 'khujli') } }).slots).toEqual({});
    expect(cleanAiResult({ slots: { C5: slot('getting worse', 'badh raha') } }, ['badh raha hai']).slots).toEqual({ C5: slot('Getting worse', 'badh raha') });
  });

  it('never takes a written summary from the model', () => {
    expect(Object.keys(clean(raw)).sort()).toEqual(['slots', 'symptoms']);
  });

  it('survives junk', () => {
    for (const junk of [null, 'text', 42, [], { symptoms: 'x', slots: [1] }]) expect(clean(junk)).toEqual({ symptoms: [], slots: {} });
  });
});

describe('merging the model into the brief', () => {
  const answer = (brief: ReturnType<typeof buildBrief>, id: string) => brief.coverage.find((c) => c.item_id === id)?.answer;

  it('adds the model terms and answers where the rules understood nothing, and marks them', () => {
    const brief = buildBrief({ ...intake(SAID), ai: AI }, 'a');
    expect(brief.terms.map((t) => t.clinical_term)).toContain('unusual genital sensation');
    expect(Object.keys(brief.terms[0])).not.toContain('quote');
    expect(answer(brief, 'C1')).toBe('Unusual genital sensation (AI)');
    expect(answer(brief, 'C5')).toBe('Getting worse (AI)');
  });

  it('writes both summaries itself, from those facts and her own words only', () => {
    const brief = buildBrief({ ...intake(SAID), ai: AI }, 'a');
    expect(brief.summary_en).toBe('Unusual genital sensation (AI). Getting better, worse or the same: Getting worse (AI).');
    expect(brief.summary_patient).toContain('ajeeb sa lagta hai');
    expect(brief.summary_patient).not.toContain('गर्भ');
  });

  it('lets the rules win where they did understand', () => {
    const brief = buildBrief({ ...intake('teen hafte se neeche safed paani aa raha hai'), ai: AI }, 'a');
    expect(answer(brief, 'C2')).toBe('3 weeks');
    expect(brief.terms[0].source).toBe('dictionary');
  });

  it('keeps her duration correction', () => {
    const { data } = applyEdit({ ...intake('teen hafte se neeche safed paani aa raha hai'), ai: AI }, 'do mahine, teen hafte nahi');
    expect(buildBrief({ ...data, ai: AI }, 'a').summary_en).toContain('For 2 months');
  });

  it('does not repeat a term the dictionary already found', () => {
    const again = { ...AI, symptoms: [{ her_phrase: 'neeche safed paani aa raha hai', clinical_term: 'white discharge', quote: 'neeche safed paani' }] };
    const brief = buildBrief({ ...intake('teen hafte se neeche safed paani aa raha hai'), ai: again }, 'a');
    expect(brief.terms.map((t) => t.clinical_term)).toEqual(['vaginal discharge']);
  });

  it('keeps red flags with the rules, whatever the model says', () => {
    const brief = buildBrief({ ...intake('bahut zyada khoon aa raha hai aur chakkar aate hain'), ai: AI }, 'a');
    expect(brief.urgent_flag).toBe(true);
  });

  it('drops everything from the model once she removes something', () => {
    const d = { ...intake(SAID, 'pati ko bhi khujli hai'), ai: AI };
    const { data } = applyEdit(d, 'pati wali baat mat bhejo');
    const brief = buildBrief(data, 'a');
    expect(brief.summary_en).not.toContain('(AI)');
    expect(brief.terms.some((t) => t.source === 'model')).toBe(false);
  });
});

describe('the conversation with AI on', () => {
  const run = (state: MachineState, events: Event[]) => {
    let s = state;
    const effects: Effect[] = [];
    for (const ev of events) {
      const r = step(s, ev);
      s = r.state;
      effects.push(...r.effects);
    }
    return { state: s, effects };
  };
  const heard = (text: string): Event => ({ type: 'utterance', text });
  const start = (ai: boolean) => run(initialState('hi', 'a', ai), [{ type: 'tap' }, { type: 'status', status: { status: 'none' } }, heard('haan'), heard(SAID), heard('bas'), { type: 'understood', result: null }, heard('bas'), heard('bas')]);
  const says = (effects: Effect[]) => effects.flatMap((e) => (e.type === 'say' ? [e.key] : []));

  it('asks the model before the read-back, then reads the answer', () => {
    const r = start(true);
    expect(r.state.phase).toBe('summarising');
    const enrich = r.effects.find((e) => e.type === 'enrich');
    expect(enrich && enrich.type === 'enrich' && enrich.utterances).toEqual([SAID]);
    const done = step(r.state, { type: 'enriched', result: AI });
    expect(done.state.phase).toBe('readback');
    const spoken = done.effects.find((e) => e.type === 'say' && e.key === 'summary');
    expect(spoken && spoken.type === 'say' && spoken.en).toContain('Unusual genital sensation (AI)');
  });

  it('carries on with the rules when the model fails', () => {
    const done = step(start(true).state, { type: 'enriched', result: null });
    expect(done.state.phase).toBe('readback');
    expect(says(done.effects)).toContain('summary');
  });

  it('ignores speech while it waits', () => {
    const waiting = start(true).state;
    expect(step(waiting, heard('haan')).effects).toEqual([]);
    expect(step(waiting, { type: 'tap' }).effects).toEqual([{ type: 'stop' }]);
  });

  it('asks the model again after any correction, in any words', () => {
    const readback = step(start(true).state, { type: 'enriched', result: AI }).state;
    const edited = run(readback, [heard('nahi'), heard('woh utna zyada nahi hai')]);
    expect(edited.state.phase).toBe('summarising');
    const enrich = edited.effects.find((e) => e.type === 'enrich');
    expect(enrich && enrich.type === 'enrich' && enrich.utterances).toHaveLength(2);
  });

  it('never calls the model without a key', () => {
    const r = start(false);
    expect(r.state.phase).toBe('readback');
    expect(r.effects.some((e) => e.type === 'enrich')).toBe(false);
  });
});
