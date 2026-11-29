import { useCallback, useEffect, useRef, useState } from 'react';
import type { Lang } from '../../../engine/extract';
import { type Effect, type Event, type MachineState, initialState, step } from '../../../engine/machine';
import { PATIENT_APPOINTMENT_ID } from '../../../shared/seed';
import type { DemoState, IntakeStatus, LocationState } from '../../../shared/types';
import './patient.css';
import { LANG_CODES, LANG_NAMES, VoiceIO, voiceSupport, voicesAvailable } from './voice';

// Dev A: the patient screen is a waveform and one button, with no words (v4 2.1).
// Beside it, outside the "phone", are the demo aids: typed input, second-voice button, captions.

const LOCATION_LANG: Record<LocationState, Lang> = { UP: 'hi', TN: 'ta', WB: 'bn', MH: 'mr', unknown: 'hi' };
type Mode = 'idle' | 'speaking' | 'listening' | 'thinking' | 'paused' | 'busy';
interface Caption {
  id: number;
  who: 'app' | 'her' | 'note';
  text: string;
  en?: string;
}

const PHASE_LABEL: Record<MachineState['phase'], string> = {
  idle: 'Not started',
  checking: 'Checking for an earlier intake',
  greeting: 'Greeting: are you alone?',
  waitAlone: 'Waiting until she is alone (tap to continue)',
  open: 'Open question',
  invite: 'The one invitation',
  regather: 'Regather: anything more?',
  think: 'Silent 2-minute wait',
  thinkCheck: '"Kuch aur yaad aaya?"',
  readback: 'Summary read-back and consent',
  edit: '"Kya badalna hai?"',
  sending: 'Sending',
  postMenu: 'Already sent: withdraw or add?',
  withdrawing: 'Withdrawing',
};

