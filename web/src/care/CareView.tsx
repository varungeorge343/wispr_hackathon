import { useCallback, useEffect, useRef, useState } from 'react';
import care from '../../../engine/care.json';
import type { Lang } from '../../../engine/extract';
import { type CareLang, instructionText, purposeText, scheduleCode, SLOTS } from '../../../engine/prescription';
import script from '../../../engine/script.json';
import { buildBrief, derive, emptyIntake, UNREAD_EN } from '../../../engine/summary';
import type { AiCapabilities, AiResult, BriefInput, CareItem, CareView as View, DemoState, IntakeStatus } from '../../../shared/types';
import { VoiceIO, voicesAvailable } from '../patient/voice';
import './care.css';
import { api } from '../demoSession';

// Dev A: her Care screen. Unlike the intake phone it has words, in her language, with icons and audio:
// the appointment, something she forgot to tell the doctor, and how to take each medicine.

const LOCATION_LANG: Record<string, Lang> = { UP: 'hi', TN: 'ta', WB: 'bn', MH: 'mr', unknown: 'hi' };
const LOCALE: Record<CareLang, string> = { hi: 'hi-IN', ta: 'ta-IN', bn: 'bn-IN', mr: 'mr-IN', en: 'en-IN' };
const ui = (key: keyof typeof care.ui, lang: CareLang) => care.ui[key][lang];

