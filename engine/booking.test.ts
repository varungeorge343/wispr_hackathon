import { describe, expect, it } from 'vitest';
import { BOOKING_SLOTS } from '../shared/seed';
import { type Effect, type Event, type MachineState, initialState, step } from './machine';

const heard = (text: string): Event => ({ type: 'utterance', text });
const says = (effects: Effect[]) => effects.flatMap((e) => (e.type === 'say' ? [e.key] : []));

/** To the consent question, for a patient with or without an appointment. */
function atReadback(unbooked: boolean): MachineState {
  let s = step(initialState('hi', 'apt-sunita'), { type: 'tap' }).state;
  s = step(s, { type: 'status', status: unbooked ? { status: 'none', unbooked: true } : { status: 'none' } }).state;
  for (const text of ['haan', 'teen hafte se neeche safed paani aa raha hai', 'bas', 'bas']) s = step(s, heard(text)).state;
  if (s.phase === 'regather') s = step(s, heard('bas')).state;
  expect(s.phase).toBe('readback');
  return s;
}

describe('booking by voice', () => {
  it('sends straight away when she already has an appointment', () => {
    const r = step(atReadback(false), heard('haan'));
    expect(r.effects.map((e) => e.type)).toEqual(['approve']);
  });

  it('offers two times, books the chosen one, then sends', () => {
    for (const [answer, index] of [['subah das baje', 0], ['शाम को', 1], ['pehla', 0], ['4 baje', 1]] as const) {
      const offer = step(atReadback(true), heard('haan'));
      expect(says(offer.effects)).toEqual(['offer_slots']);
      const book = step(offer.state, heard(answer));
      expect(book.effects, answer).toEqual([{ type: 'book', slot: BOOKING_SLOTS[index] }]);
      const sent = step(book.state, { type: 'booked', ok: true });
      expect(says(sent.effects)).toEqual([`booked_${index}`]);
      expect(sent.effects.at(-1)?.type).toBe('approve');
    }
  });

  it('asks again once, then returns to the consent question', () => {
    const offer = step(atReadback(true), heard('haan')).state;
    const again = step(offer, heard('haan'));
    expect(says(again.effects)).toEqual(['slot_again']);
    const gaveUp = step(again.state, heard('subah ya shaam'));
    expect(says(gaveUp.effects)[0]).toBe('no_slot');
    expect(gaveUp.effects.some((e) => e.type === 'approve' || e.type === 'book')).toBe(false);
  });

  it('goes back to the consent question if booking fails', () => {
    const book = step(step(atReadback(true), heard('haan')).state, heard('pehla')).state;
    const failed = step(book, { type: 'booked', ok: false });
    expect(failed.state.phase).toBe('readback');
    expect(says(failed.effects)).toEqual(['send_failed']);
  });
});
