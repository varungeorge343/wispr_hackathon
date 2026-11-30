import { useCallback, useEffect, useRef, useState } from 'react';
import { type Lang } from '../../../engine/extract';
import { type Effect, type Event, type MachineState, initialState, step } from '../../../engine/machine';
import { durationEn } from '../../../engine/summary';
import mockBrief from '../../../shared/mockBrief.json';
import { PATIENT_APPOINTMENT_ID } from '../../../shared/seed';
import type { AiCapabilities, AiResult, DemoState, IntakeStatus, LocationState } from '../../../shared/types';
import { CUE_MS, earcons } from './earcons';
import './patient.css';
import type { Frame, Reading } from './speakerCheck';
import { LANG_CODES, LANG_NAMES, VoiceIO, voiceSupport, voicesAvailable } from './voice';

// Dev A: the patient screen is a waveform and one button, with no words (v4 2.1).
// Beside it, outside the "phone", are the demo aids: typed input, second-voice button, captions.

const KOLAM_COLS = 4;
const KOLAM_ROWS = 5;

/**
 * A closed sikku kolam line for a cols x rows dot grid (cols and rows coprime gives one line).
 * Dots sit at odd lattice points; the line travels diagonally through even-sum points, reflecting
 * off the border, then is smoothed so each turn becomes a loop around an outer dot.
 */
function kolamPath(cols: number, rows: number): [number, number][] {
  const W = 2 * cols;
  const H = 2 * rows;
  const raw: [number, number][] = [];
  const seen = new Set<string>();
  let x = 0;
  let y = 1;
  let dx = 1;
  let dy = 1;
  for (let i = 0; i < 4 * W * H; i++) {
    const state = `${x},${y},${dx},${dy}`;
    if (seen.has(state)) break; // the line has closed on itself
    seen.add(state);
    raw.push([x, y]);
    let nx = x + dx;
    let ny = y + dy;
    if (nx < 0 || nx > W) {
      dx = -dx;
      nx = x + dx;
    }
    if (ny < 0 || ny > H) {
      dy = -dy;
      ny = y + dy;
    }
    x = nx;
    y = ny;
  }
  // Chaikin smoothing, three rounds, keeps the line clear of the dots and rounds every turn.
  let pts = raw;
  for (let r = 0; r < 3; r++) {
    const next: [number, number][] = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      next.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]], [0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]]);
    }
    pts = next;
  }
  return pts;
}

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
  open: 'Open answer',
  invite: 'Short follow-up question',
  regather: 'Regather: anything more?',
  think: 'Silent 2-minute wait',
  thinkCheck: '"Kuch aur yaad aaya?"',
  readback: 'Summary read-back and consent',
  edit: '"Kya badalna hai?"',
  sending: 'Sending',
  summarising: 'Reading her words (AI)',
  postMenu: 'Already sent: withdraw or add?',
  withdrawing: 'Withdrawing',
};

async function postJson(url: string, body: unknown) {
  return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
}

/** The model's record in one line, shown in the demo captions. */
function describeRecord(r: AiResult): string {
  const each = r.symptoms.map((x) => [x.clinical_term, x.location, x.since && durationEn(x.since), x.severity?.toLowerCase()].filter(Boolean).join(' · '));
  return each.length ? `AI record: ${each.join(' | ')}. Only parts that quote her were kept.` : 'The AI model read her words and added no complaint.';
}

/** The scripted walkthrough: what the app asks, and what to answer. */
const FLOW: [string, string][] = [
  ['Are you alone?', 'haan'],
  ['What is troubling you?', 'teen hafte se neeche safed paani aa raha hai, bahut khujli bhi hai'],
  ['Done telling it', 'bas'],
  ['Colour and smell of the discharge?', 'ab paani peela sa ho gaya hai, badboo nahi hai'],
  ['Done answering', 'bas'],
  ['Anything more?', 'badh raha hai, ghar ka nuskha kiya'],
  ['Done answering', 'bas'],
  ['Summary read back. Shall I send it?', 'nahi'],
  ['What should I change?', 'do mahine, teen hafte nahi'],
  ['Corrected summary. Shall I send it?', 'haan'],
];

