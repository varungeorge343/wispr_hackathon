import { describe, expect, it } from 'vitest';
import { detectLanguage } from './detectLang';
import { extract } from './extract';
import { buildFollowUp } from './invitation';
import { type Event, initialState, step } from './machine';
import { buildBrief, coverageOf, emptyIntake } from './summary';

const intake = (...u: string[]) => ({ ...emptyIntake('hi'), utterances: u });
const ids = (text: string) => extract(text).terms.map((t) => t.id);

describe('misheard words (one letter out)', () => {
  it('still finds the term, and asks the doctor to confirm it', () => {
    for (const [said, id] of [['mujhe कुजली ho rahi hai', 'itch'], ['बदबु आती है', 'foul_smell'], ['kamjorii nahi, khujlii hai', 'itch']]) {
      expect(ids(said), said).toContain(id);
    }
    const brief = buildBrief(intake('mujhe कुजली ho rahi hai'), 'a');
    expect(brief.terms[0]).toMatchObject({ clinical_term: 'itching', confidence: 'Low' });
  });

  it('does not invent terms from ordinary or short words', () => {
    expect(ids('mujhe kuch ajeeb sa lagta hai ghar par')).toEqual([]);
    expect(ids('dal chawal khaya tha subah')).toEqual([]);
    expect(extract('teen din se sab kaam kar rahi hoon').terms).toEqual([]);
  });

  it('keeps an exact match at its own confidence', () => {
    expect(buildBrief(intake('khujli hai'), 'a').terms[0].confidence).toBe('High');
  });
});

describe('English words written in Devanagari by the recogniser', () => {
  it('understands them', () => {
    expect(ids('मुझे डिस्चार्ज और इचिंग है')).toEqual(expect.arrayContaining(['discharge', 'itch']));
    expect(ids('पेशाब में बर्निंग है')).toContain('burning_urine');
    expect(extract('मुझे डिस्चार्ज है, येलो रंग का').slots.D1?.answer_en).toBe('Yellowish');
  });
});

describe('language detection', () => {
  it('reads the script', () => {
    expect(detectLanguage('எனக்கு அரிப்பு இருக்கு', 'hi')).toBe('ta');
    expect(detectLanguage('আমার চুলকানি হচ্ছে', 'hi')).toBe('bn');
  });

  it('tells Marathi from Hindi', () => {
    expect(detectLanguage('मला खाज येत आहे आणि त्रास होतो', 'hi')).toBe('mr');
    expect(detectLanguage('मुझे खुजली है और दर्द भी होता है', 'mr')).toBe('hi');
  });

  it('knows romanised Hindi', () => {
    expect(detectLanguage('mujhe bahut dard hai', 'mr')).toBe('hi');
  });

  it('keeps the current language when it cannot tell', () => {
    for (const t of ['haan', 'bas', 'ok', 'दो दिन', '2 days']) expect(detectLanguage(t, 'mr'), t).toBe('mr');
  });

  it('switches the conversation to the language she answers in', () => {
    let s = initialState('mr', 'a');
    const events: Event[] = [{ type: 'tap' }, { type: 'status', status: { status: 'none' } }, { type: 'utterance', text: 'मुझे दो दिन से खुजली है और दर्द भी होता है' }];
    for (const ev of events) s = step(s, ev).state;
    expect(s.lang).toBe('hi');
    expect(s.data.lang).toBe('hi');
  });
});

describe('one follow-up, the two most useful gaps', () => {
  const next = (...u: string[]) => buildFollowUp(coverageOf(intake(...u)), 'hi', []);

  it('asks colour and smell when she gave duration and severity', () => {
    expect(next('teen hafte se neeche safed paani aa raha hai, bahut khujli bhi hai')!.itemIds).toEqual(['D1', 'D2']);
  });

  it('asks duration and severity when she gave neither', () => {
    expect(next('pet mein dard hai')!.itemIds).toEqual(['C2', 'C3']);
  });

  it('is asked once only', () => {
    expect(buildFollowUp(coverageOf(intake('pet mein dard hai')), 'hi', ['associated'])).toBeNull();
  });

  it('never asks intimate topics', () => {
    const f = next('pet mein dard hai')!;
    expect(f.itemIds).not.toContain('S1');
    expect(f.itemIds).not.toContain('B6');
  });
});
