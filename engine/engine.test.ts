import { describe, expect, it } from 'vitest';
import type { BriefInput } from '../shared/types';
import { extract, isNo, isYes, normalise } from './extract';
import { buildInvitation } from './invitation';
import { type Effect, type MachineState, type Event, initialState, step } from './machine';
import { applyEdit, buildBrief, coverageOf, emptyIntake } from './summary';

const SUNITA = 'teen hafte se neeche safed paani aa raha hai, bahut khujli bhi hai';
const SUNITA_DEVANAGARI = 'तीन हफ़्ते से नीचे सफ़ेद पानी आ रहा है बहुत खुजली भी है';

function intakeOf(...utterances: string[]) {
  const d = emptyIntake('hi');
  d.utterances.push(...utterances);
  return d;
}
const status = (brief: BriefInput, id: string) => brief.coverage.find((c) => c.item_id === id)?.status;

describe('extract', () => {
  for (const [name, text] of [['romanised', SUNITA], ['Devanagari', SUNITA_DEVANAGARI]]) {
    it(`covers problem, duration and severity and picks discharge (${name})`, () => {
      const ex = extract(text);
      expect(ex.duration).toEqual({ n: '3', unit: 'week' });
      expect(ex.severity).toBe('Severe');
      expect(ex.modules).toContain('discharge');
      expect(ex.terms.map((t) => t.id)).toEqual(['discharge', 'itch']);
      const brief = buildBrief(intakeOf(text), 'apt-sunita');
      expect(status(brief, 'C1')).toBe('covered');
      expect(status(brief, 'C2')).toBe('covered');
      expect(status(brief, 'C3')).toBe('covered');
      expect(status(brief, 'D1')).toBe('not_asked'); // "safed paani" is the complaint, not an answer about colour
    });
  }

  it('folds spelling variants', () => {
    expect(normalise('Paani')).toBe(normalise('pani'));
    expect(normalise('chakkar')).toBe(normalise('chakar'));
    expect(normalise('सफ़ेद')).toBe(normalise('सफेद'));
  });

  it('marks a declined topic as did not share', () => {
    const brief = buildBrief(intakeOf(SUNITA, 'badboo ka pata nahi'), 'a');
    expect(status(brief, 'D2')).toBe('did_not_share');
  });

  it('reads yes and no in both scripts', () => {
    expect(isYes('haan')).toBe(true);
    expect(isYes('हाँ, भेज दो')).toBe(true);
    expect(isNo('nahi')).toBe(true);
    expect(isNo('नहीं')).toBe(true);
    expect(isYes('nahi')).toBe(false);
  });

  it('finds red flags', () => {
    const brief = buildBrief(intakeOf('bahut zyada khoon aa raha hai aur chakkar bhi aate hain'), 'a');
    expect(brief.urgent_flag).toBe(true);
    expect(brief.urgent_reason).toBe('heavy bleeding with dizziness');
    expect(buildBrief(intakeOf(SUNITA), 'a').urgent_flag).toBe(false);
  });
});

describe('invitation', () => {
  it('never mentions duration or severity after the Sunita sentence', () => {
    const inv = buildInvitation(coverageOf(intakeOf(SUNITA)), 'hi');
    expect(inv).not.toBeNull();
    expect(inv!.itemIds).not.toContain('C2');
    expect(inv!.itemIds).not.toContain('C3');
    expect(inv!.text).not.toContain('कब से');
    expect(inv!.text).not.toContain('कितनी तकलीफ़');
    expect(inv!.groups).toEqual(['problem', 'associated', 'health']);
    expect(inv!.text).toContain('रंग');
  });

  it('never names intimate topics', () => {
    const inv = buildInvitation(coverageOf(intakeOf(SUNITA)), 'hi');
    expect(inv!.itemIds).not.toContain('S1');
    expect(inv!.itemIds).not.toContain('B6');
  });

  it('drops groups she has already covered', () => {
    const d = intakeOf(SUNITA, 'badh raha hai, ghar ka nuskha kiya, doctor ko nahi dikhaya, kisi cheez se aaram nahi milta');
    const inv = buildInvitation(coverageOf(d), 'hi');
    expect(inv!.groups).not.toContain('problem');
  });
});

