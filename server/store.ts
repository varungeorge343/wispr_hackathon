// Dev B: in-memory store, demo clock, unlock and deletion rules (v4 section 5).
// Seed data is in shared/seed.ts. Nothing here is written to disk, and nothing logs content.
import { createHash, randomUUID } from 'node:crypto';
import { APPOINTMENTS, BOOKING_SLOTS, DOCTOR, INITIAL_DEMO_STATE, PATIENT_APPOINTMENT_ID, SEED_BRIEF, SEED_PRESCRIPTION, type SeedAppointment } from '../shared/seed';
import type {
  BriefInput, BriefUpdate, CarePatient, CareView, DemoState, DispenseEntry, DoctorBrief, IntakeStatus, LocationState, OpsMetrics,
  PharmacyPrescription, PrescriptionItem, ScheduleRow, StoredItem,
} from '../shared/types';
import { mergeAddition } from '../engine/summary';
import care from '../engine/care.json';
import { GLOSSARY } from '../engine/extract';

type AptStatus = ScheduleRow['status'];
const MIN = 60_000;
const LOCATIONS: LocationState[] = ['UP', 'TN', 'WB', 'MH', 'unknown'];
const IST_OFFSET = 330 * MIN;

interface Appointment extends SeedAppointment {
  status: AptStatus;
  completed_at?: number;
}

interface StoredBrief {
  input: BriefInput;
  created_at: number;
  opened: boolean;
  updates: BriefUpdate[];
  /** The addition merged last, so one sent again after a lost reply is not merged twice. */
  last_addition?: string;
}

/** Outlives the brief: what to take and how much was sold. No symptoms or diagnosis. */
interface StoredPrescription {
  prescription_id: string;
  appointment_id: string;
  patient_name: string;
  written_at: string;
  items: StoredItem[];
  dispensed: DispenseEntry[];
  requests: Set<string>; // sales already recorded, so a repeated request sells once
}

export interface AuditEntry {
  at: string;
  appointment_id: string;
  event: 'created' | 'updated' | 'unlocked' | 'opened' | 'withdrawn' | 'deleted' | 'booked' | 'prescribed' | 'dispensed' | 'sale_undone';
  reason?: string;
}

export interface Result<T = unknown> {
  code: number;
  body: T;
}

/** ISO string in India time, e.g. 2026-11-30T16:20:00+05:30. */
export function toIST(ms: number): string {
  return `${new Date(ms + IST_OFFSET).toISOString().slice(0, 19)}+05:30`;
}

