import { useCallback, useEffect, useState } from 'react';
import care from '../../../engine/care.json';
import { type CareLang, type DictatedItem, instructionText, matchPurpose, parseDictation, SLOTS } from '../../../engine/prescription';
import type { CareItem, Food, PrescriptionItem, UnitKind } from '../../../shared/types';
import { api } from '../demoSession';

// Dev B: the prescription. The doctor dictates into the box (Wispr Flow types there; typing or pasting
// works too), the rules read it into rows, and nothing is saved until every row is complete.

/** A row as edited: '' means the words did not say it. */
interface Draft {
  key: number;
  medicine: string;
  morning: string;
  afternoon: string;
  night: string;
  times: string;
  food: '' | Food;
  days: string;
  units: string;
  unit: '' | UnitKind;
  purpose_id: string;
  purpose_en: string;
  item_id?: string; // a saved line
  sold: number; // sales against it: the line can no longer change
  source: string; // what was dictated
  unread: string; // words the rules did not use
  checked: boolean;
  unsupported?: string;
}

let nextKey = 0;
const str = (v: number | undefined) => (v === undefined ? '' : String(v));

function toDraft(x: DictatedItem): Draft {
  return {
    key: ++nextKey,
    medicine: x.medicine,
    morning: str(x.morning),
    afternoon: str(x.afternoon),
    night: str(x.night),
    times: x.custom_times?.join(', ') ?? '',
    food: x.food ?? '',
    days: str(x.days),
    units: str(x.units),
    unit: x.unit ?? '',
    purpose_id: x.purpose_id ?? '',
    purpose_en: x.purpose_en,
    sold: 0,
    source: x.source,
    unread: x.unread,
    checked: false,
    unsupported: x.unsupported,
  };
}

const savedDraft = (x: CareItem): Draft => ({
  ...toDraft({ ...x, purpose_en: '', source: '', unread: '' }),
  item_id: x.item_id,
  sold: x.sold,
});

const blankRow = () => toDraft({ medicine: '', purpose_en: '', purpose_id: null, source: '', unread: '' });

/** Unsaved typing, kept while the doctor looks elsewhere. It is gone on reload. */
const unsaved = new Map<string, { text: string; rows: Draft[] }>();
export const hasUnsaved = (appointmentId: string) => Boolean(unsaved.get(appointmentId)?.rows.length);

const timesOf = (text: string) => text.split(',').map((t) => t.trim()).filter(Boolean);

/** The finished item, or null while anything is missing. */
function toItem(d: Draft): PrescriptionItem | null {
  const times = timesOf(d.times);
  if (!times.every((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t))) return null;
  const [morning, afternoon, night] = times.length ? [0, 0, 0] : SLOTS.map((s) => (d[s] === '' ? NaN : Number(d[s])));
  if (!times.length && !(morning + afternoon + night > 0)) return null;
  const days = Number(d.days);
  const units = Number(d.units);
  if (!d.medicine.trim() || d.medicine.length > 120 || !d.food || !d.unit || !Number.isInteger(days) || days < 1 || days > 365 || !Number.isInteger(units) || units < 1 || units > 100 || times.length > 8) return null;
  return {
    medicine: d.medicine.trim(), morning, afternoon, night, ...(times.length ? { custom_times: times } : {}),
    food: d.food, days, units, unit: d.unit, purpose_id: d.purpose_id || null,
  };
}

const EXAMPLE = 'Paracetamol 500 mg 1-0-1 after food for 5 days, 1 strip, for body pain and fever. Next medicine, iron and folic acid at bedtime after food for 30 days, 2 strips, for low blood.';