describe('summary and edits', () => {
  const scenarioA = () => intakeOf(SUNITA, 'badh raha hai, ghar ka nuskha kiya tha, aur paani peela sa hai', 'peshab mein jalan bhi hoti hai aur pati ko bhi khujli hai');

  it('builds both summaries from templates and glossary terms', () => {
    const brief = buildBrief(scenarioA(), 'apt-sunita');
    expect(brief.summary_en).toContain('For 3 weeks: neeche safed paani (vaginal discharge) and khujli (itching), severe.');
    expect(brief.summary_en).toContain('Getting worse.');
    expect(brief.summary_en).toContain('Discharge is yellowish.');
    expect(brief.summary_patient).toContain('तीन हफ़्ते से');
    expect(status(brief, 'U1')).toBe('covered');
    expect(status(brief, 'B9')).toBe('not_asked');
  });

  it('"pati wali baat mat bhejo" removes it everywhere', () => {
    const { data, changed } = applyEdit(scenarioA(), 'pati wali baat mat bhejo');
    expect(changed).toBe(true);
    const brief = buildBrief(data, 'a');
    expect(status(brief, 'S1')).toBe('removed');
    expect(brief.summary_patient).not.toContain('pati');
    expect(brief.summary_en).not.toContain('pati');
  });

  it('"do mahine, teen hafte nahi" corrects the duration', () => {
    const { data, changed } = applyEdit(intakeOf(SUNITA), 'do mahine, teen hafte nahi');
    expect(changed).toBe(true);
    const brief = buildBrief(data, 'a');
    expect(brief.summary_en).toContain('For 2 months');
    expect(brief.summary_patient).toContain('दो महीने से');
    expect(brief.coverage.find((c) => c.item_id === 'C2')?.answer).toBe('2 months');
  });

  it('removing a term drops it from both summaries and the term list', () => {
    const { data } = applyEdit(intakeOf(SUNITA, 'body mein garmi bhi lagti hai'), 'garmi wali baat hata do');
    const brief = buildBrief(data, 'a');
    expect(brief.terms.map((t) => t.her_phrase)).not.toContain('garmi');
    expect(brief.summary_en).not.toContain('garmi');
  });

  it('keeps an earlier brief when she adds later', () => {
    const first = buildBrief(intakeOf(SUNITA), 'apt-sunita');
    const later = emptyIntake('hi', first);
    later.utterances.push('koi allergy nahi hai');
    const brief = buildBrief(later, 'apt-sunita');
    expect(brief.summary_patient.startsWith(first.summary_patient)).toBe(true);
    expect(status(brief, 'C2')).toBe('covered');
    expect(status(brief, 'B9')).toBe('covered');
  });
});