export function createStore() {
  let now = 0;
  let location: LocationState = 'UP';
  let appointments = new Map<string, Appointment>();
  let briefs = new Map<string, StoredBrief>();
  let audit: AuditEntry[] = [];
  let prescriptions = new Map<string, StoredPrescription>(); // one per appointment
  const unlockLogged = new Set<string>();
  // Counts for the operations view. No content: only our own listed phrases, and a yes/no per brief.
  const helpful = new Map<string, boolean>();
  const phrases = new Map<string, { clinical_term: string; seen: Set<string> }>();

  let resetCount = 0;

  function reset() {
    resetCount++;
    now = Date.parse(INITIAL_DEMO_STATE.now);
    location = INITIAL_DEMO_STATE.location_state;
    appointments = new Map(APPOINTMENTS.map((a) => [a.appointment_id, { ...a, status: 'booked' as AptStatus }]));
    briefs = new Map([[SEED_BRIEF.brief.appointment_id, { input: structuredClone(SEED_BRIEF.brief), created_at: now, opened: false, updates: [structuredClone(SEED_BRIEF.update)] }]]);
    prescriptions = new Map([[SEED_PRESCRIPTION.appointment_id, { ...structuredClone(SEED_PRESCRIPTION), requests: new Set<string>() }]]);
    audit = [];
    unlockLogged.clear();
    helpful.clear();
    phrases.clear();
  }
  reset();

  const log = (appointment_id: string, event: AuditEntry['event'], reason?: string) => {
    audit.push({ at: toIST(now), appointment_id, event, ...(reason ? { reason } : {}) });
  };

  const slotStart = (a: Appointment) => Date.parse(a.slot_start);
  const day = (a: Appointment) => a.slot_start.slice(0, 10);

  function previous(a: Appointment): Appointment | undefined {
    return [...appointments.values()].find((p) => p.doctor_id === a.doctor_id && day(p) === day(a) && p.queue_position === a.queue_position - 1);
  }

  /** Earlier of (slot − 10 min) or the previous patient finishing, never before slot − 30 min. */
  function unlockAt(a: Appointment): number {
    const start = slotStart(a);
    let at = start - 10 * MIN;
    const prev = previous(a);
    if (prev?.status === 'completed' && prev.completed_at !== undefined) at = Math.min(at, prev.completed_at);
    return Math.max(at, start - 30 * MIN);
  }

  const deleteBy = (a: Appointment) => slotStart(a) + (a.slot_minutes + 120) * MIN;

  function remove(id: string, reason: string) {
    if (briefs.delete(id)) {
      log(id, reason === 'withdrawn' ? 'withdrawn' : 'deleted', reason);
      unlockLogged.delete(id);
    }
  }

  /** Hard-deletes every brief whose time is up or whose appointment is over. Runs on every read. */
  function sweep() {
    for (const id of [...briefs.keys()]) {
      const a = appointments.get(id);
      if (!a) remove(id, 'appointment missing');
      else if (a.status === 'cancelled') remove(id, 'cancelled');
      else if (a.status === 'no_show') remove(id, 'no-show');
      else if (a.status === 'completed') remove(id, 'consultation ended');
      else if (now >= deleteBy(a)) remove(id, 'deadline passed');
      else if (now >= unlockAt(a) && !unlockLogged.has(id)) {
        unlockLogged.add(id);
        log(id, 'unlocked');
      }
    }
  }

  function briefState(id: string): 'none' | 'locked' | 'unlocked' | 'opened' {
    const b = briefs.get(id);
    const a = appointments.get(id);
    if (!b || !a) return 'none';
    if (now < unlockAt(a)) return 'locked';
    return b.opened ? 'opened' : 'unlocked';
  }

  function intakeStatus(id: string): IntakeStatus {
    const state = briefState(id);
    // The state only, never the content: what she sent is not readable back before (or after) unlock.
    if (state !== 'none') return { status: state === 'locked' ? 'locked' : 'unlocked' };
    const a = appointments.get(id);
    if (a) return a.status === 'booked' && now < slotStart(a) ? { status: 'none' } : { status: 'none', closed: true };
    if (id !== PATIENT_APPOINTMENT_ID) return { status: 'none' };
    return canBook(BOOKING_SLOTS[0]) ? { status: 'none', unbooked: true } : { status: 'none', closed: true };
  }

  return {
    reset,
    audit: () => audit.slice(),

    ops(): OpsMetrics {
      sweep();
      const ids = (event: AuditEntry['event']) => new Set(audit.filter((e) => e.event === event).map((e) => e.appointment_id));
      const count = (event: AuditEntry['event']) => audit.filter((e) => e.event === event).length;
      const opened = ids('opened');
      const unlocked = new Set([...ids('unlocked'), ...opened]);
      return {
        booked: appointments.size,
        created: count('created'),
        opened: opened.size,
        deleted: count('deleted'),
        withdrawn: count('withdrawn'),
        open_rate_pct: unlocked.size ? Math.round((opened.size / unlocked.size) * 100) : null,
        helpful_yes: [...helpful.values()].filter(Boolean).length,
        helpful_total: helpful.size,
        audit: audit.slice(-50),
        phrase_queue: [...phrases.entries()].map(([phrase, v]) => ({ phrase, clinical_term: v.clinical_term, count: v.seen.size })).sort((x, y) => y.count - x.count),
      };
    },

    feedback(body: unknown): Result<{ ok: true } | { error: string }> {
      const a = appointmentFrom(body);
      const value = (body as { helpful?: unknown })?.helpful;
      if (!a) return { code: 404, body: { error: 'no such appointment' } };
      if (typeof value !== 'boolean') return { code: 400, body: { error: 'helpful must be true or false' } };
      if (!audit.some((e) => e.appointment_id === a.appointment_id && e.event === 'opened')) return { code: 409, body: { error: 'brief not opened' } };
      helpful.set(a.appointment_id, value);
      return { code: 200, body: { ok: true } };
    },

    demoState(): DemoState {
      return { now: toIST(now), location_state: location };
    },

    setDemoState(partial: unknown): Result<DemoState | { error: string }> {
      const p = (partial ?? {}) as Partial<DemoState>;
      // Both are checked before either is stored.
      let t: number | undefined;
      if (p.now !== undefined) {
        t = typeof p.now === 'string' && ISO_2026.test(p.now) ? Date.parse(p.now) : NaN;
        if (Number.isNaN(t)) return { code: 400, body: { error: 'now must be an ISO time in 2026' } };
      }
      if (p.location_state !== undefined && !LOCATIONS.includes(p.location_state)) return { code: 400, body: { error: 'unknown location' } };
      if (t !== undefined) now = t;
      if (p.location_state !== undefined) location = p.location_state;
      sweep();
      return { code: 200, body: { now: toIST(now), location_state: location } };
    },

    /** How often the demo was reset: anything kept outside the store from before a reset is stale. */
    resets: () => resetCount,

    approve(body: unknown): Result<IntakeStatus | { error: string }> {
      if (!isBriefInput(body)) return { code: 400, body: { error: 'bad brief' } };
      sweep();
      const a = appointments.get(body.appointment_id);
      if (!a) return { code: 404, body: { error: 'no such appointment' } };
      if (a.status !== 'booked') return { code: 409, body: { error: 'appointment is not open' } };
      if (now >= slotStart(a)) return { code: 409, body: { error: 'past slot start' } };
      const state = briefState(a.appointment_id);
      if (state === 'unlocked' || state === 'opened') return { code: 409, body: { error: 'already unlocked' } };
      const previousBrief = briefs.get(a.appointment_id);
      const input = sanitise(body);
      const updates = previousBrief?.updates.slice() ?? [];
      const added = previousBrief && difference(previousBrief.input, input);
      if (added) updates.push({ at: toIST(now), ...added });
      briefs.set(a.appointment_id, { input, created_at: now, opened: false, updates });
      log(a.appointment_id, previousBrief ? 'updated' : 'created');
      for (const t of body.terms) {
        // Only a phrase from our own dictionary is kept, never words typed or modelled from her speech.
        const entry = t.confidence === 'Low' && t.source === 'dictionary' ? GLOSSARY.find((g) => g.phrase === t.her_phrase) : undefined;
        if (!entry) continue;
        const kept = phrases.get(entry.phrase) ?? { clinical_term: entry.clinical_term, seen: new Set<string>() };
        kept.seen.add(a.appointment_id);
        phrases.set(entry.phrase, kept);
      }
      sweep(); // a brief sent after unlock time is unlocked on arrival
      // The status only: the brief she just sent is not sent back over the wire.
      return { code: 200, body: { status: intakeStatus(a.appointment_id).status } };
    },

    /** Something she forgot: only the addition arrives, and it is merged into what she already sent. */
    add(body: unknown): Result<IntakeStatus | { error: string }> {
      if (!isBriefInput(body)) return { code: 400, body: { error: 'bad brief' } };
      sweep();
      const prior = briefs.get(body.appointment_id);
      if (!prior) return { code: 404, body: { error: 'nothing sent to add to' } };
      const addition = sanitise(body);
      // A hash, so her words are not held a second time.
      const sent = createHash('sha256').update(JSON.stringify(addition)).digest('hex');
      if (prior.last_addition === sent) return this.status(addition.appointment_id);
      const result = this.approve(mergeAddition(prior.input, addition));
      if (result.code === 200) briefs.get(addition.appointment_id)!.last_addition = sent;
      return result;
    },

    status(id: string): Result<IntakeStatus> {
      sweep();
      return { code: 200, body: intakeStatus(id) };
    },

    withdraw(body: unknown): Result<IntakeStatus | { error: string }> {
      const id = (body as { appointment_id?: unknown })?.appointment_id;
      if (typeof id !== 'string') return { code: 400, body: { error: 'appointment_id required' } };
      sweep();
      const state = briefState(id);
      if (state === 'unlocked' || state === 'opened') return { code: 409, body: { error: 'already unlocked' } };
      remove(id, 'withdrawn');
      return { code: 200, body: { status: 'none' } };
    },

    schedule(): ScheduleRow[] {
      sweep();
      return [...appointments.values()]
        .sort((x, y) => slotStart(x) - slotStart(y))
        .map((a) => {
          const state = briefState(a.appointment_id);
          const row: ScheduleRow = {
            appointment_id: a.appointment_id,
            patient_name: a.patient_name,
            slot_start: a.slot_start,
            queue_position: a.queue_position,
            status: a.status,
            intake: state === 'opened' ? 'unlocked' : state,
          };
          if (state !== 'none') row.unlock_at = toIST(unlockAt(a));
          return row;
        });
    },

    doctorBrief(id: string): Result<DoctorBrief | { unlock_at: string } | { error: string }> {
      sweep();
      const a = appointments.get(id);
      const b = briefs.get(id);
      if (!a || !b) return { code: 404, body: { error: 'no brief' } };
      if (briefState(id) === 'locked') return { code: 423, body: { unlock_at: toIST(unlockAt(a)) } };
      if (!b.opened) {
        b.opened = true;
        log(id, 'opened');
      }
      const { summary_patient: _hidden, coverage, ...rest } = b.input;
      void _hidden;
      return {
        code: 200,
        body: {
          ...rest,
          ...(b.updates.length ? { updates: b.updates } : {}),
          // Nothing shows that she removed something: "removed" reads as "not asked".
          coverage: coverage.map((c) => ({ ...c, status: c.status === 'removed' ? 'not_asked' : c.status, answer: c.status === 'covered' ? c.answer : '' })),
          state: 'opened',
          unlock_at: toIST(unlockAt(a)),
          delete_by: toIST(deleteBy(a)),
        },
      };
    },

    start(body: unknown): Result<{ ok: true } | { error: string }> {
      const a = appointmentFrom(body);
      if (!a) return { code: 404, body: { error: 'no such appointment' } };
      if (a.status !== 'booked') return { code: 409, body: { error: 'appointment is not open' } };
      sweep();
      // A consultation would delete a brief she sent before the doctor could read it.
      if (briefState(a.appointment_id) === 'locked') return { code: 409, body: { error: 'brief still locked' } };
      // Starting the next patient without ending this one ends it, and deletes its brief.
      for (const other of appointments.values()) {
        if (other !== a && other.doctor_id === a.doctor_id && other.status === 'in_consult') {
          other.status = 'completed';
          other.completed_at = now;
          remove(other.appointment_id, 'next consultation started');
        }
      }
      a.status = 'in_consult';
      sweep();
      return { code: 200, body: { ok: true } };
    },

    end(body: unknown): Result<{ ok: true } | { error: string }> {
      const a = appointmentFrom(body);
      if (!a) return { code: 404, body: { error: 'no such appointment' } };
      a.status = 'completed';
      a.completed_at = now;
      remove(a.appointment_id, 'consultation ended');
      sweep();
      return { code: 200, body: { ok: true } };
    },

    setAppointmentStatus(body: unknown): Result<{ ok: true } | { error: string }> {
      const a = appointmentFrom(body);
      const status = (body as { status?: unknown })?.status;
      if (!a) return { code: 404, body: { error: 'no such appointment' } };
      const allowed: AptStatus[] = ['booked', 'in_consult', 'completed', 'cancelled', 'no_show'];
      if (!allowed.includes(status as AptStatus)) return { code: 400, body: { error: 'bad status' } };
      a.status = status as AptStatus;
      if (a.status === 'completed') a.completed_at = now;
      else delete a.completed_at;
      sweep();
      return { code: 200, body: { ok: true } };
    },

    /** Demo switch: she has no appointment yet, so the voice flow offers her one. */
    setUnbooked(unbooked: boolean): void {
      sweep();
      remove(PATIENT_APPOINTMENT_ID, 'appointment changed');
      appointments.delete(PATIENT_APPOINTMENT_ID);
      prescriptions.delete(PATIENT_APPOINTMENT_ID);
      if (!unbooked) {
        const seed = APPOINTMENTS.find((a) => a.appointment_id === PATIENT_APPOINTMENT_ID)!;
        appointments.set(PATIENT_APPOINTMENT_ID, { ...seed, status: 'booked' });
      }
    },

    book(body: unknown): Result<{ ok: true } | { error: string }> {
      const { appointment_id, slot_start } = (body ?? {}) as { appointment_id?: unknown; slot_start?: unknown };
      if (appointment_id !== PATIENT_APPOINTMENT_ID) return { code: 404, body: { error: 'no such patient' } };
      if (!BOOKING_SLOTS.includes(slot_start as (typeof BOOKING_SLOTS)[number])) return { code: 400, body: { error: 'not an offered time' } };
      sweep();
      if (appointments.has(appointment_id)) return { code: 409, body: { error: 'already booked' } };
      if (!canBook(slot_start as string)) return { code: 409, body: { error: 'time has passed' } };
      const seed = APPOINTMENTS.find((a) => a.appointment_id === appointment_id)!;
      const appointment: Appointment = { ...seed, doctor_id: DOCTOR.id, slot_start: slot_start as string, status: 'booked', queue_position: 0 };
      appointment.queue_position = 1 + [...appointments.values()].filter((p) => day(p) === day(appointment)).length;
      appointments.set(appointment_id, appointment);
      log(appointment_id, 'booked');
      return { code: 200, body: { ok: true } };
    },

    prescribe(body: unknown): Result<{ ok: true } | { error: string }> {
      const a = appointmentFrom(body);
      if (!a) return { code: 404, body: { error: 'no such appointment' } };
      const items = (body as { items?: unknown }).items;
      if (!Array.isArray(items) || items.length > 20 || !items.every(isItem)) return { code: 400, body: { error: 'bad prescription' } };
      // Also after the consultation, so a mistake can still be corrected.
      if (a.status === 'cancelled' || a.status === 'no_show') return { code: 409, body: { error: 'appointment is not open' } };
      const prior = prescriptions.get(a.appointment_id);
      const sold = new Set(prior?.dispensed.map((d) => d.item_id));
      // A line with a sale against it stays exactly as it was sold; a change to one is refused, not dropped.
      const changed = (items as (PrescriptionItem & { item_id?: unknown })[]).some((x) => {
        const old = sold.has(String(x.item_id)) && prior?.items.find((p) => p.item_id === x.item_id);
        return old && JSON.stringify(cleanItem(old)) !== JSON.stringify(cleanItem(x));
      });
      if (changed) return { code: 409, body: { error: 'the pharmacy has already sold one of these lines' } };
      const kept = prior?.items.filter((x) => sold.has(x.item_id)) ?? [];
      const fresh = (items as (PrescriptionItem & { item_id?: unknown })[])
        .filter((x) => !sold.has(String(x.item_id)))
        .map((x) => {
          const clean = cleanItem(x);
          // Only an unchanged line keeps its id: a stale pharmacy screen must not sell a changed one.
          const same = prior?.items.find((p) => p.item_id === x.item_id && JSON.stringify(cleanItem(p)) === JSON.stringify(clean));
          return { item_id: same?.item_id ?? `item-${randomUUID()}`, ...clean };
        });
      if (!kept.length && !fresh.length) {
        // Every line removed: the prescription is cancelled, if there was one.
        if (!prior) return { code: 400, body: { error: 'bad prescription' } };
        prescriptions.delete(a.appointment_id);
        log(a.appointment_id, 'prescribed');
        return { code: 200, body: { ok: true } };
      }
      prescriptions.set(a.appointment_id, {
        prescription_id: prior?.prescription_id ?? `rx-${randomUUID()}`,
        appointment_id: a.appointment_id,
        patient_name: a.patient_name,
        written_at: toIST(now),
        items: [...kept, ...fresh],
        dispensed: prior?.dispensed ?? [],
        requests: prior?.requests ?? new Set<string>(),
      });
      log(a.appointment_id, 'prescribed');
      return { code: 200, body: { ok: true } };
    },

    /** What the doctor has saved, so it loads back into the form. */
    saved(id: string): { items: NonNullable<CareView['prescription']>['items'] } {
      const p = prescriptions.get(id);
      return { items: p ? careItems(p) : [] };
    },

    pharmacyList(): PharmacyPrescription[] {
      // Built field by field, so a field added to a prescription never reaches the pharmacy by accident.
      return [...prescriptions.values()].map((p) => ({
        prescription_id: p.prescription_id,
        patient_name: p.patient_name,
        written_at: p.written_at,
        items: p.items.map((x) => dispensing(p, x)),
        history: p.dispensed.map(({ at, item_id, units }) => ({ at, item_id, units })),
      }));
    },

    dispense(body: unknown): Result<{ ok: true } | { error: string }> {
      const { prescription_id, item_id, units, request_id } = (body ?? {}) as { prescription_id?: unknown; item_id?: unknown; units?: unknown; request_id?: unknown };
      const p = [...prescriptions.values()].find((x) => x.prescription_id === prescription_id);
      const item = p?.items.find((x) => x.item_id === item_id);
      if (!p || !item) return { code: 404, body: { error: 'no such medicine' } };
      const request = typeof request_id === 'string' && request_id.length <= 100 ? request_id : undefined;
      if (request && p.requests.has(request)) return { code: 200, body: { ok: true } };
      const { remaining } = dispensing(p, item);
      if (!Number.isInteger(units) || (units as number) < 1 || (units as number) > remaining) return { code: 400, body: { error: `between 1 and ${remaining}` } };
      p.dispensed.push({ at: toIST(now), item_id: item.item_id, units: units as number });
      if (request) p.requests.add(request);
      log(p.appointment_id, 'dispensed');
      return { code: 200, body: { ok: true } };
    },

    /** Takes back the latest sale, for one recorded by mistake. */
    undoSale(body: unknown): Result<{ ok: true } | { error: string }> {
      const id = (body as { prescription_id?: unknown })?.prescription_id;
      const p = [...prescriptions.values()].find((x) => x.prescription_id === id);
      if (!p) return { code: 404, body: { error: 'no such prescription' } };
      if (!p.dispensed.pop()) return { code: 409, body: { error: 'nothing to undo' } };
      log(p.appointment_id, 'sale_undone');
      return { code: 200, body: { ok: true } };
    },

    carePatients(): CarePatient[] {
      const names = new Map<string, string>();
      for (const a of appointments.values()) names.set(a.appointment_id, a.patient_name);
      if (!appointments.has(PATIENT_APPOINTMENT_ID)) names.set(PATIENT_APPOINTMENT_ID, APPOINTMENTS.find((a) => a.appointment_id === PATIENT_APPOINTMENT_ID)!.patient_name);
      for (const p of prescriptions.values()) names.set(p.appointment_id, p.patient_name);
      return [...names].map(([patient_id, patient_name]) => ({ patient_id, patient_name }));
    },

    careView(id: string): Result<CareView | { error: string }> {
      sweep();
      const patient = this.carePatients().find((p) => p.patient_id === id);
      if (!patient) return { code: 404, body: { error: 'no such patient' } };
      const view: CareView = { ...patient };
      const a = appointments.get(id);
      const state = briefState(id);
      if (a) view.appointment = { slot_start: a.slot_start, status: a.status, intake: state === 'opened' ? 'unlocked' : state };
      const p = prescriptions.get(id);
      if (p) {
        view.prescription = { written_at: p.written_at, items: careItems(p) };
      }
      return { code: 200, body: view };
    },
  };

  /** Has the time not yet come? The voice line says "tomorrow", so only from the day before. */
  function canBook(slot: string) {
    return toIST(now).slice(0, 10) < slot.slice(0, 10);
  }

  function careItems(p: StoredPrescription) {
    return p.items.map((x) => ({ ...dispensing(p, x), purpose_id: x.purpose_id }));
  }

  function dispensing(p: StoredPrescription, x: StoredItem) {
    const sold = p.dispensed.filter((d) => d.item_id === x.item_id).reduce((n, d) => n + d.units, 0);
    const { item_id, medicine, morning, afternoon, night, custom_times, food, days, units, unit } = x;
    return { item_id, medicine, morning, afternoon, night, ...(custom_times ? { custom_times } : {}), food, days, units, unit, sold, remaining: units - sold };
  }

  function appointmentFrom(body: unknown): Appointment | undefined {
    const id = (body as { appointment_id?: unknown })?.appointment_id;
    return typeof id === 'string' ? appointments.get(id) : undefined;
  }
}