export default function PatientView() {
  const machine = useRef<MachineState>(initialState('hi', PATIENT_APPOINTMENT_ID));
  const voice = useRef<VoiceIO | null>(null);
  const queue = useRef<Effect[]>([]);
  const running = useRef(false);
  const runToken = useRef(0);
  const silence = useRef<{ on: boolean; think: boolean; quietAfter?: number; sec: number; fired: Set<number> }>({ on: false, think: false, sec: 0, fired: new Set() });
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
  const [allowInterrupt, setAllowInterrupt] = useState(true);
  const [voiceCheck, setVoiceCheck] = useState('Needs the microphone');
  const [ai, setAi] = useState<AiCapabilities>({ mode: 'zero-key' });
  const [sounds, setSounds] = useState(true);
  const aiRef = useRef(false);
  const [sarvamVoice, setSarvamVoice] = useState(true);
  const sarvamRef = useRef(true);
  const soundsRef = useRef(true);
  const modeRef = useRef<Mode>('idle');

  const setModeBoth = (m: Mode) => {
    modeRef.current = m;
    setMode(m);
  };
  // Every line of this conversation is kept in page memory until the next one starts.
  const caption = (c: Omit<Caption, 'id'>) => setCaptions((list) => [...list, { ...c, id: ++captionId.current }]);
  const captionList = useRef<HTMLOListElement>(null);
  const [copyNote, setCopyNote] = useState('');

  useEffect(() => {
    const el = captionList.current;
    if (el) el.scrollTop = el.scrollHeight; // keep the newest line in view
    setCopyNote('');
  }, [captions, showCaptions]);

  const copyTranscript = async () => {
    const who = { app: 'App', her: 'Heard', note: 'Note' };
    const text = captions.map((c) => `${who[c.who]}: ${c.text}${c.en && c.en !== c.text ? `\n    (${c.en})` : ''}`).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopyNote(`Copied ${captions.length} lines.`);
    } catch {
      setCopyNote('Could not copy: the browser blocked the clipboard.');
    }
  };

  // ---------- the effect runner ----------

  const dispatch = useCallback((ev: Event) => {
    const r = step(machine.current, ev);
    machine.current = r.state;
    setPhase(r.state.phase);
    if (r.state.phase !== 'idle') setLang(r.state.lang); // she may have switched language
    if (r.effects.some((e) => e.type === 'stop')) {
      // Pause: stop speaking mid-sentence, stop listening, freeze the waveform.
      runToken.current++;
      queue.current = [];
      voice.current?.stopSpeaking();
      voice.current?.stopListening();
      silence.current.on = false;
      if (modeRef.current !== 'paused') cue('paused');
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

  const cue = (name: keyof typeof earcons) => {
    if (!soundsRef.current) return;
    voice.current?.ignoreFor(CUE_MS);
    earcons[name]();
  };

  /** Asks the server whether a model key is set. */
  const loadAi = async () => {
    try {
      const res = await fetch('/api/ai/capabilities');
      const caps: AiCapabilities = res.ok ? await res.json() : { mode: 'zero-key' };
      aiRef.current = caps.mode === 'ai';
      setAi(caps);
    } catch {
      aiRef.current = false;
    }
  };

  /** Screen and silence timers for a "listen" effect. */
  const startListening = (e: Extract<Effect, { type: 'listen' }>) => {
    setModeBoth(e.mode === 'think' ? 'thinking' : 'listening');
    if (e.fresh) silence.current = { on: true, think: e.mode === 'think', quietAfter: e.quietAfter, sec: 0, fired: new Set() };
    else silence.current.on = true;
  };

  /** She spoke or typed over the app: stop it, and drop the lines still waiting to be said. */
  const interrupt = () => {
    const pending = queue.current.find((e) => e.type === 'listen');
    runToken.current++;
    queue.current = [];
    voice.current?.stopSpeaking();
    return pending;
  };

  const perform = async (e: Effect, token: number) => {
    const v = voice.current!;
    const l = machine.current.lang;
    switch (e.type) {
      case 'say':
        silence.current.on = false;
        setModeBoth('speaking');
        caption({ who: 'app', text: e.text, en: e.en });
        await v.speak(e.text, l, e.interruptible);
        break;
      case 'listen':
        if (token !== runToken.current) return;
        // A cue when the turn passes to her, not after every pause.
        if (modeRef.current === 'speaking') cue('listening');
        v.autoLang = machine.current.phase === 'greeting' || machine.current.phase === 'open';
        v.listen(l);
        startListening(e);
        break;
      case 'enrich': {
        silence.current.on = false;
        v.stopListening();
        setModeBoth('busy');
        let result: AiResult | null = null;
        try {
          const res = await postJson('/api/ai/extract', { utterances: e.utterances, lang: e.lang, known: e.known });
          if (res.ok) result = ((await res.json()) as { result: AiResult }).result;
        } catch {
          /* the rules carry on */
        }
        caption({ who: 'note', text: result ? describeRecord(result) : 'AI unavailable: using the built-in rules only.' });
        dispatch({ type: 'enriched', result });
        break;
      }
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
        if (e.outcome === 'sent') cue('sent');
        silence.current.on = false;
        v.stopListening();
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
      onUtterance: (text, interrupted, heardLang) => {
        caption({ who: 'her', text });
        silence.current.sec = 0;
        dispatch({ type: 'utterance', text, interrupted, lang: heardLang });
      },
      onBargeIn: () => {
        const pending = interrupt();
        startListening(pending ?? { type: 'listen', mode: 'normal', fresh: true });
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
      onNote: (text) => caption({ who: 'note', text }),
    });
    voice.current = v;
    void loadAi();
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

  useEffect(() => {
    if (voice.current) voice.current.allowInterrupt = allowInterrupt;
  }, [allowInterrupt]);

  useEffect(() => {
    soundsRef.current = sounds;
  }, [sounds]);

  // Sarvam listens and speaks only when the server has a key and the switch is on.
  useEffect(() => {
    sarvamRef.current = sarvamVoice;
    if (voice.current) voice.current.cloud = ai.mode === 'ai' && sarvamVoice;
  }, [sarvamVoice, ai]);

  // Silence timers: 8 s, 20 s, 45 s after a question; 2 minutes during the think wait.
  // Once she has said something, a short quiet (quietAfter) moves the conversation on instead.
  useEffect(() => {
    const t = setInterval(() => {
      const s = silence.current;
      if (!s.on || modeRef.current === 'paused' || voice.current?.pending) return; // a reply is being written out
      s.sec++;
      const marks = s.quietAfter ? [s.quietAfter] : s.think ? [120] : [8, 20, 45];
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

  // Live numbers from the second-voice check, for tuning and for showing how it decides.
  useEffect(() => {
    const t = setInterval(() => {
      const v = voice.current;
      setVoiceCheck(v?.micOpen ? describeVoice(v.voiceReading()) : 'Needs the microphone');
    }, 300);
    return () => clearInterval(t);
  }, []);

  // The waveform is a kolam: one unbroken sikku line weaving between a pulli dot grid, built as a
  // mirror curve (the line runs diagonally between the dots and turns at the border, so it never
  // touches a dot). The app's voice draws it on stroke by stroke; her voice makes the same line ripple.
  useEffect(() => {
    let raf = 0;
    let t = 0;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const path = kolamPath(KOLAM_COLS, KOLAM_ROWS);
    let lastMode: Mode = 'idle';
    let since = performance.now();
    let level = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const c = canvas.current;
      const v = voice.current;
      if (!c || !v) return;
      const m = modeRef.current;
      if (m === 'paused') return;
      if (m !== lastMode) {
        lastMode = m;
        since = performance.now();
      }
      const elapsed = (performance.now() - since) / 1000;
      const g = c.getContext('2d');
      if (!g) return;
      const dpr = window.devicePixelRatio || 1;
      const w = c.clientWidth;
      const h = c.clientHeight;
      if (c.width !== Math.round(w * dpr)) {
        c.width = Math.round(w * dpr);
        c.height = Math.round(h * dpr);
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      // Half the dot spacing is one lattice unit; the box is 2*cols by 2*rows units.
      const unit = Math.min(w / (2 * KOLAM_COLS + 1), h / (2 * KOLAM_ROWS + 1));
      const ox = (w - 2 * KOLAM_COLS * unit) / 2;
      const oy = (h - 2 * KOLAM_ROWS * unit) / 2;
      const X = (x: number) => ox + x * unit;
      const Y = (y: number) => oy + y * unit;

      for (let i = 0; i < KOLAM_COLS; i++) {
        for (let j = 0; j < KOLAM_ROWS; j++) {
          g.beginPath();
          g.arc(X(2 * i + 1), Y(2 * j + 1), m === 'idle' ? 3 : 3.5, 0, Math.PI * 2);
          g.fillStyle = m === 'idle' ? '#a9b0a5' : '#24201f';
          g.fill();
        }
      }
      if (!reduced) t += 1 / 60;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      const n = path.length;
      const stroke = (count: number, offset: (k: number) => [number, number]) => {
        g.beginPath();
        for (let k = 0; k <= count; k++) {
          const p = path[k % n];
          const [dx, dy] = offset(k % n);
          if (k === 0) g.moveTo(X(p[0]) + dx, Y(p[1]) + dy);
          else g.lineTo(X(p[0]) + dx, Y(p[1]) + dy);
        }
        g.stroke();
      };
      const still = () => [0, 0] as [number, number];

      if (m === 'idle') {
        g.strokeStyle = 'rgba(126, 47, 34, 0.16)';
        g.lineWidth = 2;
        stroke(n, still);
      } else if (m === 'speaking' || m === 'thinking' || m === 'busy') {
        // The faint whole kolam, and the line being drawn over it without lifting the hand.
        g.strokeStyle = 'rgba(126, 47, 34, 0.18)';
        g.lineWidth = 2.5;
        stroke(n, still);
        // Speaking draws the kolam once from the first dot and then holds it complete;
        // the silent think wait redraws it slowly, again and again.
        const fraction = m === 'speaking' ? Math.min(1, elapsed / 4) : (elapsed % 14) / 14;
        const drawn = reduced ? n : Math.floor(fraction * n);
        g.strokeStyle = m === 'speaking' ? '#7e2f22' : '#8b6b62';
        g.lineWidth = 3.5;
        stroke(drawn, still);
      } else if (m === 'listening') {
        // Her voice: the same line, rippling as loudly as she speaks.
        const data = v.wave();
        let rms = 0;
        if (data) {
          for (let i = 0; i < data.length; i += 4) rms += data[i] * data[i];
          rms = Math.sqrt(rms / (data.length / 4));
        }
        level = level * 0.8 + Math.min(1, rms * 12) * 0.2;
        const amp = (0.06 + level * 0.4) * unit;
        g.strokeStyle = '#2b3a67';
        g.lineWidth = 3;
        stroke(n, (k) => {
          const a = Math.sin(k * 0.35 - t * 9) * amp;
          const p = path[k];
          const q = path[(k + 1) % n];
          const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
          return [(-(q[1] - p[1]) / len) * a, ((q[0] - p[0]) / len) * a];
        });
      }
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
      await loadAi();
      machine.current = initialState(l, PATIENT_APPOINTMENT_ID, aiRef.current);
      setLang(l);
      setCaptions([]);
      v.resetSpeaker();
      v.cloud = aiRef.current && sarvamRef.current;
      const support = voiceSupport();
      if (!support.recognition) setMicNote('This browser has no speech recognition. Use the typed input (Chrome or Edge recommended).');
      else if (!(await v.openMic())) setMicNote('Microphone blocked. The intake continues with the typed input.');
      else setMicNote('');
      const voices = voicesAvailable();
      if (!v.cloud && !voices[l]) caption({ who: 'note', text: `This browser has no ${LANG_NAMES[l]} voice. Lines are shown here; try Edge for more Indian voices.` });
    }
    dispatch({ type: 'tap' });
  };

  const onTyped = (ev: React.FormEvent) => {
    ev.preventDefault();
    const text = typed.trim();
    if (!text) return;
    setTyped('');
    const interrupted = modeRef.current === 'speaking';
    if (interrupted) interrupt(); // she may interrupt by answering
    caption({ who: 'her', text });
    silence.current.sec = 0;
    dispatch({ type: 'utterance', text, interrupted });
  };

  const buttonLabel =
    mode === 'paused' ? 'Resume' : mode === 'idle' ? (phase === 'waitAlone' ? 'I am alone now, continue' : 'Start speaking') : 'Pause';
  const typingOpen = !['idle', 'checking', 'sending', 'withdrawing', 'waitAlone'].includes(phase) && mode !== 'paused';

  return (
    <section className="patient">
      <div className="phone" aria-label="Patient screen">
        <div className="phone__notch" />
        <canvas ref={canvas} className="phone__wave" aria-hidden="true" />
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
          <dd>{LANG_NAMES[lang]} ({LANG_CODES[lang]}) · {ai.mode === 'ai' && sarvamVoice ? 'Sarvam listens and speaks; the browser notices turns' : 'browser speech'}</dd>
          <dt>Mic</dt>
          <dd>{micNote || (voice.current?.micOpen ? 'On' : 'Not started')}</dd>
          <dt>Others</dt>
          <dd>{voiceCheck}</dd>
          <dt>AI</dt>
          <dd>{ai.mode === 'ai' ? `On (${ai.model}). Her words are sent to the model service.` : 'Off: built-in rules only. Add SARVAM_API_KEY to .env to understand free speech.'}</dd>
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
          <button
            type="button"
            onClick={async () => {
              try {
                const res = await postJson('/api/intake/approve', mockBrief);
                caption({ who: 'note', text: res.ok ? 'Sample brief (shared/mockBrief.json) sent to Dr. Rao.' : `Sample brief not sent (${res.status}): too late, or already unlocked.` });
              } catch {
                caption({ who: 'note', text: 'Sample brief not sent: server unreachable.' });
              }
            }}
            disabled={mode !== 'idle'}
          >
            Send sample brief
          </button>
          <label className="aids__check">
            <input type="checkbox" checked={autoPause} onChange={(e) => setAutoPause(e.target.checked)} /> Auto-pause on another voice
          </label>
          <label className="aids__check">
            <input type="checkbox" checked={allowInterrupt} onChange={(e) => setAllowInterrupt(e.target.checked)} /> Let her interrupt
          </label>
          <label className="aids__check">
            <input type="checkbox" checked={showCaptions} onChange={(e) => setShowCaptions(e.target.checked)} /> Captions
          </label>
          <label className="aids__check">
            <input type="checkbox" checked={sounds} onChange={(e) => setSounds(e.target.checked)} /> Sound cues
          </label>
          {ai.mode === 'ai' && (
            <label className="aids__check">
              <input type="checkbox" checked={sarvamVoice} onChange={(e) => setSarvamVoice(e.target.checked)} /> Sarvam voice
            </label>
          )}
        </div>

        <div className="aids__row">
          <button type="button" onClick={copyTranscript} disabled={!captions.length}>
            Copy transcript
          </button>
          <span className="aids__hint" role="status">{copyNote}</span>
        </div>

        {showCaptions && (
          <ol ref={captionList} className="captions" aria-live="polite">
            {captions.map((c) => (
              <li key={c.id} className={`cap cap--${c.who}`}>
                <span className="cap__who">{c.who === 'app' ? 'App' : c.who === 'her' ? 'Heard' : 'Note'}</span>
                <span className="cap__text" lang={c.who === 'app' ? LANG_CODES[lang] : undefined}>{c.text}</span>
                {c.en && c.en !== c.text && <span className="cap__en">{c.en}</span>}
              </li>
            ))}
          </ol>
        )}
        <div className="flow">
          <h3>Follow this flow</h3>
          <ol>
            {FLOW.map(([app, you]) => (
              <li key={app}>
                {app}
                <code>{you}</code>
              </li>
            ))}
          </ol>
          <p className="aids__hint">
            Type or say each line when the app has asked. After an answer, type <code>bas</code> (&ldquo;that&rsquo;s all&rdquo;) or stay quiet for a few seconds.
          </p>
          <p className="aids__hint">
            Any time: <code>dobara</code> repeats, <code>ruko</code> pauses, <code>band&nbsp;karo</code> discards everything. At &ldquo;anything more?&rdquo;, <code>soch leti hoon</code> asks it to wait.
          </p>
        </div>
      </aside>
    </section>
  );
}

function describeVoice(r: Reading): string {
  const show = (f: Frame) => `${Math.round(f.pitch)} Hz, level ${f.rms.toFixed(3)}`;
  if (!r.armed) return `Learning her voice ${r.learned}/${r.needed}`;
  return `Hers ${show(r.hers!)} · last ${r.now ? show(r.now) : '–'} · other ${r.other}/${r.trigger}`;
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
