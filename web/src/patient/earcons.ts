// Dev A: short sounds so a woman who cannot read knows when it is her turn, when the app has paused
// for privacy, and when her summary has gone. Generated in the browser; nothing to download.

let audio: AudioContext | null = null;

/** Longest cue in milliseconds: the second-voice check ignores the mic for this long. */
export const CUE_MS = 450;

function tone(freq: number, ms: number, delayMs = 0, gain = 0.06) {
  if (typeof window === 'undefined' || !('AudioContext' in window)) return;
  audio ??= new AudioContext();
  if (audio.state === 'suspended') void audio.resume();
  const start = audio.currentTime + delayMs / 1000;
  const osc = audio.createOscillator();
  const level = audio.createGain();
  osc.frequency.setValueAtTime(freq, start);
  level.gain.setValueAtTime(0.0001, start);
  level.gain.exponentialRampToValueAtTime(gain, start + 0.02);
  level.gain.exponentialRampToValueAtTime(0.0001, start + ms / 1000);
  osc.connect(level).connect(audio.destination);
  osc.start(start);
  osc.stop(start + ms / 1000 + 0.02);
}

export const earcons = {
  /** Soft rising pair: "I am listening to you now." */
  listening: () => {
    tone(440, 90);
    tone(587, 130, 80);
  },
  /** Falling pair, quieter: "paused". Kept soft so it does not draw anyone's attention. */
  paused: () => {
    tone(360, 100, 0, 0.04);
    tone(260, 140, 90, 0.04);
  },
  /** Three rising notes: "sent". */
  sent: () => {
    tone(523, 100);
    tone(659, 100, 90);
    tone(784, 180, 180);
  },
};
