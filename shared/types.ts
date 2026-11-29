// THE CONTRACT between Dev A and Dev B. Change only after both agree.
// All times are ISO strings with +05:30.

export type Confidence = 'High' | 'Medium' | 'Low';
export type SlotStatus = 'covered' | 'did_not_share' | 'not_asked' | 'removed';
export type LocationState = 'UP' | 'TN' | 'WB' | 'MH' | 'unknown'; // Hindi, Tamil, Bengali, Marathi, Hindi

export interface Term {
  her_phrase: string;
  clinical_term: string;
  confidence: Confidence;
  source: 'dictionary' | 'model';
}

export interface CoverageItem {
  item_id: string;
  label_en: string;
  status: SlotStatus;
  answer: string;
}

/** A sends this: POST /api/intake/approve */
export interface BriefInput {
  appointment_id: string;
  language_spoken: string;
  summary_patient: string;
  summary_en: string;
  terms: Term[];
  coverage: CoverageItem[]; // history-taking order, applicable items only
  urgent_flag: boolean;
  urgent_reason?: string; // English
}

/** B returns this to the doctor view. 'removed' is mapped to 'not_asked' on the server. */
export interface DoctorBrief extends Omit<BriefInput, 'summary_patient' | 'coverage'> {
  coverage: (Omit<CoverageItem, 'status'> & { status: Exclude<SlotStatus, 'removed'> })[];
  state: 'locked' | 'unlocked' | 'opened';
  unlock_at: string;
  delete_by: string;
}

export interface IntakeStatus {
  status: 'none' | 'locked' | 'unlocked';
  brief?: BriefInput; // only while locked
}

export interface ScheduleRow {
  appointment_id: string;
  patient_name: string;
  slot_start: string;
  queue_position: number;
  status: 'booked' | 'in_consult' | 'completed' | 'cancelled' | 'no_show';
  intake: 'none' | 'locked' | 'unlocked';
  unlock_at?: string;
}

export interface DemoState {
  now: string;
  location_state: LocationState;
}
