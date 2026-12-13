import { describe, expect, it } from 'vitest';
import mockBrief from '../shared/mockBrief.json';
import { BOOKING_SLOTS } from '../shared/seed';
import type { BriefInput, CareView, DoctorBrief, PharmacyPrescription, PrescriptionItem } from '../shared/types';
import { createStore } from './store';

const brief = mockBrief as BriefInput;
const SUNITA = { appointment_id: 'apt-sunita' };
const item: PrescriptionItem = { medicine: 'Paracetamol 500', morning: 1, afternoon: 0, night: 1, food: 'after', days: 5, units: 3, unit: 'strip', purpose_id: 'pain_fever' };
const later: BriefInput = {
  ...brief,
  summary_en: `${brief.summary_en} Added later: Fever.`,
  terms: [...brief.terms, { her_phrase: 'bukhar', clinical_term: 'fever', confidence: 'High', source: 'dictionary' }],
  coverage: brief.coverage.map((c) => (c.item_id === 'B9' ? { ...c, status: 'covered', answer: 'None' } : c)),
};

const rxFor = (s: ReturnType<typeof createStore>, id: string) => s.pharmacyList().find((p) => p.patient_name === id)!;

describe('booking by voice', () => {
  it('removes her slot with the demo switch, books tomorrow, and unlocks on that day', () => {
    const s = createStore();
    s.setUnbooked(true);
    expect(s.schedule().some((r) => r.appointment_id === 'apt-sunita')).toBe(false);
    expect(s.status('apt-sunita').body).toEqual({ status: 'none', unbooked: true });
    expect(s.approve(brief).code).toBe(404);

    expect(s.book({ ...SUNITA, slot_start: '2026-12-01T03:00:00+05:30' }).code).toBe(400);
    expect(s.book({ ...SUNITA, slot_start: BOOKING_SLOTS[0] }).code).toBe(200);
    expect(s.approve(brief).code).toBe(200);
    const row = s.schedule().find((r) => r.appointment_id === 'apt-sunita')!;
    expect(row).toMatchObject({ slot_start: BOOKING_SLOTS[0], intake: 'locked', unlock_at: '2026-12-01T09:50:00+05:30' });
    expect(s.schedule().at(-1)!.appointment_id).toBe('apt-sunita');

    s.setUnbooked(false);
    expect(s.schedule().find((r) => r.appointment_id === 'apt-sunita')!.slot_start).toBe('2026-11-30T16:30:00+05:30');
  });

  it('does not let a booked appointment be moved', () => {
    const s = createStore();
    expect(s.book({ ...SUNITA, slot_start: BOOKING_SLOTS[0] }).code).toBe(409);
    expect(s.book({ appointment_id: 'nobody', slot_start: BOOKING_SLOTS[0] }).code).toBe(404);
  });
});

describe('adding after the brief was sent', () => {
  it('records what is new for the doctor', () => {
    const s = createStore();
    s.approve(brief);
    s.approve(brief); // nothing new: no update
    s.approve(later);
    s.setDemoState({ now: '2026-11-30T16:21:00+05:30' });
    const b = s.doctorBrief('apt-sunita').body as DoctorBrief;
    expect(b.updates).toEqual([{ at: '2026-11-30T15:30:00+05:30', summary_en: 'Fever.', new_terms: ['bukhar'], new_item_ids: ['B9'] }]);
  });

  it('is refused once the brief has unlocked', () => {
    const s = createStore();
    s.approve(brief);
    s.setDemoState({ now: '2026-11-30T16:21:00+05:30' });
    expect(s.approve(later).code).toBe(409);
  });

  it('is already there for tomorrow in the seed data', () => {
    const s = createStore();
    s.setDemoState({ now: '2026-12-01T09:25:00+05:30' });
    expect((s.doctorBrief('apt-lakshmi').body as DoctorBrief).updates?.[0].new_item_ids).toEqual(['U1']);
  });
});

