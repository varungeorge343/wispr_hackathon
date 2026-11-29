import { describe, expect, it } from 'vitest';
import mockBrief from '../shared/mockBrief.json';
import { PATIENT_APPOINTMENT_ID } from '../shared/seed';

// Keeps the shared mock useful for the doctor view: it must exercise every case.
describe('shared mock brief', () => {
  it('belongs to the demo patient appointment', () => {
    expect(mockBrief.appointment_id).toBe(PATIENT_APPOINTMENT_ID);
  });

  it('covers every coverage status', () => {
    const statuses = new Set(mockBrief.coverage.map((item) => item.status));
    expect([...statuses].sort()).toEqual(['covered', 'did_not_share', 'not_asked', 'removed']);
  });

  it('covers every confidence level', () => {
    const levels = new Set(mockBrief.terms.map((term) => term.confidence));
    expect([...levels].sort()).toEqual(['High', 'Low', 'Medium']);
  });
});
