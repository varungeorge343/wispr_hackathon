import { useCallback, useEffect, useState } from 'react';
import { DOCTOR } from '../../../shared/seed';
import type { CoverageItem, DemoState, DoctorBrief, ScheduleRow, Term } from '../../../shared/types';
import './doctor.css';

// Dev B: schedule and brief (v4 sections 2.4, 6 and 16).

const WALKTHROUGH_KEY = 'intake-walkthrough-seen';

/** "16:20" from an ISO string with +05:30, shown as "4:20". */
export function clockTime(iso: string): string {
  const h = Number(iso.slice(11, 13));
  const m = iso.slice(14, 16);
  return `${h % 12 === 0 ? 12 : h % 12}:${m}`;
}
const ampm = (iso: string) => `${clockTime(iso)} ${Number(iso.slice(11, 13)) >= 12 ? 'pm' : 'am'}`;

async function post(url: string, body: unknown) {
  return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

type BriefView =
  | { kind: 'none' }
  | { kind: 'loading'; id: string }
  | { kind: 'locked'; id: string; unlock_at: string }
  | { kind: 'gone'; id: string; why: string }
  | { kind: 'open'; id: string; brief: DoctorBrief };

const STATUS_LABEL: Record<ScheduleRow['status'], string> = {
  booked: 'Booked',
  in_consult: 'In consultation',
  completed: 'Completed',
  cancelled: 'Cancelled',
  no_show: 'No-show',
};

export default function DoctorView() {
  const [rows, setRows] = useState<ScheduleRow[]>([]);
  const [demo, setDemo] = useState<DemoState | null>(null);
  const [view, setView] = useState<BriefView>({ kind: 'none' });
  const [walkthrough, setWalkthrough] = useState(false);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    try {
      const [s, d] = await Promise.all([fetch('/api/doctor/schedule'), fetch('/api/demo/state')]);
      if (!s.ok || !d.ok) throw new Error();
      const schedule = (await s.json()) as ScheduleRow[];
      setRows(schedule);
      setDemo((await d.json()) as DemoState);
      setError('');
      if (schedule.some((r) => r.intake !== 'none') && !localStorage.getItem(WALKTHROUGH_KEY)) setWalkthrough(true);
      // An open brief disappears the moment it is deleted anywhere.
      setView((v) => {
        if (v.kind !== 'open' && v.kind !== 'locked') return v;
        const r = schedule.find((x) => x.appointment_id === v.id);
        if (!r || r.intake === 'none') return { kind: 'gone', id: v.id, why: 'This brief has been deleted.' };
        if (v.kind === 'locked' && r.intake === 'unlocked') return { kind: 'loading', id: v.id };
        return v;
      });
    } catch {
      setError('Cannot reach the server.');
    }
  }, []);

  useEffect(() => {
    void refresh();
    const t = setInterval(refresh, 2000);
    return () => clearInterval(t);
  }, [refresh]);

  const openBrief = (id: string) => setView({ kind: 'loading', id });

  const loadingId = view.kind === 'loading' ? view.id : null;
  useEffect(() => {
    if (!loadingId) return;
    let live = true;
    void (async () => {
      const res = await fetch(`/api/doctor/brief/${loadingId}`);
      if (!live) return;
      if (res.status === 423) setView({ kind: 'locked', id: loadingId, unlock_at: ((await res.json()) as { unlock_at: string }).unlock_at });
      else if (res.ok) setView({ kind: 'open', id: loadingId, brief: (await res.json()) as DoctorBrief });
      else setView({ kind: 'gone', id: loadingId, why: 'There is no intake for this appointment.' });
    })();
    return () => {
      live = false;
    };
  }, [loadingId]);

  const start = async (id: string) => {
    await post('/api/doctor/start', { appointment_id: id });
    void refresh();
  };
  const end = async (id: string) => {
    await post('/api/doctor/end', { appointment_id: id });
    setView((v) => ('id' in v && v.id === id ? { kind: 'gone', id, why: 'Consultation ended. The brief has been deleted.' } : v));
    void refresh();
  };

  const closeWalkthrough = () => {
    localStorage.setItem(WALKTHROUGH_KEY, '1');
    setWalkthrough(false);
  };

  return (
    <section className="doctor">
      <header className="doctor__head">
        <div>
          <h1>{DOCTOR.name}</h1>
          <p className="doctor__sub">Gynaecology OPD · today</p>
        </div>
        {demo && <p className="doctor__clock" aria-label="Current time">{ampm(demo.now)}</p>}
      </header>
      {error && <p className="doctor__error" role="alert">{error}</p>}

      <div className="doctor__grid">
        <ol className="schedule" aria-label="Today's appointments">
          {rows.map((r) => (
            <li key={r.appointment_id} className={`appt appt--${r.status}`} aria-current={'id' in view && view.id === r.appointment_id ? 'true' : undefined}>
              <div className="appt__time">{clockTime(r.slot_start)}</div>
              <div className="appt__main">
                <div className="appt__name">
                  {r.patient_name} <span className="appt__queue">#{r.queue_position}</span>
                </div>
                <div className="appt__status">{STATUS_LABEL[r.status]}</div>
                <Badge row={r} onOpen={() => openBrief(r.appointment_id)} />
              </div>
              <div className="appt__actions">
                {r.status === 'booked' && (
                  <button type="button" className="btn btn--quiet" onClick={() => start(r.appointment_id)}>
                    Start consultation
                  </button>
                )}
                {r.status === 'in_consult' && (
                  <button type="button" className="btn btn--end" onClick={() => end(r.appointment_id)}>
                    End consultation
                  </button>
                )}
              </div>
            </li>
          ))}
        </ol>

        <div className="brief-pane">
          <BriefPanel view={view} rows={rows} onEnd={end} onHelp={() => setWalkthrough(true)} />
        </div>
      </div>

      {walkthrough && <Walkthrough onClose={closeWalkthrough} />}
    </section>
  );
}

