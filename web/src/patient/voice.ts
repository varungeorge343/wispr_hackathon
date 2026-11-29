// Dev A: speech recognition, speech output, waveform, second-voice detection.
// Uses the browser's Web Speech API (Chrome and Edge). No audio is recorded or stored:
// the mic feeds only the waveform, a loudness/pitch check and the browser's recogniser.
import type { Lang } from '../../../engine/extract';

export const LANG_CODES: Record<Lang, string> = { hi: 'hi-IN', ta: 'ta-IN', bn: 'bn-IN', mr: 'mr-IN' };
export const LANG_NAMES: Record<Lang, string> = { hi: 'Hindi', ta: 'Tamil', bn: 'Bengali', mr: 'Marathi' };

/** A pause shorter than this is part of the same answer (v4 4.3). */
const END_OF_ANSWER_MS = 2500;
const FEMALE_HINTS = ['female', 'swara', 'kalpana', 'heera', 'lekha', 'neerja', 'pallavi', 'shruti', 'tanishaa', 'aarohi', 'ananya', 'google हिन्दी', 'google हिंदी', 'pallavi', 'sapna', 'tanuja', 'vani', 'veena'];

interface RecognitionResult {
  isFinal: boolean;
  0: { transcript: string };
}
interface RecognitionEvent {
  resultIndex: number;
  results: ArrayLike<RecognitionResult>;
}
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: RecognitionEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}
type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | undefined {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

export function voiceSupport() {
  return { recognition: Boolean(recognitionCtor()), synthesis: 'speechSynthesis' in window };
}

export interface VoiceEvents {
  onUtterance(text: string): void;
  onActivity(): void;
  onSecondVoice(): void;
  onMicProblem(reason: string): void;
}

export class VoiceIO {
  private stream?: MediaStream;
  private ctx?: AudioContext;
  private analyser?: AnalyserNode;
  private buf = new Float32Array(2048);
  private rec?: Recognition;
  private listening = false;
  private lang = 'hi-IN';
  private finals: string[] = [];
  private interim = '';
  private lastResultAt = 0;
  private timer?: ReturnType<typeof setInterval>;
  private speakToken = 0;
  speaking = false;

  // Second-voice check (v4 section 8, prototype version: loudness + pitch, not speaker embeddings).
  private learning = false;
  private samples: { pitch: number; rms: number }[] = [];
  private profile: { pitch: number; rms: number } | null = null;
  private otherMs = 0;
  private noiseFloor = 0.01;
  autoPause = true;

  constructor(private events: VoiceEvents) {}

  get micOpen() {
    return Boolean(this.stream);
  }

  /** Opens the mic with the browser's own noise suppression and echo cancellation where supported. */
  async openMic(): Promise<boolean> {
    if (this.stream) return true;
    try {
      const supported = navigator.mediaDevices.getSupportedConstraints() as Record<string, boolean>;
      const audio: MediaTrackConstraints = {};
      if (supported.noiseSuppression) audio.noiseSuppression = true;
      if (supported.echoCancellation) audio.echoCancellation = true;
      if (supported.autoGainControl) audio.autoGainControl = true;
      this.stream = await navigator.mediaDevices.getUserMedia({ audio });
      this.ctx = new AudioContext();
      const src = this.ctx.createMediaStreamSource(this.stream);
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 2048;
      src.connect(this.analyser);
      this.timer = setInterval(() => this.tick(), 100);
      return true;
    } catch {
      return false;
    }
  }

  /** Time-domain samples for the waveform, or null without a mic. */
  wave(): Float32Array | null {
    if (!this.analyser) return null;
    this.analyser.getFloatTimeDomainData(this.buf);
    return this.buf;
  }

  setLearning(on: boolean) {
    this.learning = on;
  }

  // ---------- speaking ----------

  /** Speaks the text in short sentences (Chrome cuts long utterances). The mic is muted meanwhile. */
  speak(text: string, lang: Lang): Promise<void> {
    this.stopListening();
    const token = ++this.speakToken;
    if (!('speechSynthesis' in window)) return wait(Math.min(4000, 400 + text.length * 40));
    const code = LANG_CODES[lang];
    const voice = pickVoice(code);
    const parts = text.split(/(?<=[।.?!])\s+/).filter((p) => p.trim());
    this.speaking = true;
    return new Promise<void>((resolve) => {
      let i = 0;
      const next = () => {
        if (token !== this.speakToken || i >= parts.length) {
          this.speaking = token === this.speakToken ? false : this.speaking;
          resolve();
          return;
        }
        const u = new SpeechSynthesisUtterance(parts[i++]);
        u.lang = voice?.lang ?? code;
        if (voice) u.voice = voice;
        u.rate = 0.85;
        u.pitch = 1.05;
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(guard);
          next();
        };
        // Some voices never fire "end"; never hang the conversation on that.
        const guard = setTimeout(finish, 2500 + u.text.length * 120);
        u.onend = finish;
        u.onerror = finish;
        speechSynthesis.speak(u);
      };
      next();
    });
  }

  stopSpeaking() {
    this.speakToken++;
    this.speaking = false;
    if ('speechSynthesis' in window) speechSynthesis.cancel();
  }

  // ---------- listening ----------

  listen(lang: Lang) {
    this.lang = LANG_CODES[lang];
    this.finals = [];
    this.interim = '';
    this.listening = true;
    this.otherMs = 0;
    if (!this.stream) return; // typed input only
    const Ctor = recognitionCtor();
    if (!Ctor) return;
    if (!this.rec) {
      this.rec = new Ctor();
      this.rec.continuous = true;
      this.rec.interimResults = true;
      this.rec.onresult = (e) => {
        this.interim = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i];
          if (r.isFinal) this.finals.push(r[0].transcript);
          else this.interim += r[0].transcript;
        }
        this.lastResultAt = Date.now();
        this.events.onActivity();
      };
      this.rec.onerror = (e) => {
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
          this.listening = false;
          this.events.onMicProblem('Speech recognition was blocked. Use the typed input.');
        } else if (e.error === 'network') {
          this.events.onMicProblem('Speech recognition needs internet. Use the typed input.');
        } else if (e.error === 'language-not-supported') {
          this.events.onMicProblem(`This browser cannot recognise ${this.lang}. Use the typed input.`);
        }
      };
      this.rec.onend = () => {
        if (this.listening) this.startRec(); // Chrome stops after a while; keep listening
      };
    }
    this.rec.lang = this.lang;
    this.startRec();
  }

  private startRec() {
    try {
      this.rec?.start();
    } catch {
      /* already started */
    }
  }

  stopListening() {
    this.listening = false;
    this.finals = [];
    this.interim = '';
    try {
      this.rec?.abort();
    } catch {
      /* not running */
    }
  }

  get isListening() {
    return this.listening;
  }

  private tick() {
    const now = Date.now();
    if (this.listening && (this.finals.length || this.interim) && now - this.lastResultAt > END_OF_ANSWER_MS) {
      const text = [...this.finals, this.interim].join(' ').replace(/\s+/g, ' ').trim();
      this.finals = [];
      this.interim = '';
      if (text) this.events.onUtterance(text);
    }
    if (this.listening && !this.speaking) this.checkVoices();
  }

  private checkVoices() {
    const data = this.wave();
    if (!data || !this.ctx) return;
    let sum = 0;
    for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
    const rms = Math.sqrt(sum / data.length);
    if (rms < this.noiseFloor * 1.5) {
      this.noiseFloor = this.noiseFloor * 0.95 + rms * 0.05;
      this.otherMs = Math.max(0, this.otherMs - 100);
      return;
    }
    const pitch = detectPitch(data, this.ctx.sampleRate);
    if (!pitch || rms < Math.max(0.012, this.noiseFloor * 3)) return;

    if (this.learning) {
      this.samples.push({ pitch, rms });
      if (this.samples.length >= 15) {
        const pitches = this.samples.map((s) => s.pitch).sort((a, b) => a - b);
        this.profile = { pitch: pitches[Math.floor(pitches.length / 2)], rms: this.samples.reduce((a, s) => a + s.rms, 0) / this.samples.length };
      }
      return;
    }
    if (!this.profile || !this.autoPause) return;
    const loudEnough = rms >= 0.6 * this.profile.rms; // in the room, not the next room
    const different = Math.abs(pitch - this.profile.pitch) / this.profile.pitch > 0.3;
    if (loudEnough && different) this.otherMs += 100;
    else this.otherMs = Math.max(0, this.otherMs - 200);
    if (this.otherMs >= 1500) {
      this.otherMs = 0;
      this.events.onSecondVoice();
    }
  }

  get hasVoiceProfile() {
    return Boolean(this.profile);
  }

  close() {
    this.stopSpeaking();
    this.stopListening();
    if (this.timer) clearInterval(this.timer);
    this.stream?.getTracks().forEach((t) => t.stop());
    void this.ctx?.close();
    this.stream = undefined;
    this.ctx = undefined;
    this.analyser = undefined;
    this.rec = undefined;
  }
}