async function postJson(url: string, body: unknown) {
  return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

export default function PatientView() {
  const machine = useRef<MachineState>(initialState('hi', PATIENT_APPOINTMENT_ID));
  const voice = useRef<VoiceIO | null>(null);
  const queue = useRef<Effect[]>([]);
  const running = useRef(false);
  const runToken = useRef(0);
  const silence = useRef({ on: false, think: false, sec: 0, fired: new Set<number>() });
  const captionId = useRef(0);
  const canvas = useRef<HTMLCanvasElement>(null);

  const [mode, setMode] = useState<Mode>('idle');
  const [phase, setPhase] = useState<MachineState['phase']>('idle');
  const [lang, setLang] = useState<Lang>('hi');
  const [captions, setCaptions] = useState<Caption[]>([]);
  const [showCaptions, setShowCaptions] = useState(true);
  const [typed, setTyped] = useState('');
  const [micNote, setMicNote] = useState('');
  const [autoPause, setAutoPause] = useState(true);
  const modeRef = useRef<Mode>('idle');

  const setModeBoth = (m: Mode) => {
    modeRef.current = m;
    setMode(m);
  };
  const caption = (c: Omit<Caption, 'id'>) => setCaptions((list) => [...list.slice(-7), { ...c, id: ++captionId.current }]);

  // ---------- the effect runner ----------

  const dispatch = useCallback((ev: Event) => {
    const r = step(machine.current, ev);
    machine.current = r.state;
    setPhase(r.state.phase);
    if (r.effects.some((e) => e.type === 'stop')) {
      // Pause: stop speaking mid-sentence, stop listening, freeze the waveform.
      runToken.current++;
      queue.current = [];
      voice.current?.stopSpeaking();
      voice.current?.stopListening();
      silence.current.on = false;
      setModeBoth('paused');
      return;
    }
    queue.current.push(...r.effects);
    void run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const run = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    const token = runToken.current;
    try {
      while (queue.current.length && token === runToken.current) {
        const e = queue.current.shift()!;
        await perform(e, token);
      }
    } finally {
      running.current = false;
      // Effects queued after a pause started a new token; pick them up.
      if (queue.current.length) void run();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const perform = async (e: Effect, token: number) => {
    const v = voice.current!;
    const l = machine.current.lang;
    switch (e.type) {
      case 'say':
        silence.current.on = false;
        v.stopListening();
        setModeBoth('speaking');
        caption({ who: 'app', text: e.text, en: e.en });
        await v.speak(e.text, l);
        break;
      case 'listen':
        if (token !== runToken.current) return;
        setModeBoth(e.mode === 'think' ? 'thinking' : 'listening');
        v.setLearning(machine.current.phase === 'open');
        v.listen(l);
        if (e.fresh) silence.current = { on: true, think: e.mode === 'think', sec: 0, fired: new Set() };
        else silence.current.on = true;
        break;
      case 'fetchStatus': {
        setModeBoth('busy');
        let status: IntakeStatus | null = null;
        try {
          const res = await fetch(`/api/intake/${PATIENT_APPOINTMENT_ID}`);
          if (res.ok) status = (await res.json()) as IntakeStatus;
        } catch {
          /* offline: start a new intake */
        }
        dispatch({ type: 'status', status });
        break;
      }
      case 'approve': {
        setModeBoth('busy');
        let ok = false;
        let conflict = false;
        // Held in memory and retried for a short while on a network drop (v4 section 10).
        for (let attempt = 0; attempt < 4 && !ok && !conflict; attempt++) {
          try {
            const res = await postJson('/api/intake/approve', e.brief);
            ok = res.ok;
            conflict = res.status === 409;
            if (!ok && !conflict) break;
          } catch {
            await new Promise((r) => setTimeout(r, 2000));
          }
        }
        dispatch({ type: 'approved', ok, conflict });
        break;
      }
      case 'withdraw': {
        setModeBoth('busy');
        let ok = false;
        let conflict = false;
        try {
          const res = await postJson('/api/intake/withdraw', { appointment_id: PATIENT_APPOINTMENT_ID });
          ok = res.ok;
          conflict = res.status === 409;
        } catch {
          /* reported as not withdrawn */
        }
        dispatch({ type: 'withdrawn', ok, conflict });
        break;
      }
      case 'ended':
        silence.current.on = false;
        v.stopListening();
        v.setLearning(false);
        setModeBoth('idle');
        if (e.outcome !== 'not_alone') caption({ who: 'note', text: `Intake ended: ${e.outcome.replace('_', ' ')}. The transcript has been cleared from memory.` });
        break;
      case 'stop':
        break;
    }
  };

  // ---------- voice wiring ----------

  useEffect(() => {
    const v = new VoiceIO({
      onUtterance: (text) => {
        caption({ who: 'her', text });
        silence.current.sec = 0;
        dispatch({ type: 'utterance', text });
      },
      onActivity: () => {
        silence.current.sec = 0;
        silence.current.fired.clear();
      },
      onSecondVoice: () => {
        caption({ who: 'note', text: 'A second voice was detected in the room. Paused.' });
        dispatch({ type: 'secondVoice' });
      },
      onMicProblem: (reason) => setMicNote(reason),
    });
    voice.current = v;
    // Load the browser's voices early (Chrome fills the list asynchronously).
    if ('speechSynthesis' in window) speechSynthesis.getVoices();
    return () => {
      runToken.current++;
      queue.current = [];
      v.close();
    };
  }, [dispatch]);

  useEffect(() => {
    if (voice.current) voice.current.autoPause = autoPause;
  }, [autoPause]);

  // Silence timers: 8 s, 20 s, 45 s after a question; 2 minutes during the think wait.
  useEffect(() => {
    const t = setInterval(() => {
      const s = silence.current;
      if (!s.on || modeRef.current === 'paused') return;
      s.sec++;
      const marks = s.think ? [120] : [8, 20, 45];
      for (const m of marks) {
        if (s.sec >= m && !s.fired.has(m)) {
          s.fired.add(m);
          dispatch({ type: 'silence', seconds: m });
          break;
        }
      }
    }, 1000);
    return () => clearInterval(t);
  }, [dispatch]);

  // Waveform: live mic while listening, a soft wave while speaking, flat when idle, frozen when paused.
  useEffect(() => {
    let raf = 0;
    let phaseT = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const c = canvas.current;
      const v = voice.current;
      if (!c || !v) return;
      const m = modeRef.current;
      if (m === 'paused') return;
      const g = c.getContext('2d');
      if (!g) return;
      const { width: w, height: h } = c;
      g.clearRect(0, 0, w, h);
      g.lineWidth = 4;
      g.lineCap = 'round';
      g.strokeStyle = m === 'speaking' ? '#7c5cc4' : m === 'listening' ? '#2f9e6e' : m === 'thinking' ? '#8fb7a4' : '#b8b2c6';
      g.beginPath();
      const data = m === 'listening' || m === 'thinking' ? v.wave() : null;
      phaseT += 0.08;
      for (let x = 0; x <= w; x += 4) {
        let y = h / 2;
        if (data) y += data[Math.floor((x / w) * (data.length - 1))] * h * 1.6;
        else if (m === 'speaking') y += Math.sin(x / 18 + phaseT) * Math.sin(x / 90 + phaseT / 3) * h * 0.28;
        else if (m === 'thinking' || m === 'busy') y += Math.sin(x / 30 + phaseT) * 3;
        if (x === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, []);

  // ---------- user actions ----------

  const onTap = async () => {
    const v = voice.current!;
    const st = machine.current;
    if (st.phase === 'idle' && !st.paused) {
      // Starting language from her approximate location (demo panel), Hindi if unknown.
      let l: Lang = 'hi';
      try {
        const res = await fetch('/api/demo/state');
        if (res.ok) l = LOCATION_LANG[((await res.json()) as DemoState).location_state] ?? 'hi';
      } catch {
        /* default Hindi */
      }
      machine.current = initialState(l, PATIENT_APPOINTMENT_ID);
      setLang(l);
      setCaptions([]);
      const support = voiceSupport();
      if (!support.recognition) setMicNote('This browser has no speech recognition. Use the typed input (Chrome or Edge recommended).');
      else if (!(await v.openMic())) setMicNote('Microphone blocked. The intake continues with the typed input.');
      else setMicNote('');
      const voices = voicesAvailable();
      if (!voices[l]) caption({ who: 'note', text: `This browser has no ${LANG_NAMES[l]} voice. Lines are shown here; try Edge for more Indian voices.` });
    }
    dispatch({ type: 'tap' });
  };

  const onTyped = (ev: React.FormEvent) => {
    ev.preventDefault();
    const text = typed.trim();
    if (!text) return;
    setTyped('');
    const v = voice.current!;
    if (modeRef.current === 'speaking') {
      // She may interrupt by answering.
      runToken.current++;
      queue.current = [];
      v.stopSpeaking();
    }
    caption({ who: 'her', text });
    silence.current.sec = 0;
    dispatch({ type: 'utterance', text });
  };

  const buttonLabel =
    mode === 'paused' ? 'Resume' : mode === 'idle' ? (phase === 'waitAlone' ? 'I am alone now, continue' : 'Start speaking') : 'Pause';
  const typingOpen = !['idle', 'checking', 'sending', 'withdrawing', 'waitAlone'].includes(phase) && mode !== 'paused';

  return (
    <section className="patient">
      <div className="phone" aria-label="Patient screen">
        <div className="phone__notch" />
        <canvas ref={canvas} className="phone__wave" width={300} height={140} aria-hidden="true" />
        <button type="button" className={`mic mic--${mode}`} aria-label={buttonLabel} onClick={onTap} disabled={mode === 'busy'}>
          <MicIcon mode={mode} />
        </button>
      </div>

      <aside className="aids" aria-label="Demo aids">
        <h2>Demo aids</h2>
        <p className="aids__note">Not part of the patient's screen, which shows no words.</p>
        <dl className="aids__status">
          <dt>Step</dt>
          <dd>{PHASE_LABEL[phase]}{mode === 'paused' ? ' (paused)' : ''}</dd>
          <dt>Voice</dt>
          <dd>{LANG_NAMES[lang]} ({LANG_CODES[lang]})</dd>
          <dt>Mic</dt>
          <dd>{micNote || (voice.current?.micOpen ? 'On, browser noise suppression requested' : 'Not started')}</dd>
        </dl>

        <form className="typed" onSubmit={onTyped}>
          <label htmlFor="typed">Typed input (for a noisy hall, or with the mic blocked)</label>
          <div className="typed__row">
            <input
              id="typed"
              value={typed}
              onChange={(e) => {
                setTyped(e.target.value);
                silence.current.sec = 0;
              }}
              placeholder={typingOpen ? 'e.g. teen hafte se neeche safed paani aa raha hai' : 'Tap the button first'}
              disabled={!typingOpen}
              autoComplete="off"
            />
            <button type="submit" disabled={!typingOpen || !typed.trim()}>
              Say
            </button>
          </div>
        </form>

        <div className="aids__row">
          <button type="button" onClick={() => dispatch({ type: 'secondVoice' })} disabled={mode === 'idle' || mode === 'paused'}>
            Simulate second voice
          </button>
          <label className="check">
            <input type="checkbox" checked={autoPause} onChange={(e) => setAutoPause(e.target.checked)} /> Auto-pause on another voice
          </label>
          <label className="check">
            <input type="checkbox" checked={showCaptions} onChange={(e) => setShowCaptions(e.target.checked)} /> Captions
          </label>
        </div>

        {showCaptions && (
          <ol className="captions" aria-live="polite">
            {captions.map((c) => (
              <li key={c.id} className={`cap cap--${c.who}`}>
                <span className="cap__who">{c.who === 'app' ? 'App' : c.who === 'her' ? 'Heard' : 'Note'}</span>
                <span className="cap__text" lang={c.who === 'app' ? LANG_CODES[lang] : undefined}>{c.text}</span>
                {c.en && c.en !== c.text && <span className="cap__en">{c.en}</span>}
              </li>
            ))}
          </ol>
        )}
        <p className="aids__hint">
          Try: <code>haan</code> → <code>teen hafte se neeche safed paani aa raha hai, bahut khujli bhi hai</code> → <code>badh raha hai, ghar ka nuskha kiya, paani peela sa hai</code> →{' '}
          <code>soch leti hoon</code> → <code>bas</code> → <code>nahi</code> → <code>do mahine, teen hafte nahi</code> → <code>haan</code>. Commands: <code>ruko</code>, <code>dobara</code>, <code>band karo</code>.
        </p>
      </aside>
    </section>
  );
}

function MicIcon({ mode }: { mode: Mode }) {
  if (mode === 'paused' || mode === 'idle') {
    return (
      <svg viewBox="0 0 24 24" width="52" height="52" aria-hidden="true">
        <rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor" />
        <path d="M6 11a6 6 0 0 0 12 0M12 17v4M9 21h6" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" width="48" height="48" aria-hidden="true">
      <rect x="7" y="5" width="3.5" height="14" rx="1.2" fill="currentColor" />
      <rect x="13.5" y="5" width="3.5" height="14" rx="1.2" fill="currentColor" />
    </svg>
  );
}
