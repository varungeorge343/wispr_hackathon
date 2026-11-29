import { describe, expect, it } from 'vitest';
import { type Frame, SpeakerCheck, detectPitch } from './speakerCheck';

/** One analyser window of a voice-like tone: a fundamental and one harmonic. */
function tone(hz: number, rate = 48000): Float32Array {
  return Float32Array.from({ length: 2048 }, (_, i) => 0.18 * Math.sin((2 * Math.PI * hz * i) / rate) + 0.06 * Math.sin((4 * Math.PI * hz * i) / rate));
}

describe('pitch', () => {
  it('reads the pitch itself, not half of it', () => {
    for (const hz of [100, 130, 165, 210, 240, 300]) {
      for (const rate of [44100, 48000]) expect(Math.abs(detectPitch(tone(hz, rate), rate)! - hz)).toBeLessThan(hz * 0.03);
    }
  });

  it('finds none in silence', () => {
    expect(detectPitch(new Float32Array(2048), 48000)).toBeNull();
  });
});

const HERS: Frame = { pitch: 210, rms: 0.05 };
const OTHER: Frame = { pitch: 130, rms: 0.03 };

/** Feeds a frame several times; true if any of them raised the alarm. */
function feed(check: SpeakerCheck, frame: Frame, times: number): boolean {
  let alarm = false;
  for (let i = 0; i < times; i++) alarm = check.add(frame) || alarm;
  return alarm;
}
function armed(): SpeakerCheck {
  const check = new SpeakerCheck();
  feed(check, HERS, 20);
  return check;
}

describe('second-voice check', () => {
  it('learns her voice from the first 2 seconds, then arms', () => {
    const check = new SpeakerCheck();
    feed(check, HERS, 19);
    expect(check.reading().armed).toBe(false);
    feed(check, HERS, 1);
    expect(check.reading()).toMatchObject({ armed: true, hers: HERS });
  });

  it('stays quiet while her pitch moves a little', () => {
    const check = armed();
    for (const pitch of [180, 240, 195, 230]) expect(feed(check, { pitch, rms: 0.05 }, 20)).toBe(false);
  });

  it('raises the alarm for a different voice speaking in her gaps', () => {
    expect(feed(armed(), OTHER, 8)).toBe(true);
  });

  it('counts a voice at a third of her loudness, such as someone across the room', () => {
    expect(feed(armed(), { pitch: 130, rms: 0.017 }, 8)).toBe(true);
  });

  it('counts the other voice even when it alternates with hers', () => {
    const check = armed();
    let alarm = false;
    for (let i = 0; i < 15; i++) alarm = feed(check, OTHER, 1) || feed(check, HERS, 1) || alarm;
    expect(alarm).toBe(true);
  });

  it('ignores a few odd frames', () => {
    const check = armed();
    expect(feed(check, OTHER, 7)).toBe(false);
    expect(feed(check, HERS, 30)).toBe(false);
    expect(feed(check, OTHER, 7)).toBe(false);
  });

  it('ignores a voice far quieter than hers', () => {
    expect(feed(armed(), { pitch: 130, rms: 0.01 }, 60)).toBe(false);
  });

  it('keeps the learned voice fixed, so another voice cannot take it over', () => {
    const check = armed();
    feed(check, OTHER, 100);
    expect(check.reading().hers).toEqual(HERS);
  });

  it('forgets everything on reset', () => {
    const check = armed();
    check.reset();
    expect(check.reading()).toMatchObject({ armed: false, learned: 0, hers: undefined });
  });
});
