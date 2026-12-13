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
  /** What she added after first sending, oldest first. */
  updates?: BriefUpdate[];
}

/** One addition to a sent brief, so the doctor notices what is new. */
export interface BriefUpdate {
  at: string;
  summary_en: string;
  new_terms: string[]; // her_phrase of each term that was not there before
  new_item_ids: string[]; // coverage items that are newly answered or changed
}

export interface IntakeStatus {
  status: 'none' | 'locked' | 'unlocked';
  unbooked?: true; // she has no appointment yet: book one before sending
  closed?: true; // the appointment is over, cancelled or past: nothing can be sent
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

/** GET /api/ai/capabilities. 'ai' only when a key is set on the server. */
export interface AiCapabilities {
  mode: 'ai' | 'zero-key';
  model?: string;
}

/** One complaint in the model's record. Place, time and severity are present only when her words state them. */
export interface AiSymptom {
  clinical_term: string; // English
  her_phrase: string; // Latin letters
  quote: string; // her shortest words naming it
  say?: string; // its everyday name in the reply language, for the read-back
  location?: string; // English
  location_said?: string; // her words for the place
  since?: { n: string; unit: 'day' | 'week' | 'month' | 'year' }; // read by the rules from her words
  since_said?: string; // her words for how long; kept even when the rules cannot read them
  since_ai?: true; // `since` is the model's own reading: neither the rules nor the English could confirm it, so the doctor sees "(AI)"
  severity?: 'Severe' | 'Moderate' | 'Mild'; // read by the rules from her words
}

/**
 * POST /api/ai/extract: one record of the whole conversation, each part tied to the words of hers that
 * state it. No free-written summary: the app writes those itself. Checked on the server before it is returned.
 */
export interface AiResult {
  symptoms: AiSymptom[]; // each complaint once
  slots: Record<string, { answer: string; quote: string; say?: string }>; // other topics, by question-bank item id: English answer, and a sentence for her in the reply language
}

export interface AuditEvent {
  at: string;
  appointment_id: string;
  event: string;
  reason?: string;
}

/** GET /api/demo/ops: metadata and counts only, never anything she said. */
export interface OpsMetrics {
  booked: number;
  created: number;
  opened: number;
  deleted: number;
  withdrawn: number;
  open_rate_pct: number | null;
  helpful_yes: number;
  helpful_total: number;
  audit: AuditEvent[];
  /** Phrases from our own list that were marked Low confidence, counted for dictionary review. */
  phrase_queue: { phrase: string; clinical_term: string; count: number }[];
}

// ---------- prescription and pharmacy ----------

export type Food = 'before' | 'after' | 'with' | 'any';
export type UnitKind = 'strip' | 'packet' | 'bottle' | 'tube';

/** One medicine as the doctor confirmed it. Doses are per slot: 1-0-1 is morning 1, night 1. */
export interface PrescriptionItem {
  medicine: string;
  morning: number;
  afternoon: number;
  night: number;
  custom_times?: string[]; // "HH:MM", used instead of the three slots
  food: Food;
  days: number;
  units: number; // strips, packets, bottles or tubes to buy
  unit: UnitKind;
  purpose_id: string | null; // from the fixed list in engine/care.json; only this is shown to her
}

export interface StoredItem extends PrescriptionItem {
  item_id: string;
}

export interface DispenseEntry {
  at: string;
  item_id: string;
  units: number;
}

/** POST /api/doctor/prescription */
export interface PrescriptionInput {
  appointment_id: string;
  items: (PrescriptionItem & { item_id?: string })[]; // item_id: an existing line being kept
}

type DispensingFields = Pick<StoredItem, 'item_id' | 'medicine' | 'morning' | 'afternoon' | 'night' | 'custom_times' | 'food' | 'days' | 'units' | 'unit'>;

/** What the pharmacist sees: how to take it and how much to sell. No reason, diagnosis or intake. */
export type PharmacyItem = DispensingFields & { sold: number; remaining: number };

export interface PharmacyPrescription {
  prescription_id: string;
  patient_name: string;
  written_at: string;
  items: PharmacyItem[];
  history: DispenseEntry[];
}

/** What her Care screen shows. The reason is only a list id, never the doctor's words. */
export type CareItem = DispensingFields & { purpose_id: string | null; sold: number; remaining: number };

export interface CarePatient {
  patient_id: string;
  patient_name: string;
}

export interface CareView extends CarePatient {
  appointment?: { slot_start: string; intake: 'none' | 'locked' | 'unlocked'; status: ScheduleRow['status'] };
  prescription?: { written_at: string; items: CareItem[] };
}