describe('prescription and pharmacy', () => {
  it('keeps the prescription when the brief is deleted', () => {
    const s = createStore();
    s.approve(brief);
    expect(s.prescribe({ ...SUNITA, items: [item] }).code).toBe(200);
    s.end(SUNITA);
    expect(s.doctorBrief('apt-sunita').code).toBe(404);
    expect(rxFor(s, 'Sunita').items[0]).toMatchObject({ medicine: 'Paracetamol 500', units: 3, sold: 0, remaining: 3 });
    expect((s.careView('apt-sunita').body as CareView).prescription?.items[0].purpose_id).toBe('pain_fever');
  });

  it('never tells the pharmacist why, and never tells her the doctor’s own words', () => {
    const s = createStore();
    s.approve(brief);
    s.prescribe({ ...SUNITA, items: [{ ...item, purpose_en: 'secret reason' }] });
    const pharmacy = JSON.stringify(s.pharmacyList());
    for (const hidden of ['purpose', 'secret reason', 'pain_fever', 'summary', 'clinical_term', 'coverage']) expect(pharmacy).not.toContain(hidden);
    expect(JSON.stringify(s.careView('apt-sunita').body)).not.toContain('secret reason');
    expect(JSON.stringify(s.saved('apt-sunita'))).not.toContain('secret reason');
    expect(JSON.stringify(s.ops())).not.toContain('Paracetamol');
  });

  it('rejects incomplete or malformed prescriptions', () => {
    const s = createStore();
    for (const bad of [{ medicine: '' }, { morning: 0, night: 0 }, { food: 'soon' }, { units: 0 }, { days: 1.5 }, { purpose_id: 'x y' }, { custom_times: ['25:00'] }]) {
      expect(s.prescribe({ ...SUNITA, items: [{ ...item, ...bad }] }).code, JSON.stringify(bad)).toBe(400);
    }
    expect(s.prescribe({ ...SUNITA, items: [] }).code).toBe(400);
    expect(s.prescribe({ appointment_id: 'nobody', items: [item] }).code).toBe(404);
  });

  it('dispenses in parts and never beyond what was prescribed', () => {
    const s = createStore();
    const selvi = () => rxFor(s, 'Selvi') as PharmacyPrescription;
    expect(selvi().items[0]).toMatchObject({ units: 3, sold: 1, remaining: 2 });
    const sell = (units: unknown) => s.dispense({ prescription_id: 'rx-selvi', item_id: 'rx-selvi-1', units }).code;
    for (const bad of [0, -1, 1.5, '1', 3]) expect(sell(bad), String(bad)).toBe(400);
    expect(sell(2)).toBe(200);
    expect(selvi().items[0]).toMatchObject({ sold: 3, remaining: 0 });
    expect(selvi().history).toHaveLength(2);
    expect(sell(1)).toBe(400);
    expect(s.dispense({ prescription_id: 'nope', item_id: 'x', units: 1 }).code).toBe(404);
    s.reset();
    expect(selvi().items[0].sold).toBe(1);
  });

  it('keeps sold lines as they were and lets the rest be corrected', () => {
    const s = createStore();
    s.prescribe({ ...SUNITA, items: [item, { ...item, medicine: 'Iron' }] });
    const [first, second] = rxFor(s, 'Sunita').items;
    const id = rxFor(s, 'Sunita').prescription_id;
    expect(id).not.toContain('sunita');
    s.dispense({ prescription_id: id, item_id: first.item_id, units: 1 });
    s.end(SUNITA);
    const calcium = { ...item, medicine: 'Calcium', item_id: second.item_id };
    expect(s.prescribe({ ...SUNITA, items: [{ ...item, item_id: first.item_id, units: 9 }, calcium] }).code).toBe(409);
    expect(s.prescribe({ ...SUNITA, items: [{ ...item, item_id: first.item_id }, calcium] }).code).toBe(200);
    const after = rxFor(s, 'Sunita');
    expect(after.items.map((x) => [x.medicine, x.units, x.sold])).toEqual([['Paracetamol 500', 3, 1], ['Calcium', 3, 0]]);
    expect(after.items[1].item_id).not.toBe(second.item_id);
    expect(s.dispense({ prescription_id: id, item_id: second.item_id, units: 1 }).code).toBe(404);
  });

  it('cancels a prescription when every line is removed', () => {
    const s = createStore();
    s.prescribe({ ...SUNITA, items: [item] });
    expect(s.prescribe({ ...SUNITA, items: [] }).code).toBe(200);
    expect(s.pharmacyList().map((p) => p.patient_name)).toEqual(['Selvi']);
    expect(s.prescribe({ ...SUNITA, items: [] }).code).toBe(400);
  });

  it('records a repeated request once, and can undo the last sale', () => {
    const s = createStore();
    const sale = { prescription_id: 'rx-selvi', item_id: 'rx-selvi-1', units: 1, request_id: 'abc' };
    const sold = () => rxFor(s, 'Selvi').items[0].sold;
    expect(s.dispense(sale).code).toBe(200);
    expect(s.dispense(sale).code).toBe(200);
    expect(sold()).toBe(2);
    expect(s.undoSale({ prescription_id: 'rx-selvi' }).code).toBe(200);
    expect(sold()).toBe(1);
    s.undoSale({ prescription_id: 'rx-selvi' });
    expect(s.undoSale({ prescription_id: 'rx-selvi' }).code).toBe(409);
    expect(s.undoSale({ prescription_id: 'nope' }).code).toBe(404);
  });
});