// ---------- validation ----------

const ISO_2026 = /^2026-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/;

const str = (v: unknown, max = 4000): v is string => typeof v === 'string' && v.length <= max;

function isBriefInput(b: unknown): b is BriefInput {
  if (!b || typeof b !== 'object') return false;
  const x = b as Record<string, unknown>;
  if (!str(x.appointment_id, 100) || !str(x.language_spoken, 100) || !str(x.summary_patient) || !str(x.summary_en)) return false;
  if (typeof x.urgent_flag !== 'boolean' || (x.urgent_reason !== undefined && !str(x.urgent_reason, 300))) return false;
  if (!Array.isArray(x.terms) || x.terms.length > 100 || !Array.isArray(x.coverage) || x.coverage.length > 100) return false;
  const confidences = ['High', 'Medium', 'Low'];
  const terms = x.terms.every((t: Record<string, unknown>) => t && str(t.her_phrase, 200) && str(t.clinical_term, 200) && confidences.includes(t.confidence as string) && (t.source === 'dictionary' || t.source === 'model'));
  const statuses = ['covered', 'did_not_share', 'not_asked', 'removed'];
  const coverage = x.coverage.every((c: Record<string, unknown>) => c && str(c.item_id, 20) && str(c.label_en, 200) && statuses.includes(c.status as string) && str(c.answer, 1000));
  return terms && coverage;
}

