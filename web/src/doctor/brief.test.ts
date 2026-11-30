import { describe, expect, it } from 'vitest';
import type { DoctorBrief } from '../../../shared/types';
import { askNow, facts, soapNote } from './brief';

const item = (item_id: string, label_en: string, status: 'covered' | 'did_not_share' | 'not_asked', answer = '') => ({ item_id, label_en, status, answer });
const brief: DoctorBrief = {
  appointment_id: 'a',
  language_spoken: 'Hindi',
  summary_en: 'For 2 days: vaginal discharge and itching, severe.',
  terms: [
    { her_phrase: 'khujli', clinical_term: 'itching', confidence: 'High', source: 'dictionary' },
    { her_phrase: 'garmi', clinical_term: 'possibly fever', confidence: 'Low', source: 'dictionary' },
  ],
  coverage: [
    item('C1', 'What the problem is', 'covered', 'Vaginal discharge, itching'),
    item('C2', 'Since when', 'covered', '2 days'),
    item('C3', 'How bad', 'covered', 'Severe'),
    item('C5', 'Getting better, worse or the same', 'covered', 'Answered, not understood: ask her'),
    item('C6', 'What helps or worsens it', 'not_asked'),
    item('D2', 'Discharge smell', 'covered', 'No foul smell'),
    item('B2', 'Last period', 'not_asked'),
    item('B3', 'Pregnant now', 'not_asked'),
    item('S1', 'Partner / sexual contact', 'did_not_share'),
  ],
  urgent_flag: false,
  state: 'opened',
  unlock_at: '2026-11-30T16:20:00+05:30',
  delete_by: '2026-11-30T18:45:00+05:30',
};

describe('the 15-second brief', () => {
  it('puts since when, how bad and the course on one line, leaving out what is unclear', () => {
    expect(facts(brief)).toEqual(['2 days', 'Severe']);
  });

  it('lists what to ask: unclear answers first, then the most useful gaps', () => {
    expect(askNow(brief).map((c) => c.item_id)).toEqual(['C5', 'B3', 'B2', 'C6']);
  });

  it('writes a note to paste into the record', () => {
    const note = soapNote(brief);
    expect(note).toContain('patient-reported, not a diagnosis');
    expect(note).toContain('Chief complaint: Vaginal discharge, itching');
    expect(note).toContain('History: For 2 days: vaginal discharge and itching, severe.');
    expect(note).toContain('Negatives: No foul smell');
    expect(note).toContain('Did not share: Partner / sexual contact');
    expect(note).toContain('Confirm: possibly fever');
    expect(note).toContain('Still to ask: Getting better, worse or the same; Pregnant now; Last period; What helps or worsens it');
    expect(note).not.toContain('garmi');
    expect(note).not.toContain('URGENT');
  });

  it('puts the urgent line first', () => {
    expect(soapNote({ ...brief, urgent_flag: true, urgent_reason: 'heavy bleeding' }).split('\n')[1]).toBe('URGENT: heavy bleeding');
  });
});
