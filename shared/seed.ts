// Demo data shared by both sides. Change only after both agree.
// All names are fictional.
import type { BriefInput, BriefUpdate, DemoState, DispenseEntry, StoredItem } from './types';

export const DOCTOR = { id: 'dr-rao', name: 'Dr. Rao' } as const;

/** The appointment the patient view records an intake for. */
export const PATIENT_APPOINTMENT_ID = 'apt-sunita';

export interface SeedAppointment {
  appointment_id: string;
  doctor_id: string;
  patient_name: string;
  slot_start: string;
  slot_minutes: number;
  queue_position: number;
}

export const APPOINTMENTS: readonly SeedAppointment[] = [
  { appointment_id: 'apt-meena', doctor_id: DOCTOR.id, patient_name: 'Meena', slot_start: '2026-11-30T16:00:00+05:30', slot_minutes: 15, queue_position: 1 },
  { appointment_id: 'apt-farida', doctor_id: DOCTOR.id, patient_name: 'Farida', slot_start: '2026-11-30T16:15:00+05:30', slot_minutes: 15, queue_position: 2 },
  { appointment_id: PATIENT_APPOINTMENT_ID, doctor_id: DOCTOR.id, patient_name: 'Sunita', slot_start: '2026-11-30T16:30:00+05:30', slot_minutes: 15, queue_position: 3 },
  // Tomorrow: booked, with an intake already sent and one symptom added later.
  { appointment_id: 'apt-lakshmi', doctor_id: DOCTOR.id, patient_name: 'Lakshmi', slot_start: '2026-12-01T09:30:00+05:30', slot_minutes: 15, queue_position: 1 },
];

export const INITIAL_DEMO_STATE: Readonly<DemoState> = {
  now: '2026-11-30T15:30:00+05:30',
  location_state: 'UP',
};

/** The times she is offered by voice when she has no appointment yet. */
export const BOOKING_SLOTS = ['2026-12-01T10:00:00+05:30', '2026-12-01T16:00:00+05:30'] as const;

export const SEED_BRIEF: { brief: BriefInput; update: BriefUpdate } = {
  brief: {
    appointment_id: 'apt-lakshmi',
    language_spoken: 'Hindi',
    summary_patient: 'आपको दो हफ़्ते से पेट के निचले हिस्से में दर्द है। पेशाब में जलन होती है।',
    summary_en: 'For 2 weeks: lower abdominal or pelvic pain. Added later: Burning while passing urine.',
    terms: [
      { her_phrase: 'neeche dard', clinical_term: 'lower abdominal or pelvic pain', confidence: 'High', source: 'dictionary' },
      { her_phrase: 'peshab mein jalan', clinical_term: 'burning while passing urine', confidence: 'High', source: 'dictionary' },
    ],
    coverage: [
      { item_id: 'C1', label_en: 'What the problem is', status: 'covered', answer: 'Lower abdominal or pelvic pain' },
      { item_id: 'C2', label_en: 'Since when', status: 'covered', answer: '2 weeks' },
      { item_id: 'U1', label_en: 'Burning while passing urine', status: 'covered', answer: 'Yes' },
      { item_id: 'B2', label_en: 'Last period', status: 'not_asked', answer: '' },
      { item_id: 'B9', label_en: 'Allergies', status: 'not_asked', answer: '' },
    ],
    urgent_flag: false,
  },
  update: {
    at: '2026-11-30T15:10:00+05:30',
    summary_en: 'Burning while passing urine.',
    new_terms: ['peshab mein jalan'],
    new_item_ids: ['U1'],
  },
};

/** A finished consultation from last week, part bought at the pharmacy. */
export const SEED_PRESCRIPTION: { prescription_id: string; appointment_id: string; patient_name: string; written_at: string; items: StoredItem[]; dispensed: DispenseEntry[] } = {
  prescription_id: 'rx-selvi',
  appointment_id: 'past-selvi',
  patient_name: 'Selvi',
  written_at: '2026-11-23T11:00:00+05:30',
  items: [
    { item_id: 'rx-selvi-1', medicine: 'Paracetamol 500 mg', morning: 1, afternoon: 0, night: 1, food: 'after', days: 15, units: 3, unit: 'strip', purpose_id: 'pain_fever' },
    { item_id: 'rx-selvi-2', medicine: 'Iron and folic acid', morning: 0, afternoon: 0, night: 1, food: 'after', days: 30, units: 2, unit: 'strip', purpose_id: 'anaemia' },
  ],
  dispensed: [{ at: '2026-11-23T11:40:00+05:30', item_id: 'rx-selvi-1', units: 1 }],
};