function wait(ms: number) {
  return new Promise<void>((r) => setTimeout(r, ms));
}

/** A female voice for the language when the browser has one; otherwise any voice for it. */
export function pickVoice(code: string): SpeechSynthesisVoice | undefined {
  if (!('speechSynthesis' in window)) return undefined;
  const voices = speechSynthesis.getVoices();
  const base = code.slice(0, 2).toLowerCase();
  const forLang = voices.filter((v) => v.lang.replace('_', '-').toLowerCase().startsWith(base));
  const exact = forLang.filter((v) => v.lang.replace('_', '-').toLowerCase() === code.toLowerCase());
  const pool = exact.length ? exact : forLang;
  return pool.find((v) => FEMALE_HINTS.some((h) => v.name.toLowerCase().includes(h))) ?? pool[0];
}

/** Which of our languages this browser can speak aloud. */
export function voicesAvailable(): Record<Lang, boolean> {
  const out = {} as Record<Lang, boolean>;
  for (const [lang, code] of Object.entries(LANG_CODES) as [Lang, string][]) out[lang] = Boolean(pickVoice(code));
  return out;
}

/** Autocorrelation pitch estimate in Hz, or null when the frame is not clearly voiced. */
function detectPitch(buf: Float32Array, sampleRate: number): number | null {
  const minLag = Math.floor(sampleRate / 400);
  const maxLag = Math.floor(sampleRate / 70);
  const size = Math.min(buf.length, 1024 + maxLag);
  const n = size - maxLag;
  let energy = 0;
  for (let i = 0; i < n; i++) energy += buf[i] * buf[i];
  if (energy === 0) return null;
  let best = 0;
  let bestLag = -1;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let c = 0;
    for (let i = 0; i < n; i++) c += buf[i] * buf[i + lag];
    const r = c / energy;
    if (r > best) {
      best = r;
      bestLag = lag;
    }
  }
  if (best < 0.55 || bestLag < 0) return null;
  return sampleRate / bestLag;
}
