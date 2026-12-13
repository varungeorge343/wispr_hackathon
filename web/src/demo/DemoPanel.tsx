import { useCallback, useEffect, useState } from 'react';
import { PATIENT_APPOINTMENT_ID } from '../../../shared/seed';
import type { AiCapabilities, DemoState, LocationState, OpsMetrics, ScheduleRow } from '../../../shared/types';
import './demo.css';
import { api } from '../demoSession';

// Dev B: demo clock, location, cancel / no-show, reset (v4 section 13).

const DAY = '2026-11-30';
const NEXT_DAY = '2026-12-01';
const TOMORROW_JUMPS: { time: string; note: string }[] = [
  { time: '09:21', note: 'Lakshmi unlocked' },
  { time: '09:51', note: '10:00 booking unlocked' },
  { time: '15:51', note: '4:00 booking unlocked' },
];
const JUMPS: { time: string; note: string }[] = [
  { time: '15:30', note: 'Start of demo' },
  { time: '16:17', note: 'Previous patient may finish' },
  { time: '16:19', note: 'Still locked' },
  { time: '16:21', note: 'Unlocked (slot − 10 min)' },
  { time: '16:31', note: 'After slot start' },
  { time: '18:46', note: 'Past 2-hour deadline' },
];
const LOCATIONS: { value: LocationState; label: string }[] = [
  { value: 'UP', label: 'Uttar Pradesh → Hindi' },
  { value: 'TN', label: 'Tamil Nadu → Tamil' },
  { value: 'WB', label: 'West Bengal → Bengali' },
  { value: 'MH', label: 'Maharashtra → Marathi' },
  { value: 'unknown', label: 'Unknown → Hindi' },
];

const STATUS_LABEL: Record<ScheduleRow['status'], string> = {
  booked: 'Booked',
  in_consult: 'In consultation',
  completed: 'Completed',
  cancelled: 'Cancelled',
  no_show: 'No-show',
};