export default function Prescription({ appointmentId, name }: { appointmentId: string; name: string }) {
  const [text, setText] = useState(() => unsaved.get(appointmentId)?.text ?? '');
  const [rows, setRows] = useState<Draft[]>(() => unsaved.get(appointmentId)?.rows ?? []);
  const [dirty, setDirty] = useState(() => unsaved.has(appointmentId));
  const [lang, setLang] = useState<CareLang>('hi');
  const [status, setStatus] = useState('');

  const [hadSaved, setHadSaved] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api(`/api/doctor/prescription/${appointmentId}`);
      if (res.ok) {
        const saved = ((await res.json()) as { items: CareItem[] }).items.map(savedDraft);
        setRows(saved);
        setHadSaved(saved.length > 0);
      }
    } catch {
      setStatus('Could not load what was saved: cannot reach the server.');
    }
  }, [appointmentId]);

  useEffect(() => {
    if (!unsaved.has(appointmentId)) void load();
  }, [appointmentId, load]);

  useEffect(() => {
    if (dirty) unsaved.set(appointmentId, { text, rows });
    else unsaved.delete(appointmentId);
  }, [appointmentId, dirty, text, rows]);

  const items = rows.map(toItem);
  /** A row is safe to save: complete, checked where words were not used, and a kind we can record. */
  const safe = (d: Draft, i: number) => d.sold > 0 || Boolean(items[i] && !d.unsupported && (!d.unread || d.checked));
  // Removing every saved line is a change to save too: it cancels the prescription.
  const ready = dirty && (rows.length > 0 || hadSaved) && rows.every(safe);

  const change = (next: (all: Draft[]) => Draft[]) => {
    setRows(next);
    setDirty(true);
    setStatus('');
  };
  const read = () => {
    const read = parseDictation(text).map(toDraft);
    if (read.length) change((all) => [...all, ...read]); // dictated in pieces, nothing is dropped
    setText(read.length ? '' : text);
    setStatus(read.length ? 'Check each row. Nothing is saved yet.' : 'Nothing to read in the box.');
  };
  const edit = (key: number, patch: Partial<Draft>) => change((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const save = async () => {
    try {
      const payload = rows.flatMap((d, i) => (d.sold || !items[i] ? [] : [{ ...items[i], ...(d.item_id ? { item_id: d.item_id } : {}) }]));
      const res = await api('/api/doctor/prescription', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ appointment_id: appointmentId, items: payload }) });
      if (res.ok) {
        unsaved.delete(appointmentId);
        setDirty(false);
        await load();
        setStatus(payload.length || rows.length ? 'Saved. The pharmacy and her Care screen can see it.' : 'Prescription cancelled.');
      } else if (res.status === 409) {
        const { error } = (await res.json()) as { error: string };
        unsaved.delete(appointmentId);
        setDirty(false);
        await load(); // show what stands, so the doctor changes that
        setStatus(`Not saved: ${error}. Your change was not applied.`);
      } else setStatus('Not saved: check each row.');
    } catch {
      setStatus('Not saved: cannot reach the server.');
    }
  };

  return (
    <section className="rx" aria-labelledby="rx-h">
      <h3 id="rx-h">Prescription for {name}</h3>
      <label className="rx__dictate">
        <span>Dictate with Wispr Flow, type or paste. Say “next medicine” between medicines.</span>
        <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <div className="rx__actions">
        <button type="button" className="ghost" onClick={read} disabled={!text.trim()}>Read it</button>
        <button type="button" className="link" onClick={() => setText(EXAMPLE)}>Use an example</button>
        <button type="button" className="link" onClick={() => change((all) => [...all, blankRow()])}>Add a row by hand</button>
      </div>

      {rows.map((d, i) => {
        const item = items[i];
        if (d.sold) {
          return (
            <p key={d.key} className="rx__sold">
              <b>{d.medicine}</b> {item && instructionText(item, 'en')} <span className="muted">The pharmacy has sold {d.sold}: this line cannot change.</span>
            </p>
          );
        }
        const timed = timesOf(d.times).length > 0;
        const missing = (empty: boolean) => empty && <span className="flag">Confirm</span>;
        return (
          <fieldset key={d.key} className="rx__row">
            <legend>Medicine {i + 1}</legend>
            {d.source && <p className="rx__heard">Dictated: “{d.source}”</p>}
            {d.unsupported && (
              <p className="rx__warn" role="alert">
                “{d.unsupported}” cannot be recorded here: only medicines taken every day. Remove this row and write it on paper.
              </p>
            )}
            {d.unread && (
              <label className="rx__warn">
                <input type="checkbox" checked={d.checked} onChange={(e) => edit(d.key, { checked: e.target.checked })} />
                <span>Not read: “{d.unread}”. I have checked this row.</span>
              </label>
            )}
            <label className="rx__name">
              <span>Name and strength {missing(!d.medicine.trim())}</span>
              <input value={d.medicine} onChange={(e) => edit(d.key, { medicine: e.target.value })} />
            </label>
            {SLOTS.map((s) => (
              <label key={s}>
                <span>{care.slots[s].en} {missing(!timed && d[s] === '')}</span>
                <select value={timed ? '0' : d[s]} disabled={timed} onChange={(e) => edit(d.key, { [s]: e.target.value })}>
                  <option value="">?</option>
                  <option value="0">0</option>
                  <option value="0.5">½</option>
                  <option value="1">1</option>
                  <option value="2">2</option>
                </select>
              </label>
            ))}
            <label>
              <span>Clock times instead</span>
              <input value={d.times} placeholder="06:00, 22:00" onChange={(e) => edit(d.key, { times: e.target.value })} />
            </label>
            <label>
              <span>Food {missing(!d.food)}</span>
              <select value={d.food} onChange={(e) => edit(d.key, { food: e.target.value as Draft['food'] })}>
                <option value="">?</option>
                {Object.entries(care.food).map(([id, t]) => <option key={id} value={id}>{t.en}</option>)}
              </select>
            </label>
            <label>
              <span>Days {missing(!d.days)}</span>
              <input type="number" min={1} max={365} value={d.days} onChange={(e) => edit(d.key, { days: e.target.value })} />
            </label>
            <label>
              <span>How many {missing(!d.units)}</span>
              <input type="number" min={1} max={100} value={d.units} onChange={(e) => edit(d.key, { units: e.target.value })} />
            </label>
            <label>
              <span>Of what {missing(!d.unit)}</span>
              <select value={d.unit} onChange={(e) => edit(d.key, { unit: e.target.value as Draft['unit'] })}>
                <option value="">?</option>
                {Object.entries(care.units).map(([id, t]) => <option key={id} value={id}>{t.en}</option>)}
              </select>
            </label>
            <label className="rx__name">
              <span>Reason, as you say it</span>
              <input value={d.purpose_en} onChange={(e) => edit(d.key, { purpose_en: e.target.value, purpose_id: matchPurpose(e.target.value) ?? '' })} />
            </label>
            <label className="rx__name">
              <span>What she is told {missing(Boolean(d.purpose_en) && !d.purpose_id)}</span>
              <select value={d.purpose_id} onChange={(e) => edit(d.key, { purpose_id: e.target.value })}>
                <option value="">Ask your doctor what this is for</option>
                {care.purposes.map((p) => <option key={p.id} value={p.id}>{p.text.en}</option>)}
              </select>
            </label>
            <p className="rx__preview" lang={lang}>{item ? instructionText(item, lang) : 'Fill the marked fields to see what she will hear.'}</p>
            <button type="button" className="link rx__remove" onClick={() => change((all) => all.filter((r) => r.key !== d.key))}>Remove</button>
          </fieldset>
        );
      })}

      {(rows.length > 0 || (dirty && hadSaved)) && (
        <div className="rx__actions">
          <label className="rx__lang">
            Preview in{' '}
            <select value={lang} onChange={(e) => setLang(e.target.value as CareLang)}>
              {Object.entries(care.names).map(([id, n]) => <option key={id} value={id}>{n}</option>)}
            </select>
          </label>
          <button type="button" className="end" onClick={save} disabled={!ready}>Save prescription</button>
        </div>
      )}
      <p className="muted" role="status">{status}</p>
    </section>
  );
}
