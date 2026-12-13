// Dev A: the call's audio. Exotel sends and takes raw 16-bit little-endian mono PCM at 8 kHz.

export const RATE = 8000;
export const BYTES_PER_MS = (RATE * 2) / 1000;
/** Exotel wants each chunk to be at least 100 ms and a multiple of 320 bytes. */
export const CHUNK = 3200;

/** Cut into chunks Exotel accepts, the last one filled out with silence. */
export function chunks(pcm: Buffer): Buffer[] {
  const padded = Buffer.alloc(Math.ceil(pcm.length / CHUNK) * CHUNK);
  pcm.copy(padded);
  return Array.from({ length: padded.length / CHUNK }, (_, i) => padded.subarray(i * CHUNK, (i + 1) * CHUNK));
}

/** The samples alone, whether or not they came wrapped in a WAV header. */
export function stripWav(audio: Buffer): Buffer {
  if (audio.length < 12 || audio.toString('ascii', 0, 4) !== 'RIFF') return audio;
  for (let at = 12; at + 8 <= audio.length; at += 8 + audio.readUInt32LE(at + 4)) {
    if (audio.toString('ascii', at, at + 4) === 'data') return audio.subarray(at + 8);
  }
  return audio;
}

/** Her samples as a WAV file, for the listening service. */
export function wav(pcm: Buffer): Buffer {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16); // format block size
  h.writeUInt16LE(1, 20); // PCM
  h.writeUInt16LE(1, 22); // mono
  h.writeUInt32LE(RATE, 24);
  h.writeUInt32LE(RATE * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

export function loudness(pcm: Buffer): number {
  const n = pcm.length >> 1;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += pcm.readInt16LE(i * 2) ** 2;
  return n ? Math.sqrt(sum / n) : 0;
}

const QUIET_ENDS_MS = 1500;
const MIN_VOICE_MS = 200;
/** The listening service takes at most 30 seconds. */
const LONGEST_MS = 25_000;
const BEFORE_MS = 300;
const FLOOR = 500; // out of 32767: line noise stays under this

/**
 * Finds her turns in the stream by loudness. There is no browser to do it on a phone call.
 * The line's noise level drops at once to any quieter moment and creeps up towards anything louder, so a
 * steady fan or street raises the bar and a turn can still end. The dips inside speech keep it low.
 */
export class Turn {
  private kept: Buffer[] = [];
  private length = 0;
  private voiced = 0;
  private quiet = 0;
  private noise = 0;

  /** Enough of her voice to be her starting to speak, not a click. */
  get speaking(): boolean {
    return this.voiced >= MIN_VOICE_MS;
  }

  /** Takes one piece of audio; returns a whole turn when she has stopped. */
  push(pcm: Buffer): { voice: boolean; done?: Buffer } {
    const level = loudness(pcm);
    const ms = pcm.length / BYTES_PER_MS;
    this.noise = level < this.noise ? level : this.noise + (level - this.noise) * (1 - 0.99 ** (ms / 100));
    const voice = level > Math.max(FLOOR, this.noise * 2.5);
    this.kept.push(pcm);
    this.length += ms;
    if (voice) {
      this.voiced += ms;
      this.quiet = 0;
    } else this.quiet += ms;

    if (!this.voiced) {
      // Only the moment before she starts is worth keeping.
      while (this.length > BEFORE_MS) this.length -= this.kept.shift()!.length / BYTES_PER_MS;
      return { voice };
    }
    if (this.quiet < QUIET_ENDS_MS && this.length < LONGEST_MS) return { voice };
    return { voice, done: this.take() };
  }

  /** What she has said so far, or nothing if it was only noise. */
  take(): Buffer | undefined {
    const said = this.voiced >= MIN_VOICE_MS ? Buffer.concat(this.kept) : undefined;
    this.reset();
    return said;
  }

  reset() {
    this.kept = [];
    this.length = this.voiced = this.quiet = 0;
  }
}
