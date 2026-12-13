import { describe, expect, it } from 'vitest';
import care from './care.json';
import { instructionText, matchPurpose, parseDictation, scheduleCode } from './prescription';

const one = (text: string) => parseDictation(text)[0];

describe('reading a dictated prescription', () => {
  it('reads name, 1-0-1, food, days, strips and reason', () => {
    expect(one('Tab Paracetamol 500 mg 1-0-1 after food for 5 days, 1 strip, for body pain and fever.')).toMatchObject({
      medicine: 'Tab Paracetamol 500 mg', morning: 1, afternoon: 0, night: 1, food: 'after', days: 5, units: 1, unit: 'strip', purpose_en: 'body pain and fever', purpose_id: 'pain_fever',
    });
  });

  it('reads spoken numbers and words for times', () => {
    expect(one('Pantoprazole 40 one zero zero before food for two weeks two strips for acidity')).toMatchObject({
      medicine: 'Pantoprazole 40', morning: 1, afternoon: 0, night: 0, food: 'before', days: 14, units: 2, purpose_id: 'acidity',
    });
    expect(one('Iron tablet at bedtime with food for 30 days')).toMatchObject({ morning: 0, afternoon: 0, night: 1, food: 'with', days: 30 });
    expect(one('Cetirizine morning and night')).toMatchObject({ morning: 1, afternoon: 0, night: 1 });
    expect(one('Amoxicillin thrice a day')).toMatchObject({ morning: 1, afternoon: 1, night: 1 });
    expect(one('Metformin half-0-half')).toMatchObject({ morning: 0.5, night: 0.5 });
  });

  it('reads clock times as custom timings', () => {
    expect(one('Thyroxine at 6 am and 10:30 pm')).toMatchObject({ custom_times: ['06:00', '22:30'], morning: 0, night: 0 });
  });

  it('leaves unsaid fields empty and never guesses food or quantity', () => {
    const item = one('Ibuprofen once daily');
    expect(item.medicine).toBe('Ibuprofen');
    for (const field of ['morning', 'night', 'food', 'days', 'units', 'unit'] as const) expect(item[field]).toBeUndefined();
    expect(item.purpose_id).toBeNull();
  });

  it('splits several medicines and ignores empty parts', () => {
    const items = parseDictation('Paracetamol 1-0-1 after food. Next medicine, Iron 0-0-1.\n\n2. Calcium 0-1-0 next medicine');
    expect(items.map((i) => i.medicine)).toEqual(['Paracetamol', 'Iron', 'Calcium']);
  });

  it('does not take "for 5 days" as the reason', () => {
    expect(one('Azithromycin 1-0-0 for 3 days')).toMatchObject({ purpose_en: '', purpose_id: null, days: 3 });
  });
});

describe('matching a reason to the fixed list', () => {
  it('prefers the narrower reason and returns null when nothing fits', () => {
    expect(matchPurpose('period pain')).toBe('period_pain');
    expect(matchPurpose('urine infection')).toBe('urine_infection');
    expect(matchPurpose('pain')).toBe('pain');
    expect(matchPurpose('to protect the graft')).toBeNull();
  });
});

describe('wording for her', () => {
  const item = { medicine: 'Paracetamol', morning: 1, afternoon: 0, night: 1, food: 'after' as const, days: 5, units: 1, unit: 'strip' as const, purpose_id: 'pain_fever' };

  it('writes the slot code and a sentence in each language', () => {
    expect(scheduleCode(item)).toBe('1-0-1');
    expect(scheduleCode({ ...item, night: 0.5 })).toBe('1-0-½');
    expect(instructionText(item, 'hi')).toBe('Paracetamol। बदन दर्द और बुखार के लिए। सुबह 1, रात 1। खाना खाने के बाद। 5 दिन।');
    expect(instructionText({ ...item, purpose_id: null }, 'en')).toContain('Ask your doctor what this is for.');
  });

  it('has every string in all five languages', () => {
    const langs = ['hi', 'ta', 'bn', 'mr', 'en'];
    const entries = [...Object.values(care.slots), ...Object.values(care.food), ...Object.values(care.units), ...care.purposes.map((p) => p.text), ...Object.values(care.ui), care.names];
    for (const entry of entries) for (const l of langs) expect((entry as Record<string, string>)[l]).toBeTruthy();
  });
});