async function getJson<T>(url: string): Promise<T | null> {
  try {
    const res = await api(url);
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}
const postJson = (url: string, body: unknown) => api(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export default function CareView({ patient }: { patient: string }) {
  const [view, setView] = useState<View | null>(null);
  const [lang, setLang] = useState<CareLang>('hi');
  const [ai, setAi] = useState(false);
  const [voices, setVoices] = useState(voicesAvailable);
  const [listening, setListening] = useState(false);
  const [heard, setHeard] = useState('');
  const [micNote, setMicNote] = useState('');
  const voice = useRef<VoiceIO | null>(null);

  useEffect(() => {
    const v = new VoiceIO({
      onUtterance: (text) => {
        setHeard((old) => (old ? `${old} ${text}` : text));
        v.stopListening();
        setListening(false);
      },
      onBargeIn: () => {},
      onActivity: () => {},
      onSecondVoice: () => {},
      onMicProblem: (reason) => setMicNote(reason),
      onNote: (text) => console.info(text),
    });
    v.autoPause = false; // she is adding a note; the intake's second-voice pause is not used here
    voice.current = v;
    void getJson<AiCapabilities>('/api/ai/capabilities').then((c) => {
      v.cloud = c?.mode === 'ai';
      setAi(v.cloud);
    });
    void getJson<DemoState>('/api/demo/state').then((d) => d && setLang(LOCATION_LANG[d.location_state] ?? 'hi'));
    const onVoices = () => setVoices(voicesAvailable());
    if ('speechSynthesis' in window) speechSynthesis.addEventListener('voiceschanged', onVoices);
    return () => {
      if ('speechSynthesis' in window) speechSynthesis.removeEventListener('voiceschanged', onVoices);
      v.close();
    };
  }, []);

  const refresh = useCallback(async () => {
    const next = await getJson<View>(`/api/care/${patient}`);
    setView((old) => next ?? old);
  }, [patient]);

  useEffect(() => {
    void refresh();
    const t = setInterval(refresh, 3000);
    return () => clearInterval(t);
  }, [refresh]);

  const stopVoice = () => {
    voice.current?.stopListening();
    voice.current?.stopSpeaking();
    setListening(false);
  };

  const speak = (text: string) => {
    const v = voice.current;
    if (!v) return;
    stopVoice();
    if (lang !== 'en') void v.speak(text, lang);
    else if ('speechSynthesis' in window) speechSynthesis.speak(Object.assign(new SpeechSynthesisUtterance(text), { lang: 'en-IN' }));
  };

  const listen = async () => {
    const v = voice.current!;
    if (listening) return stopVoice();
    if (lang === 'en') return;
    v.stopSpeaking();
    if (!(await v.openMic())) return setMicNote('Microphone blocked. Write it instead.');
    setMicNote('');
    v.listen(lang);
    setListening(true);
  };

  const appointment = view?.appointment;
  const noVoice = lang !== 'en' && !ai && !voices[lang];

  return (
    <section className="care">
      <div className="care__page" lang={lang}>
        <header className="care__head">
          <h1>{ui('title', lang)}</h1>
          <div className="care__langs" role="group" aria-label="Language">
            {(Object.entries(care.names) as [CareLang, string][]).filter(([id]) => id in LOCALE).map(([id, n]) => (
              <button key={id} type="button" lang={id} aria-pressed={lang === id} onClick={() => { stopVoice(); setLang(id); }}>
                {n}
              </button>
            ))}
          </div>
        </header>
        {noVoice && <p className="care__note">{ui('no_voice', lang)}</p>}

        <section className="care__card" aria-label={ui('appointment', lang)}>
          <h2>{ui('appointment', lang)}</h2>
          {appointment && appointment.status === 'booked' ? (
            <>
              <p className="care__when">
                {new Date(`${appointment.slot_start.slice(0, 10)}T12:00:00`).toLocaleDateString(LOCALE[lang], { weekday: 'long', day: 'numeric', month: 'long' })}
                <b>{appointment.slot_start.slice(11, 16)}</b>
              </p>
              {appointment.intake === 'none' && <p>{ui('no_intake', lang)}</p>}
              {appointment.intake === 'unlocked' && <p>{ui('closed', lang)}</p>}
              {appointment.intake === 'locked' && (
                <Addition
                  key={patient}
                  patient={patient}
                  lang={lang}
                  ai={ai}
                  listening={listening}
                  heard={heard}
                  micNote={micNote}
                  setHeard={setHeard}
                  onListen={listen}
                  speak={speak}
                />
              )}
            </>
          ) : (
            <p>{ui('no_appointment', lang)}</p>
          )}
        </section>

        <section className="care__meds" aria-label={ui('medicines', lang)}>
          <h2>{ui('medicines', lang)}</h2>
          {view?.prescription ? (
            view.prescription.items.map((item) => <Medicine key={item.item_id} item={item} lang={lang} speak={speak} />)
          ) : (
            <p className="care__card">{ui('no_medicines', lang)}</p>
          )}
        </section>
      </div>
    </section>
  );
}

interface AdditionProps {
  patient: string;
  lang: CareLang;
  ai: boolean;
  listening: boolean;
  heard: string;
  micNote: string;
  setHeard: (text: string) => void;
  onListen: () => void;
  speak: (text: string) => void;
}

/** Something she forgot. It is read back first and reaches the doctor only if she says yes. */
function Addition({ patient, lang, ai, listening, heard, micNote, setHeard, onListen, speak }: AdditionProps) {
  const [draft, setDraft] = useState<{ brief: BriefInput; said: string; urgent: string } | null>(null);
  const [result, setResult] = useState<'added' | 'not_sent' | 'closed' | null>(null);
  const [busy, setBusy] = useState(false);
  const spoken: Lang = lang === 'en' ? 'hi' : lang;

  const check = async () => {
    setBusy(true);
    setResult(null);
    const status = await getJson<IntakeStatus>(`/api/intake/${patient}`);
    if (status?.status !== 'locked') {
      setResult('closed');
      setBusy(false);
      return;
    }
    const data = { ...emptyIntake(spoken), utterances: [heard.trim()] };
    if (ai) {
      try {
        const known = derive(data).terms.map((t) => t.clinical_term);
        const res = await postJson('/api/ai/extract', { utterances: data.utterances, lang: spoken, known });
        if (res.ok) data.ai = ((await res.json()) as { result: AiResult }).result;
      } catch {
        /* the rules carry on */
      }
    }
    const brief = buildBrief(data, patient);
    // English readers get the English line, her language readers hers.
    // What was not understood is read back exactly as she said it.
    const unread = brief.summary_en.startsWith(UNREAD_EN);
    const said = (!unread && (lang === 'en' ? brief.summary_en : brief.summary_patient).trim()) || heard.trim();
    const urgent = derive(data).flags.length ? (script.lines.urgent[spoken] as string).replace('{doctor}', script.doctor[spoken]) : '';
    setDraft({ brief, said, urgent });
    setBusy(false);
    speak(`${urgent} ${said}`.trim());
  };

  const send = async () => {
    if (!draft) return;
    setBusy(true);
    try {
      const res = await postJson('/api/intake/add', draft.brief);
      setResult(res.ok ? 'added' : res.status === 409 ? 'closed' : 'not_sent');
      if (res.ok) setHeard('');
    } catch {
      setResult('not_sent');
    }
    setDraft(null);
    setBusy(false);
  };

  return (
    <div className="care__add">
      <h3>{ui('add_title', lang)}</h3>
      {draft ? (
        <>
          {draft.urgent && <p className="care__urgent" role="alert">{draft.urgent}</p>}
          <blockquote lang={lang}>{draft.said}</blockquote>
          <p>{ui('confirm_add', lang)}</p>
          <div className="care__row">
            <button type="button" className="care__primary" onClick={send} disabled={busy}>{ui('send', lang)}</button>
            <button type="button" onClick={() => setDraft(null)}>{ui('discard', lang)}</button>
          </div>
        </>
      ) : (
        <>
          {lang !== 'en' && (
            <button type="button" className={`care__mic${listening ? ' care__mic--on' : ''}`} onClick={onListen} aria-pressed={listening}>
              <svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true">
                <rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor" />
                <path d="M6 11a6 6 0 0 0 12 0M12 17v4M9 21h6" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" />
              </svg>
              {ui(listening ? 'listening' : 'speak', lang)}
            </button>
          )}
          {micNote && <p className="care__note" role="alert">{micNote}</p>}
          <label>
            <span>{ui('or_write', lang)}</span>
            <textarea rows={2} value={heard} onChange={(e) => setHeard(e.target.value)} />
          </label>
          <button type="button" className="care__primary" onClick={check} disabled={busy || !heard.trim()}>{ui('check', lang)}</button>
        </>
      )}
      <p role="status">{result && ui(result, lang)}</p>
    </div>
  );
}

const SLOT_ICON = {
  morning: <path d="M4 17h16M7 17a5 5 0 0 1 10 0M12 6v3M5 10l2 2M19 10l-2 2" />,
  afternoon: <path d="M12 8a4 4 0 1 0 0 8a4 4 0 0 0 0-8zM12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2" />,
  night: <path d="M19 15A8 8 0 0 1 9 5a8 8 0 1 0 10 10z" />,
};
const Icon = ({ children }: { children: React.ReactNode }) => (
  <svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);
const Plate = () => <Icon><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5" /></Icon>;
const Pill = () => <Icon><path d="M5 14l9-9a3.5 3.5 0 0 1 5 5l-9 9a3.5 3.5 0 0 1-5-5zM9.5 9.5l5 5" /></Icon>;

/** One medicine: what for, when (pictures, 1-0-1 and words), before or after food, how many to buy. */
function Medicine({ item, lang, speak }: { item: CareItem; lang: CareLang; speak: (text: string) => void }) {
  return (
    <article className="med">
      <p className="med__for">{purposeText(item.purpose_id, lang)}</p>
      <p className="med__name" lang="en">{item.medicine}</p>

      <p className="med__code">{scheduleCode(item)}</p>
      {!item.custom_times && (
        <ul className="med__slots">
          {SLOTS.map((s) => (
            <li key={s} className={item[s] > 0 ? 'on' : 'off'}>
              <Icon>{SLOT_ICON[s]}</Icon>
              <span>{care.slots[s][lang]}</span>
              <b>{item[s] === 0.5 ? '½' : item[s] || '—'}</b>
            </li>
          ))}
        </ul>
      )}

      <p className={`med__food med__food--${item.food}`}>
        <span className="med__pictures">
          {item.food === 'before' && <><Pill /><span aria-hidden="true">→</span><Plate /></>}
          {item.food === 'after' && <><Plate /><span aria-hidden="true">→</span><Pill /></>}
          {item.food === 'with' && <><Plate /><span aria-hidden="true">+</span><Pill /></>}
          {item.food === 'any' && <Plate />}
        </span>
        <b>{care.food[item.food][lang]}</b>
      </p>

      <p className="med__count">
        {item.days} {ui('days', lang)} · {item.sold}/{item.units} {care.units[item.unit][lang]} {ui('bought', lang)}
        {item.remaining > 0 && <> · <b>{item.remaining} {ui('left', lang)}</b></>}
      </p>
      <button type="button" className="med__listen" onClick={() => speak(instructionText(item, lang))}>
        <Icon><path d="M5 9v6h4l5 4V5L9 9zM17 9a4 4 0 0 1 0 6M19.5 6.5a8 8 0 0 1 0 11" /></Icon>
        {ui('listen', lang)}
      </button>
    </article>
  );
}