const whole = (v: unknown, min: number, max: number) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const isDose = (v: unknown) => typeof v === 'number' && v >= 0 && v <= 4 && Number.isInteger(v * 2);

function isItem(v: unknown): v is PrescriptionItem {
  if (!v || typeof v !== 'object') return false;
  const x = v as Record<string, unknown>;
  const times = x.custom_times;
  if (times !== undefined && !(Array.isArray(times) && times.length <= 8 && times.every((t) => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t)))) return false;
  return (
    str(x.medicine, 120) && x.medicine.trim().length > 0 &&
    isDose(x.morning) && isDose(x.afternoon) && isDose(x.night) &&
    Boolean((x.morning as number) + (x.afternoon as number) + (x.night as number) || (times as string[] | undefined)?.length) &&
    Object.hasOwn(care.food, String(x.food)) && Object.hasOwn(care.units, String(x.unit)) &&
    whole(x.days, 1, 365) && whole(x.units, 1, 100) &&
    (x.purpose_id === null || care.purposes.some((p) => p.id === x.purpose_id))
  );
}

function cleanItem(x: PrescriptionItem): PrescriptionItem {
  const { medicine, morning, afternoon, night, custom_times, food, days, units, unit, purpose_id } = x;
  return { medicine: medicine.trim(), morning, afternoon, night, ...(custom_times?.length ? { custom_times } : {}), food, days, units, unit, purpose_id };
}