describe('hostile requests', () => {
  it('never returns what she sent from the intake route', () => {
    const s = createStore();
    for (const id of ['apt-lakshmi', 'apt-sunita']) {
      if (id === 'apt-sunita') s.approve(brief);
      expect(s.status(id).body).toEqual({ status: 'locked' });
    }
  });

  it('merges an addition on the server and refuses one with nothing to add to', () => {
    const s = createStore();
    expect(s.add(brief).code).toBe(404);
    s.approve(brief);
    expect(s.add({ ...brief, summary_en: 'Fever.', terms: later.terms.slice(-1), coverage: [] }).code).toBe(200);
    s.setDemoState({ now: '2026-11-30T16:21:00+05:30' });
    const b = s.doctorBrief('apt-sunita').body as DoctorBrief;
    expect(b.summary_en).toBe(`${brief.summary_en} Added later: Fever.`);
    expect(b.updates?.[0].new_terms).toEqual(['bukhar']);
    s.withdraw(SUNITA);
    expect(s.add(brief).code).toBe(409);
  });

  it('keeps the clock when given a bad one', () => {
    const s = createStore();
    for (const now of ['+275760-09-13T00:00:00Z', '1999-01-01T00:00:00Z', 'soon', 5, null]) {
      expect(s.setDemoState({ now }).code, String(now)).toBe(400);
    }
    expect(s.setDemoState({ now: '2026-11-30T16:00:00+05:30', location_state: 'XX' }).code).toBe(400);
    expect(s.demoState().now).toBe('2026-11-30T15:30:00+05:30');
  });

  it('does not book a day that has come, or start a consultation on a locked brief', () => {
    const s = createStore();
    expect(s.start({ appointment_id: 'apt-lakshmi' })).toMatchObject({ code: 409, body: { error: 'brief still locked' } });
    s.setUnbooked(true);
    s.setDemoState({ now: '2026-12-01T10:30:00+05:30' });
    expect(s.status('apt-sunita').body).toEqual({ status: 'none', closed: true });
    expect(s.book({ ...SUNITA, slot_start: BOOKING_SLOTS[0] }).code).toBe(409);
  });

  it('says an ended appointment is closed', () => {
    const s = createStore();
    s.end(SUNITA);
    expect(s.status('apt-sunita').body).toEqual({ status: 'none', closed: true });
  });
});