const dayLabel = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
const label12 = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'pm' : 'am'}`;
};

async function post(url: string, body?: unknown) {
  const res = await api(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) });
  if (!res.ok) throw new Error(String(res.status));
  return res;
}

export default function DemoPanel() {
  const [state, setState] = useState<DemoState | null>(null);
  const [rows, setRows] = useState<ScheduleRow[]>([]);
  const [custom, setCustom] = useState('16:20');
  const [msg, setMsg] = useState('');
  const [ops, setOps] = useState<OpsMetrics | null>(null);
  const [ai, setAi] = useState<AiCapabilities | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [d, s, o, a] = await Promise.all([api('/api/demo/state'), api('/api/doctor/schedule'), api('/api/demo/ops'), api('/api/ai/capabilities')]);
      if (![d, s, o, a].every((r) => r.ok)) throw new Error();
      setState((await d.json()) as DemoState);
      setRows((await s.json()) as ScheduleRow[]);
      setOps((await o.json()) as OpsMetrics);
      setAi((await a.json()) as AiCapabilities);
    } catch {
      setMsg('Cannot reach the server.');
    }
  }, []);

  useEffect(() => {
    void refresh();
    const t = setInterval(refresh, 2000);
    return () => clearInterval(t);
  }, [refresh]);

  const act = async (what: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
      setMsg(what);
    } catch {
      setMsg(`Could not: ${what.toLowerCase()}`);
    }
    void refresh();
  };

  const setClock = (hhmm: string, day = state?.now.slice(0, 10) ?? DAY) => act(`Clock set to ${label12(hhmm)}, ${dayLabel(day)}`, () => post('/api/demo/state', { now: `${day}T${hhmm}:00+05:30` }));
  const now = state?.now.slice(11, 16);
  const tomorrow = state?.now.startsWith(NEXT_DAY);
  const unbooked = rows.length > 0 && !rows.some((r) => r.appointment_id === PATIENT_APPOINTMENT_ID && r.slot_start.startsWith(DAY));

  return (
    <section className="demo">
      <h1>Demo panel</h1>
      <p className="demo__lead">Controls for showing the prototype. In a real deployment the clock, location and appointments come from the hospital app.</p>

      <div className="demo__grid">
        <section className="card card--clock" aria-labelledby="clock-h">
          <h2 id="clock-h">Clock</h2>
          <p className="demo__now" aria-live="polite">{now ? label12(now) : '—'}</p>
          <p className="muted">{state ? dayLabel(state.now) : '—'} 2026. Unlock and deletion rules run on every clock change.</p>
          <div className="jumps">
            {JUMPS.map((j) => (
              <button key={j.time} type="button" className={`jump${!tomorrow && now === j.time ? ' jump--on' : ''}`} onClick={() => setClock(j.time, DAY)}>
                <span className="jump__t">{label12(j.time)}</span>
                <span className="jump__n">{j.note}</span>
              </button>
            ))}
          </div>
          <p className="muted">Tomorrow, {dayLabel(NEXT_DAY)}</p>
          <div className="jumps">
            {TOMORROW_JUMPS.map((j) => (
              <button key={j.time} type="button" className={`jump${tomorrow && now === j.time ? ' jump--on' : ''}`} onClick={() => setClock(j.time, NEXT_DAY)}>
                <span className="jump__t">{label12(j.time)}</span>
                <span className="jump__n">{j.note}</span>
              </button>
            ))}
          </div>
          <form
            className="custom"
            onSubmit={(e) => {
              e.preventDefault();
              if (/^\d{2}:\d{2}$/.test(custom)) void setClock(custom);
            }}
          >
            <label>
              Set time <input type="time" value={custom} onChange={(e) => setCustom(e.target.value)} />
            </label>
            <button type="submit" className="dbtn">Set</button>
          </form>
        </section>

        <section className="card" aria-labelledby="loc-h">
          <h2 id="loc-h">Patient location</h2>
          <p className="muted">The intake starts in the main language of her state (approximate network location). Takes effect on her next tap.</p>
          <div className="locs" role="radiogroup" aria-label="Location">
            {LOCATIONS.map((l) => (
              <label key={l.value} className="loc">
                <input
                  type="radio"
                  name="loc"
                  checked={state?.location_state === l.value}
                  onChange={() => act(`Location set to ${l.label}`, () => post('/api/demo/state', { location_state: l.value }))}
                />
                {l.label}
              </label>
            ))}
          </div>
        </section>

        <section className="card card--wide" aria-labelledby="apt-h">
          <h2 id="apt-h">Appointments</h2>
          <label className="loc">
            <input
              type="checkbox"
              checked={unbooked}
              onChange={() => act(unbooked ? 'Sunita booked at 4:30 again' : 'Sunita has no appointment: the voice flow will offer times', () => post('/api/demo/booking', { unbooked: !unbooked }))}
            />
            Sunita not booked yet (she picks a time tomorrow by voice)
          </label>
          <table className="apts">
            <thead>
              <tr>
                <th>Time</th>
                <th>Patient</th>
                <th>Status</th>
                <th>Intake</th>
                <th>Change</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.appointment_id}>
                  <td>{label12(r.slot_start.slice(11, 16))}, {dayLabel(r.slot_start)}</td>
                  <td>{r.patient_name}</td>
                  <td>{STATUS_LABEL[r.status]}</td>
                  <td>{r.intake === 'none' ? '—' : r.intake === 'locked' ? `Locked until ${label12(r.unlock_at!.slice(11, 16))}` : 'Unlocked'}</td>
                  <td className="apts__btns">
                    {r.status === 'booked' ? (
                      <>
                        <button type="button" className="dbtn" onClick={() => act(`${r.patient_name} cancelled`, () => post('/api/demo/appointment', { appointment_id: r.appointment_id, status: 'cancelled' }))}>
                          Cancel
                        </button>
                        <button type="button" className="dbtn" onClick={() => act(`${r.patient_name} marked no-show`, () => post('/api/demo/appointment', { appointment_id: r.appointment_id, status: 'no_show' }))}>
                          No-show
                        </button>
                      </>
                    ) : (
                      <button type="button" className="dbtn" onClick={() => act(`${r.patient_name} booked again`, () => post('/api/demo/appointment', { appointment_id: r.appointment_id, status: 'booked' }))}>
                        Re-book
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted">Cancelling or marking no-show deletes that appointment's brief at once.</p>
        </section>

        {ops && (
          <section className="card card--wide" aria-labelledby="audit-h">
            <h2 id="audit-h">Privacy audit</h2>
            <p className="guarantee">This app stores no audio and no transcript. The log below holds events and times, never anything she said.</p>
            <p className="muted">
              {ai?.mode === 'ai' ? `AI mode (${ai.model}): during an intake her voice and words are sent to Sarvam, to write them out and understand them.` : 'Zero-key mode: no language model is called.'} Browser speech recognition sends audio to Google.
            </p>
            {ops.audit.length === 0 ? (
              <p className="muted">No events yet. Send an intake to see them.</p>
            ) : (
              <ol className="audit">
                {[...ops.audit].reverse().map((e, i) => (
                  <li key={`${e.at}-${e.appointment_id}-${e.event}-${i}`}>
                    <time>{label12(e.at.slice(11, 16))}</time>
                    <span>{e.appointment_id}</span>
                    <b>{e.event === 'deleted' ? 'hard deleted' : e.event}</b>
                    <span className="audit__why">{e.reason ?? ''}</span>
                  </li>
                ))}
              </ol>
            )}
          </section>
        )}

        {ops && (
          <section className="card card--wide" aria-labelledby="kpi-h">
            <h2 id="kpi-h">Pilot numbers (this demo only)</h2>
            <dl className="kpis">
              <div><dt>Intakes sent</dt><dd>{ops.created}</dd></div>
              <div><dt>Briefs opened</dt><dd>{ops.opened}</dd></div>
              <div><dt>Doctor open rate</dt><dd>{ops.open_rate_pct === null ? '—' : `${ops.open_rate_pct}%`}</dd></div>
              <div><dt>Deleted</dt><dd>{ops.deleted}</dd></div>
              <div><dt>Withdrawn</dt><dd>{ops.withdrawn}</dd></div>
              <div><dt>Rated helpful</dt><dd>{ops.helpful_total ? `${ops.helpful_yes} of ${ops.helpful_total}` : '—'}</dd></div>
            </dl>
            <h3 className="queue-h">Uncertain phrases to review for the dictionary</h3>
            {ops.phrase_queue.length === 0 ? (
              <p className="muted">None yet. Only phrases from our own list are counted, never her words.</p>
            ) : (
              <ul className="queue">
                {ops.phrase_queue.map((p) => (
                  <li key={p.phrase}>
                    <b>{p.phrase}</b> → {p.clinical_term} <span className="muted">× {p.count}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        <section className="card" aria-labelledby="reset-h">
          <h2 id="reset-h">Reset</h2>
          <p className="muted">Deletes every brief and restores the clock, location and appointments.</p>
          <button
            type="button"
            className="dbtn dbtn--warn"
            onClick={() =>
              act('Demo reset', async () => {
                await post('/api/demo/reset');
                localStorage.removeItem('intake-walkthrough-seen');
              })
            }
          >
            Reset demo
          </button>
        </section>
      </div>
      <p className="demo__msg" role="status">{msg}</p>
    </section>
  );
}
