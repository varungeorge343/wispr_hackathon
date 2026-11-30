import { describe, expect, it } from 'vitest';
import mockBrief from '../shared/mockBrief.json';
import { createStore } from './store';

const id = 'apt-sunita';
const unlock = { now: '2026-11-30T16:21:00+05:30' };

describe('operations view: counts and events, never content', () => {
  it('starts empty', () => {
    expect(createStore().ops()).toMatchObject({ booked: 3, created: 0, opened: 0, deleted: 0, withdrawn: 0, open_rate_pct: null, helpful_total: 0, audit: [], phrase_queue: [] });
  });

  it('follows a brief from created to deleted', () => {
    const store = createStore();
    store.approve(mockBrief);
    store.setDemoState(unlock);
    expect(store.ops()).toMatchObject({ created: 1, opened: 0, open_rate_pct: 0 });
    store.doctorBrief(id);
    store.end({ appointment_id: id });
    const ops = store.ops();
    expect(ops).toMatchObject({ created: 1, opened: 1, deleted: 1, open_rate_pct: 100 });
    expect(ops.audit.map((e) => e.event)).toEqual(['created', 'unlocked', 'opened', 'deleted']);
  });

  it('holds nothing she said', () => {
    const store = createStore();
    store.approve(mockBrief);
    const text = JSON.stringify(store.ops());
    for (const said of [mockBrief.summary_en, mockBrief.summary_patient, 'Getting worse']) expect(text).not.toContain(said);
  });

  it('queues only our own listed phrases that were uncertain, once per appointment', () => {
    const store = createStore();
    const brief = {
      ...mockBrief,
      terms: [...mockBrief.terms, { her_phrase: 'my husband Ravi', clinical_term: 'x', confidence: 'Low', source: 'dictionary' }, { her_phrase: 'secret words', clinical_term: 'y', confidence: 'Low', source: 'model' }],
    };
    store.approve(brief);
    store.approve(brief);
    expect(store.ops().phrase_queue).toEqual([{ phrase: 'garmi', clinical_term: 'possibly fever or a burning sensation', count: 1 }]);
  });

  it('counts one answer per brief from the doctor, only after opening it', () => {
    const store = createStore();
    store.approve(mockBrief);
    expect(store.feedback({ appointment_id: id, helpful: true }).code).toBe(409);
    store.setDemoState(unlock);
    store.doctorBrief(id);
    expect(store.feedback({ appointment_id: id, helpful: 'yes' }).code).toBe(400);
    store.feedback({ appointment_id: id, helpful: true });
    store.feedback({ appointment_id: id, helpful: false });
    expect(store.ops()).toMatchObject({ helpful_yes: 0, helpful_total: 1 });
    store.reset();
    expect(store.ops().helpful_total).toBe(0);
  });
});
