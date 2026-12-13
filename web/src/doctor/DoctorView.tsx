import { useCallback, useEffect, useState } from 'react';
import { DOCTOR } from '../../../shared/seed';
import type { CoverageItem, DemoState, DoctorBrief, ScheduleRow, Term } from '../../../shared/types';
import { askNow, complaint, facts, soapNote } from './brief';
import './doctor.css';
import { api } from '../demoSession';

// Dev B: schedule and brief (v4 sections 2.4, 6 and 16).
// Status is drawn as a dot on a kolam pulli grid: filled = covered, ring = did not share,
// bare grid point = not asked, turmeric ring = confirm. Dot size carries term confidence.

const WALKTHROUGH_KEY = 'intake-walkthrough-seen';

/** "16:20" from an ISO string with +05:30, shown as "4:20". */
export function clockTime(iso: string): string {
  const h = Number(iso.slice(11, 13));
  const m = iso.slice(14, 16);
  return `${h % 12 === 0 ? 12 : h % 12}:${m}`;
}
const ampm = (iso: string) => `${clockTime(iso)} ${Number(iso.slice(11, 13)) >= 12 ? 'pm' : 'am'}`;

async function post(url: string, body: unknown) {
  return api(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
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

type Mark = 'covered' | 'dns' | 'na' | 'confirm';
function Dot({ mark, size = 'md', label }: { mark: Mark; size?: 'sm' | 'md' | 'lg'; label?: string }) {
  return <span className={`dot dot--${mark} dot--${size}`} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} />;
}

export default function DoctorView() {
  const [rows, setRows] = useState<ScheduleRow[]>([]);
  const [demo, setDemo] = useState<DemoState | null>(null);
  const [view, setView] = useState<BriefView>({ kind: 'none' });
  const [walkthrough, setWalkthrough] = useState(false);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    try {
      const [s, d] = await Promise.all([api('/api/doctor/schedule'), api('/api/demo/state')]);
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
      setError('Cannot reach the server. Retrying…');
    }
  }, []);

  useEffect(() => {
    void refresh();
    const t = setInterval(refresh, 2000);
    return () => clearInterval(t);
  }, [refresh]);

  const select = (r: ScheduleRow) => {
    if (r.intake === 'unlocked') setView({ kind: 'loading', id: r.appointment_id });
    else if (r.intake === 'locked') setView({ kind: 'locked', id: r.appointment_id, unlock_at: r.unlock_at ?? r.slot_start });
    else setView({ kind: 'gone', id: r.appointment_id, why: `No intake from ${r.patient_name}.` });
  };

  const loadingId = view.kind === 'loading' ? view.id : null;
  useEffect(() => {
    if (!loadingId) return;
    let live = true;
    void (async () => {
      const res = await api(`/api/doctor/brief/${loadingId}`);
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

  const selected = 'id' in view ? view.id : null;

  return (
    <section className="doctor">
      <aside className="rail" aria-label="Today's appointments">
        <header className="rail__head">
          <h1>{DOCTOR.name}</h1>
          <p>Gynaecology OPD · 30 Nov</p>
          {demo && (
            <p className="rail__clock" aria-label="Current time">
              {ampm(demo.now)}
            </p>
          )}
        </header>
        {error && (
          <p className="rail__error" role="alert">
            {error}
          </p>
        )}
        <ol className="day">
          {rows.map((r) => (
            <Slot
              key={r.appointment_id}
              row={r}
              selected={selected === r.appointment_id}
              onSelect={() => select(r)}
              onStart={() => start(r.appointment_id)}
              onEnd={() => end(r.appointment_id)}
            />
          ))}
        </ol>
      </aside>

      <div className="work">
        <BriefPanel view={view} rows={rows} onEnd={end} />
      </div>

      {walkthrough && <Walkthrough onClose={closeWalkthrough} />}
    </section>
  );
}

function Slot({ row: r, selected, onSelect, onStart, onEnd }: { row: ScheduleRow; selected: boolean; onSelect: () => void; onStart: () => void; onEnd: () => void }) {
  const done = r.status === 'completed' || r.status === 'cancelled' || r.status === 'no_show';
  const node = r.intake === 'unlocked' ? 'open' : r.intake === 'locked' ? 'locked' : done ? 'done' : 'none';
  const intake =
    r.intake === 'unlocked' ? 'Open intake' : r.intake === 'locked' ? `Intake ready, unlocks ${r.unlock_at ? clockTime(r.unlock_at) : ''}` : null;
  return (
    <li className={`slot slot--${r.status}`} aria-current={selected ? 'true' : undefined}>
      <span className={`slot__node slot__node--${node}`} aria-hidden="true" />
      <div className="slot__body">
        <button type="button" className="slot__pick" onClick={onSelect}>
          <span className="slot__time">{clockTime(r.slot_start)}</span>
          <span className="slot__name">{r.patient_name}</span>
          {r.status !== 'booked' && <span className="slot__status">{STATUS_LABEL[r.status]}</span>}
          {intake && <span className={`slot__intake${r.intake === 'unlocked' ? ' slot__intake--open' : ''}`}>{intake}</span>}
        </button>
        {selected && r.status === 'booked' && (
          <button type="button" className="rbtn" onClick={onStart}>
            Start consultation
          </button>
        )}
        {r.status === 'in_consult' && (
          <button type="button" className="rbtn rbtn--solid" onClick={onEnd}>
            End consultation
          </button>
        )}
      </div>
    </li>
  );
}

function Quiet({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="quiet">
      <h2>{title}</h2>
      {children}
    </div>
  );
}

function BriefPanel({ view, rows, onEnd }: { view: BriefView; rows: ScheduleRow[]; onEnd: (id: string) => void }) {
  if (view.kind === 'none') {
    const ready = rows.filter((r) => r.intake !== 'none');
    return (
      <Quiet title={ready.length ? 'Choose Open intake beside a patient to read her brief.' : 'No intake briefs yet today.'}>
        <p>Briefs are what patients chose to send you before their visit. Each unlocks shortly before the appointment and is deleted when you end the consultation.</p>
      </Quiet>
    );
  }
  if (view.kind === 'loading') return <Quiet title="Opening the brief…" />;
  if (view.kind === 'locked') {
    return (
      <Quiet title={`Locked until ${clockTime(view.unlock_at)}.`}>
        <p>Nothing in this brief can be read before then.</p>
      </Quiet>
    );
  }
  if (view.kind === 'gone') return <Quiet title={view.why} />;

  return <Brief key={view.id} id={view.id} brief={view.brief} name={rows.find((r) => r.appointment_id === view.id)?.patient_name ?? 'Patient'} onEnd={onEnd} />;
}

/** How many questions the "Ask now" panel shows before the doctor opens the rest. */
const ASK_SHOWN = 5;
const CONF_SIZE = { High: 'lg', Medium: 'md', Low: 'lg' } as const;

/** Three zones: what it is (2 seconds), what to confirm and ask (5 seconds), the full history. */
function Brief({ id, brief, name, onEnd }: { id: string; brief: DoctorBrief; name: string; onEnd: (id: string) => void }) {
  const [allAsks, setAllAsks] = useState(false);
  const [copied, setCopied] = useState('');
  const [rated, setRated] = useState<boolean | null>(null);
  const confirm = brief.terms.filter((t) => t.confidence === 'Low');
  const asks = askNow(brief);
  const shown = allAsks ? asks : asks.slice(0, ASK_SHOWN);
  const line = facts(brief);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(soapNote(brief));
      setCopied('Copied. Paste it into the record.');
    } catch {
      setCopied('Could not copy: the browser blocked the clipboard.');
    }
  };
  const rate = async (helpful: boolean) => {
    setRated(helpful);
    await post('/api/doctor/feedback', { appointment_id: id, helpful }).catch(() => setRated(null));
  };

  return (
    <article className="brief" aria-label={`Intake brief for ${name}`}>
      <div className="brief__meta">
        <p className="brief__banner">Patient-reported summary. Not a diagnosis.</p>
        <p className="brief__lang">
          {name} · Spoke {brief.language_spoken}
        </p>
      </div>
      {brief.urgent_flag && (
        <p className="urgent" role="alert">
          <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
            <path d="M10 2 19 18H1Z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
            <path d="M10 8v4.5M10 15v.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
          Patient described {brief.urgent_reason ?? 'an urgent symptom'}. She was advised to seek same-day care.
        </p>
      )}

      <header className="zone1">
        <h2 className="chief">{complaint(brief)}</h2>
        {line.length > 0 && (
          <ul className="facts" aria-label="Since when, how bad, course">
            {line.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        )}
        <p className="summary">{brief.summary_en}</p>
      </header>

      <div className="panels">
        <section className="panel" aria-labelledby="words-h">
          <h3 id="words-h">Her words → clinical meaning</h3>
          {brief.terms.length ? (
            <ul className="terms">
              {brief.terms.map((t) => (
                <TermLine key={`${t.her_phrase}-${t.clinical_term}`} term={t} />
              ))}
            </ul>
          ) : (
            <p className="muted">No phrase was matched. Ask her what brings her in.</p>
          )}
        </section>

        <section className="panel panel--ask" aria-labelledby="ask-h">
          <h3 id="ask-h">Confirm and ask</h3>
          {confirm.length + asks.length === 0 ? (
            <p className="muted">Nothing left. She covered every item that applies.</p>
          ) : (
            <ul className="ask">
              {confirm.map((t) => (
                <li key={`${t.her_phrase}-${t.clinical_term}`}>
                  <Dot mark="confirm" size="sm" />
                  <span>
                    <span className="flag">Confirm</span> {t.clinical_term}
                  </span>
                </li>
              ))}
              {shown.map((c) => (
                <li key={c.item_id}>
                  <Dot mark="na" size="sm" />
                  <span>{c.label_en}</span>
                </li>
              ))}
            </ul>
          )}
          {asks.length > ASK_SHOWN && (
            <button type="button" className="link more" onClick={() => setAllAsks((v) => !v)}>
              {allAsks ? 'Show fewer' : `Show ${asks.length - ASK_SHOWN} more`}
            </button>
          )}
        </section>
      </div>

      <section className="history" aria-labelledby="hist-h">
        <div className="history__head">
          <h3 id="hist-h">History</h3>
          <p className="legend">
            <span><Dot mark="covered" size="sm" /> Covered</span>
            <span><Dot mark="dns" size="sm" /> Patient did not share</span>
            <span><Dot mark="na" size="sm" /> Not asked</span>
            <span><Dot mark="confirm" size="sm" /> Confirm</span>
          </p>
        </div>
        <Checklist coverage={brief.coverage} confirmProblem={confirm.length > 0} />
      </section>

      <footer className="brief__foot">
        <div className="foot__copy">
          <button type="button" className="ghost" onClick={copy}>
            Copy note for record
          </button>
          <span className="muted" role="status">{copied || 'Deleted when you end the consultation.'}</span>
        </div>
        <div className="foot__rate" role="group" aria-label="Was this brief helpful?">
          <span className="muted">{rated === null ? 'Helpful?' : 'Noted.'}</span>
          <button type="button" className="ghost" aria-pressed={rated === true} onClick={() => rate(true)}>
            Yes
          </button>
          <button type="button" className="ghost" aria-pressed={rated === false} onClick={() => rate(false)}>
            Needs work
          </button>
        </div>
        <button type="button" className="end" onClick={() => onEnd(id)}>
          End consultation
        </button>
      </footer>
    </article>
  );
}

function TermLine({ term }: { term: Term }) {
  const low = term.confidence === 'Low';
  const same = term.her_phrase === term.clinical_term;
  return (
    <li className={`term${low ? ' term--low' : ''}`}>
      <Dot mark={low ? 'confirm' : 'covered'} size={CONF_SIZE[term.confidence]} label={`${term.confidence} confidence`} />
      <span>
        {!same && (
          <>
            <span className="term__phrase">{term.her_phrase}</span>
            <span className="term__arrow" aria-hidden="true"> → </span>
          </>
        )}
        {term.clinical_term} <span className="term__conf">({term.confidence}{term.source === 'model' ? ', AI' : ''})</span>
        {low && <span className="flag">Confirm</span>}
      </span>
    </li>
  );
}

const SECTIONS: { title: string; ids: RegExp }[] = [
  { title: 'Complaint and duration', ids: /^C[1-4]$/ },
  { title: 'How it is changing', ids: /^C[56]$/ },
  { title: 'Associated symptoms', ids: /^(C9|D\d|P\d|U\d|F\d|L\d|M[34])$/ },
  { title: 'Periods, pregnancy and partner', ids: /^(B[1-6]|S1)$/ },
  { title: 'Medical background', ids: /^B(7|8|9|1[01])$/ },
  { title: 'Treatment so far', ids: /^C[78]$/ },
];
const STATUS_TEXT = { covered: 'Covered', did_not_share: 'Patient did not share', not_asked: 'Not asked' } as const;
const MARK: Record<keyof typeof STATUS_TEXT, Mark> = { covered: 'covered', did_not_share: 'dns', not_asked: 'na' };

function Checklist({ coverage, confirmProblem }: { coverage: DoctorBrief['coverage']; confirmProblem: boolean }) {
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
                <CheckLine key={c.item_id} item={c} confirm={c.item_id === 'C1' && c.status === 'covered' && confirmProblem} />
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

function CheckLine({ item, confirm }: { item: Omit<CoverageItem, 'status'> & { status: keyof typeof STATUS_TEXT }; confirm: boolean }) {
  const mark: Mark = confirm ? 'confirm' : MARK[item.status];
  return (
    <li className={`check check--${mark}`}>
      <Dot mark={mark} size="sm" label={confirm ? 'Confirm' : STATUS_TEXT[item.status]} />
      <span className="check__label">{item.label_en}</span>
      <span className="check__answer">
        {item.status === 'covered' ? item.answer || 'Covered' : STATUS_TEXT[item.status]}
        {confirm && <span className="flag">Confirm</span>}
      </span>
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
            <strong>What it is.</strong> Before her visit, the patient spoke privately in her own language, heard a summary read back, and agreed to send it to you only.
          </li>
          <li>
            <strong>Four marks.</strong>
            <span className="walk__marks">
              <span><Dot mark="covered" size="sm" /> Covered: she said it.</span>
              <span><Dot mark="dns" size="sm" /> Did not share: she chose not to. Please don't press.</span>
              <span><Dot mark="na" size="sm" /> Not asked: ask in person.</span>
              <span><Dot mark="confirm" size="sm" /> Confirm: her everyday word may mean more than one thing.</span>
            </span>
          </li>
          <li>
            <strong>When you can see it.</strong> It unlocks shortly before the appointment and is deleted when you end the consultation.
          </li>
          <li>
            <strong>What you won't see.</strong> No audio, no transcript, and nothing she removed. Ask anything clinically necessary.
          </li>
        </ol>
        <button type="button" className="end" onClick={onClose} autoFocus>
          Got it
        </button>
      </div>
    </div>
  );
}