function Badge({ row, onOpen }: { row: ScheduleRow; onOpen: () => void }) {
  if (row.intake === 'none') return null;
  if (row.intake === 'locked') {
    return <span className="badge badge--locked">Intake ready, unlocks {row.unlock_at ? clockTime(row.unlock_at) : ''}</span>;
  }
  return (
    <button type="button" className="badge badge--open" onClick={onOpen}>
      Open intake
    </button>
  );
}

function BriefPanel({ view, rows, onEnd, onHelp }: { view: BriefView; rows: ScheduleRow[]; onEnd: (id: string) => void; onHelp: () => void }) {
  if (view.kind === 'none') {
    return (
      <div className="brief brief--empty">
        <p>Select <strong>Open intake</strong> on an appointment to read the patient's brief.</p>
        <p className="muted">Briefs unlock shortly before each appointment and are deleted when the consultation ends.</p>
      </div>
    );
  }
  if (view.kind === 'loading') return <div className="brief brief--empty">Loading…</div>;
  if (view.kind === 'locked') {
    return <div className="brief brief--empty">This intake is locked until {clockTime(view.unlock_at)}. Nothing about it can be read before then.</div>;
  }
  if (view.kind === 'gone') return <div className="brief brief--empty">{view.why}</div>;

  const { brief } = view;
  const name = rows.find((r) => r.appointment_id === view.id)?.patient_name ?? 'Patient';
  const notAsked = brief.coverage.filter((c) => c.status === 'not_asked');
  const confirm = brief.terms.filter((t) => t.confidence === 'Low');

  return (
    <article className="brief" aria-label={`Intake brief for ${name}`}>
      <p className="banner banner--info">Patient-reported summary. Not a diagnosis.</p>
      {brief.urgent_flag && (
        <p className="banner banner--urgent" role="alert">
          Patient described {brief.urgent_reason ?? 'an urgent symptom'}. She was advised to seek same-day care.
        </p>
      )}
      <p className="tip">Start from this summary. Confirm what is marked Confirm. Ask only what is under Still to ask.</p>

      <h2 className="brief__title">
        {name} <span className="muted">· spoke {brief.language_spoken}</span>
      </h2>

      {(notAsked.length > 0 || confirm.length > 0) && (
        <section className="still" aria-labelledby="still-h">
          <h3 id="still-h">Still to ask</h3>
          <ul>
            {confirm.map((t) => (
              <li key={t.her_phrase}>
                <span className="tag tag--confirm">Confirm</span> You mentioned “{t.her_phrase}” ({t.clinical_term}). Is that right?
              </li>
            ))}
            {notAsked.map((c) => (
              <li key={c.item_id}>{c.label_en}</li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="sum-h">
        <h3 id="sum-h">Summary (English, as she approved it)</h3>
        <p className="summary">{brief.summary_en}</p>
        {brief.terms.length > 0 && (
          <ul className="terms">
            {brief.terms.map((t) => (
              <TermLine key={t.her_phrase} term={t} />
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="hist-h">
        <h3 id="hist-h">History checklist</h3>
        <Checklist coverage={brief.coverage} />
      </section>

      <p className="legend">
        <span className="tag tag--covered">Covered</span> <span className="tag tag--dns">Patient did not share</span>{' '}
        <span className="tag tag--na">Not asked</span> <span className="tag tag--confirm">Confirm</span>
      </p>

      <footer className="brief__foot">
        <p>Available until you end this consultation. Deleted afterwards.</p>
        <p className="muted">
          The question bank and phrase glossary are not clinically validated. Terms are matched from a phrase list, not by a model.{' '}
          <button type="button" className="link" onClick={onHelp}>
            How this brief works
          </button>
        </p>
        <button type="button" className="btn btn--end" onClick={() => onEnd(view.id)}>
          End consultation
        </button>
      </footer>
    </article>
  );
}

function TermLine({ term }: { term: Term }) {
  return (
    <li className={`term term--${term.confidence.toLowerCase()}`}>
      <span className="term__phrase">{term.her_phrase}</span> → {term.clinical_term} <span className="term__conf">({term.confidence})</span>
      {term.confidence === 'Low' && <span className="tag tag--confirm">Confirm with patient</span>}
    </li>
  );
}

const SECTIONS: { title: string; ids: RegExp }[] = [
  { title: 'Complaint and duration', ids: /^C[1-4]$/ },
  { title: 'How it is changing, what helps or worsens it', ids: /^C[56]$/ },
  { title: 'Associated symptoms', ids: /^(C9|D\d|P\d|U\d|F\d|L\d|M[34])$/ },
  { title: 'Periods, pregnancy and partner', ids: /^(B[1-6]|S1)$/ },
  { title: 'Medical background', ids: /^B(7|8|9|1[01])$/ },
  { title: 'Treatment so far', ids: /^C[78]$/ },
];
const STATUS_TEXT = { covered: 'Covered', did_not_share: 'Patient did not share', not_asked: 'Not asked' } as const;

function Checklist({ coverage }: { coverage: DoctorBrief['coverage'] }) {
  return (
    <div className="checklist">
      {SECTIONS.map((sec) => {
        const items = coverage.filter((c) => sec.ids.test(c.item_id));
        if (!items.length) return null;
        return (
          <div key={sec.title} className="checklist__sec">
            <h4>{sec.title}</h4>
            <ul>
              {items.map((c) => (
                <CheckLine key={c.item_id} item={c} />
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

function CheckLine({ item }: { item: Omit<CoverageItem, 'status'> & { status: keyof typeof STATUS_TEXT } }) {
  const cls = item.status === 'covered' ? 'covered' : item.status === 'did_not_share' ? 'dns' : 'na';
  return (
    <li className="check">
      <span className="check__label">{item.label_en}</span>
      <span className={`tag tag--${cls}`}>{STATUS_TEXT[item.status]}</span>
      {item.status === 'covered' && item.answer && <span className="check__answer">{item.answer}</span>}
    </li>
  );
}

function Walkthrough({ onClose }: { onClose: () => void }) {
  return (
    <div className="walk" role="dialog" aria-modal="true" aria-labelledby="walk-h">
      <div className="walk__card">
        <h2 id="walk-h">Before your first intake brief</h2>
        <ol>
          <li>
            <strong>What it is.</strong> Before her visit, the patient spoke privately in her own language. She heard a summary read back and agreed to send it to you only.
          </li>
          <li>
            <strong>Four labels.</strong> <span className="tag tag--covered">Covered</span> she said it. <span className="tag tag--dns">Patient did not share</span> she chose not to; please don't press.{' '}
            <span className="tag tag--na">Not asked</span> ask in person. <span className="tag tag--confirm">Confirm</span> her everyday word may mean more than one thing.
          </li>
          <li>
            <strong>When you can see it.</strong> It unlocks shortly before the appointment and is deleted when you end the consultation.
          </li>
          <li>
            <strong>What you won't see.</strong> No audio, no transcript, and nothing she removed. Ask anything clinically necessary.
          </li>
        </ol>
        <button type="button" className="btn btn--primary" onClick={onClose} autoFocus>
          Got it
        </button>
      </div>
    </div>
  );
}
