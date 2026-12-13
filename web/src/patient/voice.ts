// Dev A: speech recognition, speech output, waveform, second-voice detection.
// Uses the browser's Web Speech API (Chrome and Edge). With a Sarvam key, the browser still notices
// when she starts, stops or interrupts, but her words come from Sarvam and its voice speaks: each turn
// is recorded in page memory, sent once and dropped. Without a key nothing is recorded.
import { privacyStop } from '../../../engine/machine';
import { timing } from './timing';
import { wordCount } from '../../../engine/extract';
import { LANGUAGES, isCore, languageOf, recognitionCode, trustLanguage } from '../../../engine/languages';
import { isHerSpeech, stripEcho } from './echo';
import { Clip, type Heard, fetchSpeech, transcribe } from './sarvamVoice';
import { type Reading, SpeakerCheck, detectPitch } from './speakerCheck';

/** A language the page is in: any language Sarvam can hear, by its short code ("hi", "te", "kok"). */
type Lang = string;
/** The browser's code for a language, for its own voices. */
const browserCode = (lang: Lang) => languageOf(lang)?.browser ?? 'hi-IN';

/** A pause shorter than this is part of the same answer (v4 4.3). */
const END_OF_ANSWER_MS = 2500;
/** Voice this long, with the browser writing nothing, is still a turn (a language it was not set to). */
const VOICED_TURN_MS = 500;
/** A recording with less voice than this is not sent: from silence the service can invent words. */
const VOICED_CLIP_MS = 200;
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
  /** `lang` is the language Sarvam heard, when it did the listening. */
  onUtterance(text: string, interrupted: boolean, lang?: Lang): void;
  /** Something worth showing in the demo captions. */
  onNote(text: string): void;
  /** She started talking over the app: speech has stopped and the mic is now listening to her. */
  onBargeIn(): void;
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

  // Interrupting: recognition stays on while the app speaks, to catch her talking over it.
  allowInterrupt = true;
  private monitoring = false;
  private spoken = ''; // what the app has been saying since monitoring began
  private echoResults = 0; // results below this index may start with the app's own words
  private barged = false;

  private speaker = new SpeakerCheck(); // second-voice check (v4 section 8)
  private noiseFloor = 0.004;
  autoPause = true;
  private cueUntil = 0;

  // Sarvam listening and voice: set when the server has a key and the switch is on.
  cloud = false;
  /** While the conversation's language is still open, Sarvam is asked to detect it. */
  autoLang = false;
  /** Replies still being written out: the silence timers wait for them. */
  pending = 0;
  private langKey: Lang = 'hi';
  private clip?: Clip;
  private turns: Promise<void> = Promise.resolve();
  /** Moves on whenever listening is stopped, so late replies are dropped. */
  private generation = 0;
  private voicedMs = 0;
  private lastVoiceAt = 0;
  private audio?: HTMLAudioElement;
  private endAudio?: () => void;
  private ttsAbort?: AbortController;

  constructor(private events: VoiceEvents) {}

  get micOpen() {
    return Boolean(this.stream);
  }

  /**
   * Opens the mic for the waveform and the second-voice check. Noise suppression and auto gain are
   * off because they can flatten another voice and distort loudness; the recogniser captures on its own.
   */
  async openMic(): Promise<boolean> {
    if (this.stream) return true;
    try {
      const supported = navigator.mediaDevices.getSupportedConstraints() as Record<string, boolean>;
      const audio: MediaTrackConstraints = {};
      if (supported.noiseSuppression) audio.noiseSuppression = false;
      if (supported.echoCancellation) audio.echoCancellation = true;
      if (supported.autoGainControl) audio.autoGainControl = false;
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

  /** A new intake: forget the voice learned in the last one. */
  resetSpeaker() {
    this.speaker.reset();
  }

  /** The app is playing a sound cue: it must not be taken for a voice. */
  ignoreFor(ms: number) {
    this.cueUntil = Date.now() + ms;
  }

  /** What the second-voice check currently sees, for the demo aids. */
  voiceReading(): Reading {
    return this.speaker.reading();
  }

  // ---------- speaking ----------

  /**
   * Speaks the text in short sentences (Chrome cuts long utterances). When she may interrupt,
   * recognition stays on to catch her; otherwise the mic is muted meanwhile.
   */
  speak(text: string, lang: Lang, interruptible = false): Promise<void> {
    if (interruptible && this.allowInterrupt && this.stream && recognitionCtor()) this.monitor(text, lang);
    else this.stopListening();
    const token = ++this.speakToken;
    if (!this.cloud) return this.browserSpeak(text, lang, token);
    this.speaking = true;
    return this.sarvamSpeak(text, lang, token).then((played) => {
      if (token !== this.speakToken) return;
      if (played) {
        this.speaking = false;
        return;
      }
      this.events.onNote('Sarvam voice unavailable for that line: used the browser voice.');
      return this.browserSpeak(text, lang, token);
    });
  }

  /** False when there was no audio to play, so the browser voice is needed. */
  private async sarvamSpeak(text: string, lang: Lang, token: number): Promise<boolean> {
    const abort = (this.ttsAbort = new AbortController());
    const blob = await fetchSpeech(text, lang, abort.signal);
    if (token !== this.speakToken) return true; // stopped while waiting
    if (!blob) return false;
    const url = URL.createObjectURL(blob);
    const audio = (this.audio = new Audio(url));
    let guard: ReturnType<typeof setTimeout> | undefined;
    const played = await new Promise<boolean>((resolve) => {
      guard = setTimeout(() => resolve(true), 5000 + text.length * 150);
      this.endAudio = () => resolve(true);
      audio.onended = () => resolve(true);
      audio.onerror = () => resolve(false);
      audio.play().catch(() => resolve(false));
    });
    clearTimeout(guard);
    URL.revokeObjectURL(url);
    return played;
  }

  private browserSpeak(text: string, lang: Lang, token: number): Promise<void> {
    if (!('speechSynthesis' in window)) return wait(Math.min(4000, 400 + text.length * 40));
    const code = browserCode(lang);
    const voice = pickVoice(code);
    // No voice can read this language (Bulbul has none, and neither has the browser): the text is on screen.
    if (!voice && !isCore(lang) && lang !== 'en') return wait(Math.min(4000, 400 + text.length * 40));
    // "डॉ." is a short form, not the end of a sentence.
    const parts = text.split(/(?<=[।.?!])(?<!डॉ\.|डा\.|Dr\.)\s+/).filter((p) => p.trim());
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
        u.rate = 1;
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
    this.ttsAbort?.abort();
    this.audio?.pause();
    this.endAudio?.();
    if ('speechSynthesis' in window) speechSynthesis.cancel();
  }

  // ---------- listening ----------

  listen(lang: Lang) {
    const wasMonitoring = this.monitoring;
    this.monitoring = false;
    this.resetHeard();
    this.listening = true;
    this.langKey = lang;
    if (!this.stream) return; // typed input only
    if (!this.prepareRec(lang)) return;
    // Drop whatever was picked up while the app was speaking; onend starts a clean session.
    if (wasMonitoring) this.rec?.abort();
    this.startRec();
    this.startClip();
  }

  private startClip() {
    if (!this.cloud || !this.stream || this.clip) return;
    this.voicedMs = 0;
    try {
      this.clip = new Clip(this.stream);
    } catch {
      this.events.onNote('This browser cannot record for Sarvam: using the browser to listen.');
    }
  }

  private dropClip() {
    this.clip?.discard();
    this.clip = undefined;
    this.voicedMs = 0;
  }

  /** Recognition during the app's own speech. Nothing heard here is kept unless it is hers. */
  private monitor(text: string, lang: Lang) {
    const starting = !this.monitoring;
    this.listening = false;
    this.monitoring = true;
    this.spoken = starting ? text : `${this.spoken} ${text}`;
    this.dropClip(); // never record the app's own voice
    if (!starting || !this.prepareRec(lang)) return;
    this.finals = [];
    this.interim = '';
    this.echoResults = 0;
    this.barged = false;
    this.rec?.abort();
    this.startRec();
  }

  private resetHeard() {
    this.finals = [];
    this.interim = '';
    this.spoken = '';
    this.echoResults = 0;
    this.barged = false;
  }

  private prepareRec(lang: Lang): boolean {
    this.lang = recognitionCode(lang);
    const Ctor = recognitionCtor();
    if (!Ctor) return false;
    if (!this.rec) {
      this.rec = new Ctor();
      this.rec.continuous = true;
      this.rec.interimResults = true;
      this.rec.onresult = (e) => this.onResult(e);
      this.rec.onerror = (e) => {
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
          this.listening = false;
          this.monitoring = false;
          this.events.onMicProblem('Speech recognition was blocked. Allow the microphone in the browser, then reload the page.');
        } else if (e.error === 'network') {
          this.events.onMicProblem('Speech recognition needs internet. Check the connection; it retries on its own.');
        } else if (e.error === 'language-not-supported') {
          this.events.onMicProblem(`This browser cannot recognise ${this.lang}. Try Chrome or Edge, or add a SARVAM_API_KEY.`);
        }
      };
      this.rec.onend = () => {
        this.echoResults = 0; // a new session numbers its results from zero
        if (this.listening || this.monitoring) this.startRec(); // Chrome stops after a while; keep listening
      };
    }
    this.rec.lang = this.lang;
    return true;
  }

  private onResult(e: RecognitionEvent) {
    if (this.monitoring) {
      let heard = '';
      for (let i = e.resultIndex; i < e.results.length; i++) heard += ` ${e.results[i][0].transcript}`;
      if (!isHerSpeech(heard, this.spoken)) return; // the app hearing itself
      this.stopSpeaking();
      this.monitoring = false;
      this.listening = true;
      this.barged = true;
      this.echoResults = e.results.length;
      this.events.onBargeIn();
    }
    if (!this.listening) return;
    this.interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      const text = i < this.echoResults ? stripEcho(r[0].transcript, this.spoken) : r[0].transcript;
      if (r.isFinal) this.finals.push(text);
      else this.interim += text;
    }
    this.lastResultAt = Date.now();
    this.events.onActivity();
  }

  private emit(heard: string) {
    timing('endpoint', Date.now() - (heard ? this.lastResultAt : this.lastVoiceAt));
    const text = heard.replace(/\s+/g, ' ').trim();
    const interrupted = this.barged;
    this.finals = [];
    this.interim = '';
    this.barged = false;
    // An interrupted reply has no recording (it would hold the app's voice): the browser's text is used.
    if (privacyStop(text)) {
      this.dropClip();
      this.events.onUtterance(text, interrupted);
      return;
    }
    const voiced = this.voicedMs >= VOICED_CLIP_MS;
    const clip = interrupted || !voiced ? undefined : this.clip;
    if (!clip) this.clip?.discard();
    this.clip = undefined;
    if (this.listening) this.startClip();
    if (!clip && !this.pending) {
      if (text) this.events.onUtterance(text, interrupted);
      return;
    }
    const current = this.langKey;
    const lang = this.autoLang ? 'auto' : current;
    const generation = this.generation;
    const active = () => generation === this.generation;
    const better: Promise<Heard | null> = clip ? clip.finish().then((pieces) => active() ? transcribe(pieces, lang, active) : null) : Promise.resolve(null);
    this.pending++;
    // One after another, so replies stay in the order she said them.
    this.turns = this.turns.then(async () => {
      const heardBy = await better;
      this.pending--;
      if (generation !== this.generation) return; // paused or moved on
      if (clip && !heardBy && text) this.events.onNote('Sarvam could not write out that reply: used the browser.');
      // A word or two in a script several languages share is too little to switch on: the browser's text is used.
      // A short reply in a script only one language uses (Telugu, Tamil ...) names its language plainly, and is kept.
      const doubtful = heardBy?.lang && !trustLanguage(heardBy.text, heardBy.lang, current, wordCount(heardBy.text));
      const kept = doubtful ? null : heardBy;
      const words = kept?.text ?? text;
      if (words) this.events.onUtterance(words, interrupted, kept?.lang);
    });
  }

  private startRec() {
    try {
      this.rec?.start();
    } catch {
      /* already started */
    }
  }

  stopListening() {
    this.generation++;
    this.dropClip(); // a pause or a second voice: nothing recorded is sent
    this.listening = false;
    this.monitoring = false;
    this.resetHeard();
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
      this.emit([...this.finals, this.interim].join(' '));
    } else if (this.listening && this.clip && !this.finals.length && !this.interim && this.voicedMs >= VOICED_TURN_MS && now - this.lastVoiceAt > END_OF_ANSWER_MS + 700) {
      this.emit('');
    }
    if (this.listening && !this.speaking && now > this.cueUntil) this.checkVoices();
  }

  private checkVoices() {
    const data = this.wave();
    if (!data || !this.ctx) return;
    let sum = 0;
    for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
    const rms = Math.sqrt(sum / data.length);
    if (rms < this.noiseFloor * 1.5) {
      this.noiseFloor = this.noiseFloor * 0.95 + rms * 0.05;
      return;
    }
    // The floor is low because the stream has no auto gain.
    const pitch = detectPitch(data, this.ctx.sampleRate);
    if (!pitch || rms < Math.max(0.006, this.noiseFloor * 3)) return;
    if (this.clip) {
      this.voicedMs += 100;
      this.lastVoiceAt = Date.now();
      if (this.voicedMs >= VOICED_TURN_MS) this.events.onActivity();
    }
    if (this.speaker.add({ pitch, rms }) && this.autoPause) this.events.onSecondVoice();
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
  const base = code.split(/[-_]/)[0].toLowerCase(); // "kok-IN" is Konkani, not Korean
  const forLang = voices.filter((v) => v.lang.replace('_', '-').toLowerCase().startsWith(base));
  const exact = forLang.filter((v) => v.lang.replace('_', '-').toLowerCase() === code.toLowerCase());
  const pool = exact.length ? exact : forLang;
  return pool.find((v) => FEMALE_HINTS.some((h) => v.name.toLowerCase().includes(h))) ?? pool[0];
}

/** Which of our languages this browser can speak aloud. */
export function voicesAvailable(): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const l of LANGUAGES) out[l.code] = Boolean(pickVoice(l.browser));
  return out;
}