/** What a replaced brief adds, or nothing. */
function difference(before: BriefInput, after: BriefInput): Omit<BriefUpdate, 'at'> | undefined {
  const text = (after.summary_en.startsWith(before.summary_en) ? after.summary_en.slice(before.summary_en.length) : after.summary_en === before.summary_en ? '' : after.summary_en)
    .trim()
    .replace(/^Added later:\s*/, '');
  const known = new Set(before.terms.map((t) => t.clinical_term));
  const answered = new Map(before.coverage.map((c) => [c.item_id, c.status === 'covered' ? c.answer : null]));
  const new_terms = after.terms.filter((t) => !known.has(t.clinical_term)).map((t) => t.her_phrase);
  const new_item_ids = after.coverage.filter((c) => c.status === 'covered' && c.answer !== answered.get(c.item_id)).map((c) => c.item_id);
  return text || new_terms.length || new_item_ids.length ? { summary_en: text, new_terms, new_item_ids } : undefined;
}

/** Keeps only the contract's fields. */
function sanitise(b: BriefInput): BriefInput {
  const out: BriefInput = {
    appointment_id: b.appointment_id,
    language_spoken: b.language_spoken,
    summary_patient: b.summary_patient,
    summary_en: b.summary_en,
    terms: b.terms.map(({ her_phrase, clinical_term, confidence, source }) => ({ her_phrase, clinical_term, confidence, source })),
    coverage: b.coverage.map(({ item_id, label_en, status, answer }) => ({ item_id, label_en, status, answer: status === 'covered' ? answer : '' })),
    urgent_flag: b.urgent_flag,
  };
  if (b.urgent_reason) out.urgent_reason = b.urgent_reason;
  return out;
}

