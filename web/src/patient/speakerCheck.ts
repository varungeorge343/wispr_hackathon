// Dev A: notices another voice by pitch and loudness (v4 section 8, prototype version, no speaker
// model). It learns her voice from the first voiced frames of an intake, then compares. Only numbers
// are held, never audio. It cannot tell apart similar voices, or hear a quieter one under hers.

export interface Frame {
  pitch: number; // Hz
  rms: number; // loudness, 0 to 1
}

/** Voiced frames come ten a second. */
const LEARN_FRAMES = 20;
const WINDOW = 30;
const TRIGGER = 8;
const PITCH_DIFFERENCE = 0.3; // as a share of her pitch
const LOUDNESS = 0.25; // as a share of her loudness: quieter than this is not in the room

export interface Reading {
  learned: number;
  needed: number;
  armed: boolean;
  hers?: Frame;
  now?: Frame;
  /** Frames out of the recent window that did not sound like her. */
  other: number;
  trigger: number;
}

export class SpeakerCheck {
  private samples: Frame[] = [];
  private hers?: Frame;
  private now?: Frame;
  private recent: boolean[] = [];

  reset() {
    this.samples = [];
    this.hers = undefined;
    this.now = undefined;
    this.recent = [];
  }

  /** Takes one voiced frame. True when another voice has been heard long enough. */
  add(frame: Frame): boolean {
    this.now = frame;
    if (!this.hers) {
      this.samples.push(frame);
      if (this.samples.length >= LEARN_FRAMES) this.hers = { pitch: median(this.samples.map((s) => s.pitch)), rms: median(this.samples.map((s) => s.rms)) };
      return false;
    }
    const loudEnough = frame.rms >= LOUDNESS * this.hers.rms;
    const different = Math.abs(frame.pitch - this.hers.pitch) / this.hers.pitch > PITCH_DIFFERENCE;
    this.recent.push(loudEnough && different);
    if (this.recent.length > WINDOW) this.recent.shift();
    if (this.count() < TRIGGER) return false;
    this.recent = [];
    return true;
  }

  reading(): Reading {
    return { learned: this.samples.length, needed: LEARN_FRAMES, armed: Boolean(this.hers), hers: this.hers, now: this.now, other: this.count(), trigger: TRIGGER };
  }

  private count() {
    return this.recent.filter(Boolean).length;
  }
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/** Autocorrelation pitch estimate in Hz, or null when the frame is not clearly voiced. */
export function detectPitch(buf: Float32Array, sampleRate: number): number | null {
  const minLag = Math.floor(sampleRate / 400);
  const maxLag = Math.floor(sampleRate / 70);
  const size = Math.min(buf.length, 1024 + maxLag);
  const n = size - maxLag;
  let energy = 0;
  for (let i = 0; i < n; i++) energy += buf[i] * buf[i];
  if (energy === 0) return null;
  const r: number[] = [];
  for (let lag = minLag; lag <= maxLag; lag++) {
    let c = 0;
    for (let i = 0; i < n; i++) c += buf[i] * buf[i + lag];
    r.push(c / energy);
  }
  const best = Math.max(...r);
  if (best < 0.55) return null;
  // Twice or three times the period correlates just as well, so take the first strong peak, not the
  // highest: otherwise a voice reads as half its pitch and looks like someone else.
  for (let i = 1; i < r.length - 1; i++) {
    if (r[i] >= 0.9 * best && r[i] >= r[i - 1] && r[i] >= r[i + 1]) return sampleRate / (minLag + i);
  }
  return null; // the peak lies outside the range of a voice
}
