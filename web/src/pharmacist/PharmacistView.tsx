import { useCallback, useEffect, useRef, useState } from 'react';
import care from '../../../engine/care.json';
import { type CareLang, scheduleCode, SLOTS } from '../../../engine/prescription';
import type { PharmacyItem, PharmacyPrescription } from '../../../shared/types';
import './pharmacist.css';
import { api } from '../demoSession';

// Dev B: the counter. How to take each medicine and how much has been sold, across visits.
// The server sends no reason, diagnosis or intake, so none can be shown here.

const date = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

export default function PharmacistView() {
  const [list, setList] = useState<PharmacyPrescription[] | null>(null);
  const [search, setSearch] = useState('');
  const [lang, setLang] = useState<CareLang>('en');
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    try {
      const res = await api('/api/pharmacy');
      if (!res.ok) throw new Error();
      setList((await res.json()) as PharmacyPrescription[]);
      setError('');
    } catch {
      setError('Cannot reach the server.');
    }
  }, []);

  useEffect(() => {
    void refresh();
    const t = setInterval(refresh, 3000);
    return () => clearInterval(t);
  }, [refresh]);

  const shown = list?.filter((p) => p.patient_name.toLowerCase().includes(search.trim().toLowerCase()));

  return (
    <section className="pharmacy">
      <header className="pharmacy__head">
        <h1>Pharmacy counter</h1>
        <label>
          Patient <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name" />
        </label>
        <label>
          Timing in{' '}
          <select value={lang} onChange={(e) => setLang(e.target.value as CareLang)}>
            {Object.entries(care.names).map(([id, n]) => <option key={id} value={id}>{n}</option>)}
          </select>
        </label>
      </header>
      {error && <p className="pharmacy__error" role="alert">{error}</p>}
      {shown?.length === 0 && <p className="pharmacy__empty">{search ? 'No prescription for that name.' : 'No prescriptions yet.'}</p>}
      {shown?.map((p) => (
        <article key={p.prescription_id} className="bill" aria-label={`Prescription for ${p.patient_name}`}>
          <h2>
            {p.patient_name} <span>written {date(p.written_at)}</span>
          </h2>
          <ul className="bill__items">
            {p.items.map((item) => (
              <Line key={item.item_id} prescription={p.prescription_id} item={item} lang={lang} onSold={refresh} />
            ))}
          </ul>
          <h3>Sales</h3>
          {p.history.length > 0 && <Undo prescription={p.prescription_id} onDone={refresh} />}
          {p.history.length === 0 ? (
            <p className="bill__muted">Nothing sold yet.</p>
          ) : (
            <ol className="bill__history">
              {p.history.map((h, i) => {
                const item = p.items.find((x) => x.item_id === h.item_id);
                return (
                  <li key={`${h.at}-${h.item_id}-${i}`}>
                    <time>{date(h.at)}, {h.at.slice(11, 16)}</time>
                    <span>{item?.medicine}</span>
                    <b>{h.units} {item && care.units[item.unit].en}{h.units > 1 ? 's' : ''}</b>
                  </li>
                );
              })}
            </ol>
          )}
        </article>
      ))}
    </section>
  );
}

// randomUUID needs https; this works over a plain LAN address too.
const newRequest = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

/** For a sale recorded by mistake. */
function Undo({ prescription, onDone }: { prescription: string; onDone: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const undo = async () => {
    setBusy(true);
    try {
      await api('/api/pharmacy/undo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prescription_id: prescription }) });
      await onDone();
    } catch {
      /* the next refresh says the server cannot be reached */
    }
    setBusy(false);
  };
  return (
    <button type="button" className="bill__undo" onClick={undo} disabled={busy}>
      Undo last sale
    </button>
  );
}

function Line({ prescription, item, lang, onSold }: { prescription: string; item: PharmacyItem; lang: CareLang; onSold: () => Promise<void> }) {
  const [count, setCount] = useState('1');
  const [note, setNote] = useState('');
  const n = Number(count);
  const valid = Number.isInteger(n) && n >= 1 && n <= item.remaining;
  const [busy, setBusy] = useState(false);
  // One id until the sale is answered, so a double press or a retry records one sale.
  const request = useRef(newRequest());

  const sell = async () => {
    setNote('');
    setBusy(true);
    try {
      const res = await api('/api/pharmacy/dispense', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prescription_id: prescription, item_id: item.item_id, units: n, request_id: request.current }) });
      request.current = newRequest();
      if (!res.ok) setNote('Not recorded: check how many are left.');
      setCount('1');
      await onSold();
    } catch {
      setNote('Not recorded: cannot reach the server.');
    }
    setBusy(false);
  };

  const when = item.custom_times?.length ? '' : SLOTS.filter((s) => item[s] > 0).map((s) => care.slots[s][lang]).join(', ');

  return (
    <li className="bill__item">
      <div className="bill__what">
        <p className="bill__name">{item.medicine}</p>
        <p lang={lang}>
          <b>{scheduleCode(item)}</b> {when} · {care.food[item.food][lang]} · {item.days} {care.ui.days[lang]}
        </p>
      </div>
      <dl className="bill__counts">
        <div><dt>Prescribed</dt><dd>{item.units}</dd></div>
        <div><dt>Sold</dt><dd>{item.sold}</dd></div>
        <div><dt>Left</dt><dd>{item.remaining}</dd></div>
        <span lang={lang}>{care.units[item.unit][lang]}</span>
      </dl>
      {item.remaining > 0 ? (
        <form className="bill__sell" onSubmit={(e) => { e.preventDefault(); if (valid && !busy) void sell(); }}>
          <label>
            Sold now <input type="number" min={1} max={item.remaining} value={count} onChange={(e) => setCount(e.target.value)} />
          </label>
          <button type="submit" disabled={!valid || busy}>Record sale</button>
        </form>
      ) : (
        <p className="bill__done">All sold</p>
      )}
      {note && <p className="pharmacy__error" role="alert">{note}</p>}
    </li>
  );
}
