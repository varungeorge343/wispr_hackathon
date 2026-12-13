import { useCallback, useEffect, useRef, useState } from 'react';
import { type Lang } from '../../../engine/extract';
import { type Effect, type Event, type MachineState, type TranslateItem, initialState, step } from '../../../engine/machine';
import { PATIENT_APPOINTMENT_ID } from '../../../shared/seed';
import type { AiCapabilities, AiResult, DemoState, IntakeStatus, LocationState } from '../../../shared/types';
import script from '../../../engine/script.json';
import { CUE_MS, earcons } from './earcons';
import './patient.css';
import { api } from '../demoSession';
import { VoiceIO, voiceSupport } from './voice';

// Dev A: the patient screen is a waveform and one button, with no words (v4 2.1).
// Beside it, outside the "phone", is the demo helper: the example flow to speak.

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
const LINES = script.lines as unknown as Record<string, Record<Lang | 'en', string>>;
/** For whoever runs the demo; she hears the spoken line in her language. */
const MIC_NOTES = {
  insecure: 'The microphone needs a secure link. Open the https:// address (or localhost), not a plain http one.',
  no_listen: 'This browser cannot recognise speech. Open the page in Chrome or Edge.',
  no_mic: 'The microphone is blocked. Allow it in the browser, then reload the page.',
} as const;
/** The server gives the model 10 s; a little more here, then the rules carry on. */
const AI_WAIT_MS = 11_000;
/** The lines she is waiting for (three, translated side by side), and then the rest of them in the background. */
const TRANSLATE_FIRST_MS = 9000;
const TRANSLATE_REST_MS = 35_000;
/** What a short reply meant. The server gives the model 4.5 s; if it is slower the rules read it. */
const INTENT_WAIT_MS = 6000;
/** Her words in English: usually back in under a second. */
const TO_ENGLISH_MS = 6000;
/** Before the model reads her story, a translation still on its way gets this long. They run side by side. */
const ENGLISH_WAIT_MS = 1200;
/** The model reading her story for the follow-up. The server gives it 2.5 s; after that the rules choose alone. */
const UNDERSTAND_WAIT_MS = 3000;
type Mode = 'idle' | 'speaking' | 'listening' | 'thinking' | 'paused' | 'busy';
async function postJson(url: string, body: unknown) {
  return api(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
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
  const canvas = useRef<HTMLCanvasElement>(null);

  const [mode, setMode] = useState<Mode>('idle');
  const [phase, setPhase] = useState<MachineState['phase']>('idle');
  const [micNote, setMicNote] = useState('');
  const aiRef = useRef(false);
  const modeRef = useRef<Mode>('idle');

  const setModeBoth = (m: Mode) => {
    modeRef.current = m;
    setMode(m);
  };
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
    voice.current?.ignoreFor(CUE_MS);
    earcons[name]();
  };

  /** Asks the server whether a model key is set. */
  const loadAi = async () => {
    try {
      const res = await api('/api/ai/capabilities');
      const caps: AiCapabilities = res.ok ? await res.json() : { mode: 'zero-key' };
      aiRef.current = caps.mode === 'ai';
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

  /** She spoke over the app: stop it, and drop the lines still waiting to be said. */
  const interrupt = () => {
    const pending = queue.current.find((e) => e.type === 'listen');
    runToken.current++;
    queue.current = [];
    voice.current?.stopSpeaking();
    return pending;
  };

  /** Translations of what she said that are still on their way. */
  const englishPending = useRef(new Set<Promise<unknown>>());
  /** Waits for them, but not for long: the rules and the model carry on without a late one. */
  const englishSettled = () => Promise.race([Promise.allSettled([...englishPending.current]), new Promise((r) => setTimeout(r, ENGLISH_WAIT_MS))]);

  /** The app's lines (or her summary) in the language she speaks: the first batch at once, the rest after. */
  const translateLines = async (e: Extract<Effect, { type: 'translate' }>) => {
    const batch = async (items: TranslateItem[], ms: number) => {
      if (!items.length) return;
      let lines: Record<string, string> = {};
      let failed = items.map((i) => i.key); // until it is known to have worked
      try {
        const res = await api('/api/ai/translate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ lang: e.lang, items, fixed: e.fixed }),
          signal: AbortSignal.timeout(ms),
        });
        if (res.ok) {
          const body = (await res.json()) as { lines: Record<string, string>; failed?: string[] };
          lines = body.lines;
          failed = body.failed ?? [];
        }
      } catch {
        /* the English lines are used instead */
      }
      dispatch({ type: 'lines', lang: e.lang, lines, failed });
    };
    await batch(e.items, TRANSLATE_FIRST_MS);
    await batch(e.rest, TRANSLATE_REST_MS);
  };

  const perform = async (e: Effect, token: number) => {
    const v = voice.current!;
    // The language she speaks: any language Sarvam can hear, not only the four with hand-written lines.
    const l = machine.current.spoken;
    switch (e.type) {
      case 'say':
        silence.current.on = false;
        setModeBoth('speaking');
        // A line that is still English (its translation has not come) is spoken in English.
        await v.speak(e.text, e.lang ?? l, e.interruptible);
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
        // She hears a short "one moment" while the model reads, never a long silence.
        const holding = e.hold.text ? v.speak(e.hold.text, e.hold.lang ?? l, false) : Promise.resolve();
        await englishSettled();
        let result: AiResult | null = null;
        const timeout = new AbortController();
        const timer = setTimeout(() => timeout.abort(), AI_WAIT_MS);
        try {
          const res = await api('/api/ai/extract', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            // The English of each utterance, as it stands now (some came after this was asked).
            body: JSON.stringify({ utterances: e.utterances, english: e.utterances.map((_, i) => machine.current.data.english?.[i] || null), lang: e.lang, known: e.known }),
            signal: timeout.signal,
          });
          if (res.ok) result = ((await res.json()) as { result: AiResult }).result;
        } catch {
          /* too slow or offline: the rules carry on */
        }
        clearTimeout(timer);
        await holding;
        dispatch({ type: 'enriched', result });
        break;
      }
      case 'toEnglish': {
        // In the background: she is not kept waiting for it. The rules read the English when it comes.
        const job = (async () => {
          let text: string | null = null;
          try {
            const res = await api('/api/ai/translate', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ lang: e.lang, direction: 'to_en', items: [{ key: 'said', text: e.text }] }),
              signal: AbortSignal.timeout(TO_ENGLISH_MS),
            });
            if (res.ok) text = ((await res.json()) as { lines: Record<string, string> }).lines.said ?? null;
          } catch {
            /* the rules read her own words alone */
          }
          dispatch({ type: 'english', index: e.index, source: e.text, text });
        })();
        englishPending.current.add(job);
        void job.finally(() => englishPending.current.delete(job));
        break;
      }
      case 'understand': {
        silence.current.on = false;
        v.stopListening();
        setModeBoth('busy');
        // The model reads her story while any translation still on its way finishes: both are short.
        const settled = englishSettled();
        let result: { modules: string[]; covered: string[]; flags: string[] } | null = null;
        try {
          const res = await api('/api/ai/understand', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ utterances: e.utterances, lang: e.lang }),
            signal: AbortSignal.timeout(UNDERSTAND_WAIT_MS),
          });
          if (res.ok) result = ((await res.json()) as { result: { modules: string[]; covered: string[]; flags: string[] } }).result ?? null;
        } catch {
          /* too slow or offline: the follow-up is chosen from the rules alone */
        }
        await settled;
        dispatch({ type: 'understood', result });
        break;
      }
      case 'translate':
        // She is waiting for the line (the machine says so): hold the screen. Otherwise it goes on in the background.
        if (machine.current.phase === 'translating') {
          silence.current.on = false;
          v.stopListening();
          setModeBoth('busy');
        }
        void translateLines(e);
        break;
      case 'classify': {
        silence.current.on = false;
        v.stopListening();
        setModeBoth('busy');
        // The rules know no words in her language: the model says which of the allowed answers she meant.
        let intent: string | null = null;
        try {
          const res = await api('/api/ai/intent', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: e.text, kind: e.kind, lang: e.lang }),
            signal: AbortSignal.timeout(INTENT_WAIT_MS),
          });
          if (res.ok) intent = ((await res.json()) as { intent?: string }).intent ?? null;
        } catch {
          /* too slow or offline: the rules read it as well as they can */
        }
        dispatch({ type: 'classified', intent });
        break;
      }
      case 'fetchStatus': {
        setModeBoth('busy');
        let status: IntakeStatus | null = null;
        try {
          const res = await api(`/api/intake/${PATIENT_APPOINTMENT_ID}`);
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
        let reason: 'locked' | 'closed' | undefined;
        // Held in memory and retried for a short while on a network drop (v4 section 10).
        for (let attempt = 0; attempt < 4 && !ok && !conflict; attempt++) {
          try {
            const res = await postJson('/api/intake/approve', e.brief);
            ok = res.ok;
            conflict = res.status === 409;
            if (conflict) {
              // "already unlocked": the doctor can see it. Anything else: cancelled, no-show or past the slot.
              const why = ((await res.json().catch(() => ({}))) as { error?: string }).error ?? '';
              reason = /already unlocked/i.test(why) ? 'locked' : 'closed';
            }
            if (!ok && !conflict) break;
          } catch {
            await new Promise((r) => setTimeout(r, 2000));
          }
        }
        dispatch({ type: 'approved', ok, conflict, reason });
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
        break;
      case 'stop':
        break;
    }
  };

  // ---------- voice wiring ----------

  useEffect(() => {
    const v = new VoiceIO({
      onUtterance: (text, interrupted, heardLang) => {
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
      onSecondVoice: () => dispatch({ type: 'secondVoice' }),
      onMicProblem: (reason) => setMicNote(reason),
      onNote: (text) => console.info(text), // which speech service was used; never her words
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
        const res = await api('/api/demo/state');
        if (res.ok) l = LOCATION_LANG[((await res.json()) as DemoState).location_state] ?? 'hi';
      } catch {
        /* default Hindi */
      }
      await loadAi();
      machine.current = initialState(l, PATIENT_APPOINTMENT_ID, aiRef.current);
      v.resetSpeaker();
      v.cloud = aiRef.current; // with a key, Sarvam listens and speaks
      // Without a way to hear her, the conversation does not start: she is told why, aloud, in her language.
      const support = voiceSupport();
      const problem = !window.isSecureContext ? 'insecure' : !support.recognition ? 'no_listen' : !(await v.openMic()) ? 'no_mic' : null;
      if (problem) {
        setMicNote(MIC_NOTES[problem]);
        await v.speak(LINES[problem === 'no_listen' ? 'no_listen' : 'no_mic'][l], l);
        return;
      }
      setMicNote('');
    }
    dispatch({ type: 'tap' });
  };

  const buttonLabel =
    mode === 'paused' ? 'Resume' : mode === 'idle' ? (phase === 'waitAlone' ? 'I am alone now, continue' : 'Start speaking') : 'Pause';

  return (
    <section className="patient">
      <div className="phone" aria-label="Patient screen">
        <div className="phone__notch" />
        <canvas ref={canvas} className="phone__wave" aria-hidden="true" />
        <button type="button" className={`mic mic--${mode}`} aria-label={buttonLabel} onClick={onTap} disabled={mode === 'busy'}>
          <MicIcon mode={mode} />
        </button>
      </div>

      <aside className="aids" aria-label="Demo helper">
        <h2>Demo helper</h2>
        {micNote && (
          <p className="aids__problem" role="alert">
            {micNote}
          </p>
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
            Say each line when the app has asked. After an answer, say <code>bas</code> (&ldquo;that&rsquo;s all&rdquo;) or stay quiet for a few seconds.
          </p>
          <p className="aids__hint">
            Any time: <code>dobara</code> repeats, <code>ruko</code> pauses, <code>band&nbsp;karo</code> discards everything. At &ldquo;anything more?&rdquo;, <code>soch leti hoon</code> asks it to wait.
          </p>
        </div>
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
