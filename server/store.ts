// Dev B: in-memory store, demo clock, unlock and deletion rules (v4 section 5).
// Seed data is in shared/seed.ts. Nothing here is written to disk, and nothing logs content.
import { APPOINTMENTS, INITIAL_DEMO_STATE, type SeedAppointment } from '../shared/seed';
import type { BriefInput, DemoState, DoctorBrief, IntakeStatus, LocationState, OpsMetrics, ScheduleRow } from '../shared/types';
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
}

export interface AuditEntry {
  at: string;
  appointment_id: string;
  event: 'created' | 'updated' | 'unlocked' | 'opened' | 'withdrawn' | 'deleted';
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
  const unlockLogged = new Set<string>();
  // Counts for the operations view. No content: only our own listed phrases, and a yes/no per brief.
  const helpful = new Map<string, boolean>();
  const phrases = new Map<string, { clinical_term: string; seen: Set<string> }>();

  function reset() {
    now = Date.parse(INITIAL_DEMO_STATE.now);
    location = INITIAL_DEMO_STATE.location_state;
    appointments = new Map(APPOINTMENTS.map((a) => [a.appointment_id, { ...a, status: 'booked' as AptStatus }]));
    briefs = new Map();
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

  function previous(a: Appointment): Appointment | undefined {
    return [...appointments.values()].find((p) => p.doctor_id === a.doctor_id && p.queue_position === a.queue_position - 1);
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
    if (state === 'none') return { status: 'none' };
    if (state === 'locked') return { status: 'locked', brief: briefs.get(id)!.input };
    return { status: 'unlocked' };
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
      if (p.now !== undefined) {
        const t = typeof p.now === 'string' ? Date.parse(p.now) : NaN;
        if (Number.isNaN(t)) return { code: 400, body: { error: 'now must be an ISO time' } };
        now = t;
      }
      if (p.location_state !== undefined) {
        if (!LOCATIONS.includes(p.location_state)) return { code: 400, body: { error: 'unknown location' } };
        location = p.location_state;
      }
      sweep();
      return { code: 200, body: { now: toIST(now), location_state: location } };
    },

    approve(body: unknown): Result<IntakeStatus | { error: string }> {
      if (!isBriefInput(body)) return { code: 400, body: { error: 'bad brief' } };
      sweep();
      const a = appointments.get(body.appointment_id);
      if (!a) return { code: 404, body: { error: 'no such appointment' } };
      if (a.status !== 'booked') return { code: 409, body: { error: 'appointment is not open' } };
      if (now >= slotStart(a)) return { code: 409, body: { error: 'past slot start' } };
      const state = briefState(a.appointment_id);
      if (state === 'unlocked' || state === 'opened') return { code: 409, body: { error: 'already unlocked' } };
      const existed = briefs.has(a.appointment_id);
      briefs.set(a.appointment_id, { input: sanitise(body), created_at: now, opened: false });
      log(a.appointment_id, existed ? 'updated' : 'created');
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
        .sort((x, y) => x.queue_position - y.queue_position)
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
  };

  function appointmentFrom(body: unknown): Appointment | undefined {
    const id = (body as { appointment_id?: unknown })?.appointment_id;
    return typeof id === 'string' ? appointments.get(id) : undefined;
  }
}

// ---------- validation ----------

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

/** The store for the browser that sent the request. Without a session id, the shared one. */
export function storeFor(req: { get(name: string): string | undefined }, now = Date.now()): Store {
  const id = sessionOf(req);
  if (!id) return store;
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