export type Store = ReturnType<typeof createStore>;
export const store = createStore();

// ---------- one demo per browser ----------
// On a shared live link every mentor gets their own clock, schedule and briefs, so one person's
// intake, Reset or clock change never reaches another. The id is random and held in the browser.

const SESSION_ID = /^[A-Za-z0-9_-]{16,64}$/;
const SESSION_IDLE_MS = 2 * 60 * 60_000;
const MAX_SESSIONS = 1000;
const sessions = new Map<string, { store: Store; seen: number }>();

/** The session id a request carries, if it is well formed. */
export function sessionOf(req: { get(name: string): string | undefined }): string | undefined {
  const id = req.get('x-demo-session');
  return id && SESSION_ID.test(id) ? id : undefined;
}

/**
 * The store for the browser that sent the request. Without a session id, the shared one. With the phone
 * line on, everyone shares it too: a call has no browser, and its intake must reach the doctor's screen.
 */
export function storeFor(req: { get(name: string): string | undefined }, now = Date.now()): Store {
  const id = sessionOf(req);
  if (!id || process.env.PHONE_STREAM_SECRET?.trim()) return store;
  for (const [key, s] of sessions) if (now - s.seen > SESSION_IDLE_MS) sessions.delete(key);
  let s = sessions.get(id);
  if (!s) {
    if (sessions.size >= MAX_SESSIONS) {
      const oldest = [...sessions.entries()].sort((x, y) => x[1].seen - y[1].seen)[0];
      if (oldest) sessions.delete(oldest[0]);
    }
    s = { store: createStore(), seen: now };
    sessions.set(id, s);
  }
  s.seen = now;
  return s.store;
}
