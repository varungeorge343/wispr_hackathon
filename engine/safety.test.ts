import { describe, expect, it } from 'vitest';
import { BOOKING_SLOTS } from '../shared/seed';
import { isConsent, isNo, isYes } from './extract';
import { type Effect, type Event, type MachineState, initialState, step } from './machine';
import { buildBrief, emptyIntake, mergeAddition } from './summary';

const heard = (text: string): Event => ({ type: 'utterance', text });
const says = (effects: Effect[]) => effects.flatMap((e) => (e.type === 'say' ? [e.key] : []));
const run = (s: MachineState, ...events: Event[]) => events.reduce((r, ev) => step(r.state, ev), { state: s, effects: [] as Effect[] });
const start = (status: Extract<Event, { type: 'status' }>['status']) => run(initialState('hi', 'apt-sunita'), { type: 'tap' }, { type: 'status', status });

function atReadback(status: Extract<Event, { type: 'status' }>['status'] = { status: 'none' }, problem = 'teen hafte se neeche safed paani aa raha hai') {
  let s = run(start(status).state, heard('haan'), heard(problem), heard('bas'), heard('bas')).state;
  if (s.phase === 'regather') s = step(s, heard('bas')).state;
  expect(s.phase).toBe('readback');
  return s;
}
const sends = (effects: Effect[]) => effects.some((e) => e.type === 'approve' || e.type === 'add' || e.type === 'book');

describe('consent', () => {
  it('reads a polite no as no', () => {
    for (const t of ['ji nahi', 'जी नहीं', 'ji nahin', 'जी, मत भेजो']) {
      expect(isNo(t), t).toBe(true);
      expect(isYes(t), t).toBe(false);
    }
    expect(isYes('ji haan')).toBe(true);
    expect(step(start({ status: 'none' }).state, heard('ji nahi')).state.phase).toBe('waitAlone');
  });

  it('sends only on a plain yes', () => {
    for (const t of ['haan', 'ji haan', 'haan bhej do', 'हाँ, भेज दीजिए', 'theek hai bhej dijiye', 'yes send it']) expect(sends(step(atReadback(), heard(t)).effects), t).toBe(true);
    for (const t of ['ji nahi', 'जी नहीं', 'haan, lekin do mahine se hai', 'haan par bukhar bhi hai', 'haan mat bhejo', 'theek hai nahi']) {
      expect(sends(step(atReadback(), heard(t)).effects), t).toBe(false);
    }
  });
});

describe('booking safety', () => {
  const offer = (problem?: string) => step(atReadback({ status: 'none', unbooked: true }, problem), heard('haan')).state;

  it('does not book a time she said no to, and keeps her summary', () => {
    const again = step(offer(), heard('subah nahi'));
    expect(says(again.effects)).toEqual(['slot_again']);
    const back = step(again.state, heard('subah ya shaam'));
    expect(back.state.phase).toBe('readback');
    expect(says(back.effects)[0]).toBe('no_slot');
    expect(sends(back.effects)).toBe(false);
    expect(says(step(back.state, heard('haan')).effects)).toEqual(['offer_slots']);
  });

  it('repeats the same-day line after booking an urgent patient', () => {
    const s = offer('bahut zyada khoon aa raha hai aur chakkar aate hain');
    const booked = run(s, heard('pehla'), { type: 'booked', ok: true });
    expect(says(booked.effects)).toEqual(['booked_0', 'urgent']);
  });
});

describe('true closing lines', () => {
  it('does not claim the doctor can see what was not sent', () => {
    const sending = step(atReadback(), heard('haan')).state;
    expect(says(step(sending, { type: 'approved', ok: false, conflict: true }).effects)).toEqual(['locked_out']);
    expect(says(step(sending, { type: 'approved', ok: false, conflict: true, reason: 'closed' }).effects)).toEqual(['appointment_closed']);
  });

  it('does not start an intake for a closed appointment', () => {
    const r = start({ status: 'none', closed: true });
    expect(says(r.effects)).toEqual(['closed']);
    expect(r.state.phase).toBe('idle');
  });
});

describe('adding to a sent brief', () => {
  it('sends only the new part', () => {
    const post = start({ status: 'locked' });
    expect(says(post.effects)).toEqual(['post_menu']);
    const adding = step(post.state, heard('kuch aur batana hai'));
    expect(says(adding.effects)).toEqual(['regather']);
    const read = run(adding.state, heard('peshab mein jalan bhi hai'), heard('bas'));
    const sent = step(read.state, heard('haan'));
    const add = sent.effects.find((e) => e.type === 'add')!;
    expect(add.type === 'add' && add.brief.terms.map((t) => t.clinical_term)).toEqual(['burning while passing urine']);
    expect(says(step(adding.state, heard('bas')).effects)).toEqual(['not_sent']);
  });

  it('merges as before: earlier answers stand and the addition is marked', () => {
    const intake = (text: string) => buildBrief({ ...emptyIntake('hi'), utterances: [text] }, 'a');
    const prior = intake('teen hafte se neeche safed paani aa raha hai');
    const merged = mergeAddition(prior, intake('do din se peshab mein jalan bhi hai'));
    expect(merged.summary_en).toBe(`${prior.summary_en} Added later: ${intake('do din se peshab mein jalan bhi hai').summary_en}`);
    expect(merged.coverage.find((c) => c.item_id === 'C2')?.answer).toBe('3 weeks');
    expect(merged.terms.map((t) => t.clinical_term)).toEqual(['vaginal discharge', 'burning while passing urine']);
  });

  it('keeps both times offered in order', () => {
    expect(BOOKING_SLOTS[0] < BOOKING_SLOTS[1]).toBe(true);
  });
});

describe('natural consent', () => {
  it('accepts the ways people say yes', () => {
    for (const t of ['haan ji bhej dijiye aap', 'haan bhej dijiye na', 'haan yahi bhej do', 'haan send kar do', 'yes send it to the doctor', 'yes that is correct', 'ஆமாம்', 'होय बरोबर आहे', 'হ্যাঁ পাঠিয়ে দিন']) {
      expect(isConsent(t), t).toBe(true);
    }
    for (const t of ['haan na', 'na', 'haan bhej do nahi', 'yes but it is two months', 'haan aur bukhar hai']) expect(isConsent(t), t).toBe(false);
  });
});

describe('an addition the rules cannot read', () => {
  it('reaches the doctor in her words', () => {
    const intake = (text: string) => buildBrief({ ...emptyIntake('hi'), utterances: [text] }, 'a');
    const merged = mergeAddition(intake('bukhar hai'), intake('mera ghar door hai'));
    expect(merged.summary_en).toContain('Added later: In her words:');
    expect(merged.summary_en).toContain('mera ghar door hai');
    expect(merged.summary_en).not.toContain('not understood');
  });
});
