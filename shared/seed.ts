// Demo data shared by both sides. Change only after both agree.
// All names are fictional.
import type { DemoState } from './types';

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
];

export const INITIAL_DEMO_STATE: Readonly<DemoState> = {
  now: '2026-11-30T15:30:00+05:30',
  location_state: 'UP',
};