describe('never fills a value the words do not clearly give', () => {
  const blank = (text: string, ...fields: string[]) => {
    for (const field of fields) expect(one(text)[field as 'food'], `${text} → ${field}`).toBeUndefined();
  };

  it('blanks what is negated, tapered, or said twice differently', () => {
    blank('Paracetamol 1-0-1 not after food', 'food', 'morning', 'night');
    blank('Paracetamol not on an empty stomach', 'food');
    blank('Paracetamol in the morning, do not take at night', 'morning', 'night');
    blank('Doxycycline 1-0-1 for 5 days then 0-0-1 for 10 days', 'morning', 'days');
    blank('Tab A 1-0-1, Tab B 0-0-1', 'morning');
    blank('Iron 1-0-0-1', 'morning', 'night');
    blank('Iron before food after food', 'food');
    blank('Iron for 5 days, for 7 days', 'days');
  });

  it('refuses weekly and as-needed medicines', () => {
    for (const t of ['Vitamin D3 60000 IU once weekly at night after food for 8 weeks, 1 strip', 'Iron thrice a week', 'Crocin 650 SOS', 'Ibuprofen 1-1-1 when needed', 'Fluconazole every 3 days', 'Calcium on alternate days']) {
      expect(one(t).unsupported, t).toBeTruthy();
      blank(t, 'morning', 'night');
    }
  });

  it('reads fractions, two tablets, times and long numbers correctly', () => {
    expect(one('Metformin 1/2-0-1/2')).toMatchObject({ morning: 0.5, afternoon: 0, night: 0.5 });
    expect(one('Paracetamol two tablets in the morning')).toMatchObject({ morning: 2, night: 0 });
    expect(one('Metformin half tablet at night')).toMatchObject({ morning: 0, night: 0.5 });
    expect(one('Thyroxine at 8.30 pm').custom_times).toEqual(['20:30']);
    expect(one('Thyroxine at eight thirty pm').custom_times).toEqual(['20:30']);
    expect(one('Iron 0-0-1 for twenty-one days').days).toBe(21);
    blank('Iron for 2.5 weeks, 1.5 strips', 'days', 'units');
    blank('Iron one and a half tablets morning', 'morning');
    blank('Iron 0-0-1, review after 7 days', 'days');
    blank('Paracetamol every 6 hours', 'morning');
  });

  it('lists the words it did not use, so the doctor checks the row', () => {
    expect(one('Iron 0-0-1, review after 7 days').unread).toContain('review');
    expect(one('Metronidazole 400 mg bacterial vaginosis 1-0-1').unread).toContain('vaginosis');
    expect(one('Paracetamol 1-0-1-1').unread).not.toBe('');
    expect(one('Tab Paracetamol 500 mg 1-0-1 after food for 5 days, 1 strip, for body pain and fever.').unread).toBe('');
    expect(one('Iron tablet every night with food for 30 days').unread).toBe('');
    expect(one('Cetirizine at night, with or without food')).toMatchObject({ food: 'any', night: 1, unread: '' });
  });

  it('keeps the dictated sentence and does not split on an ordinary "next"', () => {
    const items = parseDictation('Amoxicillin 500 after meals, next to the meals');
    expect(items).toHaveLength(1);
    expect(items[0].source).toBe('Amoxicillin 500 after meals, next to the meals');
  });

  it('does not read a reason she does not have', () => {
    expect(one('ORS for loose motions without fever').purpose_id).toBeNull();
  });
});