describe('machine', () => {
  function run(state: MachineState, events: Event[]) {
    let s = state;
    const effects: Effect[] = [];
    for (const ev of events) {
      const r = step(s, ev);
      s = r.state;
      effects.push(...r.effects);
    }
    return { state: s, effects };
  }
  const says = (effects: Effect[]) => effects.filter((e) => e.type === 'say').map((e) => (e as { key: string }).key);

  it('runs scenario A by typing, ending in one approve call', () => {
    const { state, effects } = run(initialState('hi', 'apt-sunita'), [
      { type: 'tap' },
      { type: 'status', status: { status: 'none' } },
      { type: 'utterance', text: 'haan' },
      { type: 'utterance', text: SUNITA },
      { type: 'utterance', text: 'badh raha hai, ghar ka nuskha kiya tha, aur paani peela sa hai' },
      { type: 'utterance', text: 'soch leti hoon' },
      { type: 'silence', seconds: 120 },
      { type: 'utterance', text: 'peshab mein jalan bhi hoti hai aur pati ko bhi khujli hai' },
      { type: 'utterance', text: 'bas' },
      { type: 'utterance', text: 'nahi' },
      { type: 'utterance', text: 'pati wali baat mat bhejo' },
      { type: 'utterance', text: 'haan' },
    ]);
    expect(says(effects)).toEqual([
      'greeting', 'open_question', 'invitation', 'regather', 'think_check', 'regather_again',
      'summary_intro', 'summary', 'summary_outro', 'what_change', 'summary_intro', 'summary', 'summary_outro',
    ]);
    const approve = effects.find((e) => e.type === 'approve');
    expect(approve && approve.type === 'approve' && status(approve.brief, 'S1')).toBe('removed');
    expect(state.phase).toBe('sending');
    const done = step(state, { type: 'approved', ok: true });
    expect(says(done.effects)).toEqual(['sent']);
    expect(done.state.data.utterances).toEqual([]); // transcript cleared
  });

  it('speaks the urgent line before the summary (scenario F)', () => {
    const { effects } = run(initialState('hi', 'a'), [
      { type: 'tap' }, { type: 'status', status: { status: 'none' } }, { type: 'utterance', text: 'haan' },
      { type: 'utterance', text: 'bahut zyada khoon aa raha hai aur chakkar aate hain' },
      { type: 'utterance', text: 'bas' }, { type: 'utterance', text: 'bas' },
    ]);
    const keys = says(effects);
    expect(keys.indexOf('urgent')).toBeGreaterThan(-1);
    expect(keys.indexOf('urgent')).toBeLessThan(keys.indexOf('summary'));
  });

  it('pauses on a second voice and resumes with the last question (scenario D)', () => {
    let r = run(initialState('hi', 'a'), [{ type: 'tap' }, { type: 'status', status: { status: 'none' } }, { type: 'utterance', text: 'haan' }]);
    r = run(r.state, [{ type: 'secondVoice' }]);
    expect(r.state.paused).toBe(true);
    expect(r.effects).toEqual([{ type: 'stop' }]);
    expect(step(r.state, { type: 'utterance', text: 'husband talking' }).effects).toEqual([]);
    const resumed = step(r.state, { type: 'tap' });
    expect(says(resumed.effects)).toEqual(['resume', 'open_question']);
  });

  it('handles voice commands and silence timers', () => {
    const r = run(initialState('hi', 'a'), [{ type: 'tap' }, { type: 'status', status: { status: 'none' } }, { type: 'utterance', text: 'haan' }]);
    expect(says(step(r.state, { type: 'utterance', text: 'dobara' }).effects)).toEqual(['open_question']);
    expect(step(r.state, { type: 'utterance', text: 'ruko' }).state.paused).toBe(true);
    expect(says(step(r.state, { type: 'utterance', text: 'band karo' }).effects)).toEqual(['discarded']);
    expect(says(step(r.state, { type: 'silence', seconds: 8 }).effects)).toEqual(['silence_8']);
    expect(says(step(r.state, { type: 'silence', seconds: 20 }).effects)).toEqual(['silence_20']);
    expect(step(r.state, { type: 'silence', seconds: 45 }).state.paused).toBe(true);
  });

  it('sends nothing after three unchanged "nahi" rounds', () => {
    const { effects } = run(initialState('hi', 'a'), [
      { type: 'tap' }, { type: 'status', status: { status: 'none' } }, { type: 'utterance', text: 'haan' },
      { type: 'utterance', text: SUNITA }, { type: 'utterance', text: 'bas' }, { type: 'utterance', text: 'bas' },
      // Each round: "nahi" at read-back, then an edit that changes nothing.
      ...Array.from({ length: 3 }, () => [{ type: 'utterance', text: 'nahi' }, { type: 'utterance', text: 'kuch nahi' }] as Event[]).flat(),
    ]);
    expect(says(effects)).toContain('not_sent');
    expect(effects.some((e) => e.type === 'approve')).toBe(false);
  });

  it('withdraws or adds later before unlock (scenario H)', () => {
    const prior = buildBrief(intakeOf(SUNITA), 'a');
    const base = run(initialState('hi', 'a'), [{ type: 'tap' }, { type: 'status', status: { status: 'locked', brief: prior } }]);
    expect(says(base.effects)).toEqual(['post_menu']);
    const w = run(base.state, [{ type: 'utterance', text: 'wapas lo' }, { type: 'withdrawn', ok: true }]);
    expect(w.effects.some((e) => e.type === 'withdraw')).toBe(true);
    expect(says(w.effects)).toEqual(['withdrawn']);
    const add = step(base.state, { type: 'utterance', text: 'kuch aur batana hai' });
    expect(says(add.effects)).toEqual(['invitation']);
    const locked = run(initialState('hi', 'a'), [{ type: 'tap' }, { type: 'status', status: { status: 'unlocked' } }]);
    expect(says(locked.effects)).toEqual(['locked_out']);
  });
});

describe('second languages', () => {
  it('builds a Tamil summary and a Tamil invitation from Tamil words', () => {
    const d = emptyIntake('ta');
    d.utterances.push('மூன்று வாரம் வெள்ளைப்படுதல் அரிப்பு இருக்கு');
    const brief = buildBrief(d, 'a');
    expect(brief.terms.map((t) => t.clinical_term)).toEqual(['vaginal discharge', 'itching']);
    expect(brief.summary_patient).toContain('வெள்ளைப்படுதல்');
    expect(brief.summary_patient).toContain('3 வாரம்');
    expect(brief.language_spoken).toBe('Tamil');
    const inv = buildInvitation(brief.coverage, 'ta');
    expect(inv!.text).toContain('நீங்கள் விரும்பினால்');
  });

  it('builds Bengali and Marathi summaries', () => {
    const bn = emptyIntake('bn');
    bn.utterances.push('তিন সপ্তাহ ধরে সাদা স্রাব আর চুলকানি');
    expect(buildBrief(bn, 'a').summary_patient).toContain('সাদা স্রাব');
    const mr = emptyIntake('mr');
    mr.utterances.push('दोन आठवडे पांढरे पाणी आणि खाज');
    expect(buildBrief(mr, 'a').summary_patient).toContain('पांढरे पाणी');
  });
});
