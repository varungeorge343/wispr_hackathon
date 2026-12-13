import { describe, expect, it } from 'vitest';
import mockBrief from '../shared/mockBrief.json';
import type { BriefInput, DoctorBrief, IntakeStatus } from '../shared/types';
import { createStore } from './store';

const brief = mockBrief as BriefInput;
const at = (hhmm: string) => `2026-11-30T${hhmm}:00+05:30`;
const SUNITA = { appointment_id: 'apt-sunita' };

function setup() {
  const s = createStore();
  return { s, clock: (hhmm: string) => s.setDemoState({ now: at(hhmm) }) };
}
const row = (s: ReturnType<typeof createStore>) => s.schedule().find((r) => r.appointment_id === 'apt-sunita')!;

describe('store rules', () => {
  it('locks until slot − 10 min, showing nothing about the content', () => {
    const { s, clock } = setup();
    expect(s.approve(brief).code).toBe(200);
    expect(row(s)).toMatchObject({ intake: 'locked', unlock_at: at('16:20') });
    expect(s.doctorBrief('apt-sunita')).toEqual({ code: 423, body: { unlock_at: at('16:20') } });
    clock('16:19');
    expect(s.doctorBrief('apt-sunita').code).toBe(423);
    clock('16:20');
    expect(row(s).intake).toBe('unlocked');
    expect(s.doctorBrief('apt-sunita').code).toBe(200);
  });

  it('unlocks when the previous patient finishes, but never before slot − 30', () => {
    const { s, clock } = setup();
    s.approve(brief);
    clock('16:17');
    s.end({ appointment_id: 'apt-farida' });
    expect(row(s)).toMatchObject({ intake: 'unlocked', unlock_at: at('16:17') });

    const t = setup();
    t.s.approve(brief);
    t.clock('15:55');
    t.s.end({ appointment_id: 'apt-farida' });
    expect(row(t.s)).toMatchObject({ intake: 'locked', unlock_at: at('16:00') });
  });

  it('shows removed items as not asked and hides the patient-language summary', () => {
    const { s, clock } = setup();
    s.approve(brief);
    clock('16:21');
    const b = s.doctorBrief('apt-sunita').body as DoctorBrief;
    expect(b.coverage.find((c) => c.item_id === 'B6')?.status).toBe('not_asked');
    expect(b.coverage.some((c) => (c.status as string) === 'removed')).toBe(false);
    expect('summary_patient' in b).toBe(false);
    expect(b.delete_by).toBe(at('18:45'));
  });

  it('deletes on end consultation', () => {
    const { s, clock } = setup();
    s.approve(brief);
    clock('16:31');
    s.end(SUNITA);
    expect(s.doctorBrief('apt-sunita').code).toBe(404);
    expect(s.audit().map((e) => e.event)).toContain('deleted');
    expect(JSON.stringify(s.audit())).not.toContain('safed');
  });

  it('deletes when the next consultation starts', () => {
    const { s } = setup();
    s.approve({ ...brief, appointment_id: 'apt-farida' });
    s.setDemoState({ now: '2026-11-30T16:15:00+05:30' });
    s.start({ appointment_id: 'apt-farida' });
    s.start(SUNITA);
    expect(s.doctorBrief('apt-farida').code).toBe(404);
  });

  it('deletes at the 2-hour deadline, on cancel and on no-show', () => {
    const a = setup();
    a.s.approve(brief);
    a.clock('18:44');
    expect(a.s.doctorBrief('apt-sunita').code).toBe(200);
    a.clock('18:46');
    expect(a.s.doctorBrief('apt-sunita').code).toBe(404);

    for (const status of ['cancelled', 'no_show']) {
      const b = setup();
      b.s.approve(brief);
      b.s.setAppointmentStatus({ appointment_id: 'apt-sunita', status });
      expect(b.s.status('apt-sunita').body).toEqual({ status: 'none', closed: true });
    }
  });

  it('lets her replace or withdraw only before unlock, and send only before slot start', () => {
    const { s, clock } = setup();
    expect(s.approve(brief).body).toEqual({ status: 'locked' }); // the brief is not sent back
    expect(s.status('apt-sunita').body).toEqual({ status: 'locked' }); // nor readable back
    expect(s.withdraw(SUNITA).code).toBe(200);
    expect(s.status('apt-sunita').body).toEqual({ status: 'none' });
    s.approve(brief);
    clock('16:25');
    expect(s.status('apt-sunita').body).toEqual({ status: 'unlocked' }); // no brief once unlocked
    expect(s.withdraw(SUNITA).code).toBe(409);
    expect(s.approve(brief).code).toBe(409);
    s.withdraw(SUNITA);
    clock('16:31');
    expect(s.approve({ ...brief, appointment_id: 'apt-sunita' }).code).toBe(409);
  });

  it('unlocks a brief sent from the waiting room on arrival', () => {
    const { s, clock } = setup();
    clock('16:25');
    expect(s.approve(brief).body).toEqual({ status: 'unlocked' });
  });

  it('rejects malformed briefs and bad demo input', () => {
    const { s } = setup();
    expect(s.approve({ appointment_id: 'apt-sunita' }).code).toBe(400);
    expect(s.approve({ ...brief, appointment_id: 'nobody' }).code).toBe(404);
    expect(s.setDemoState({ now: 'soon' }).code).toBe(400);
    expect(s.setDemoState({ location_state: 'XX' }).code).toBe(400);
    expect(s.setDemoState({ location_state: 'TN' }).body).toMatchObject({ location_state: 'TN' });
  });
});

describe('a repeated addition', () => {
  it('is merged once when the reply was lost and it is sent again', () => {
    const { s, clock } = setup();
    s.approve(brief);
    const addition: BriefInput = { ...brief, summary_patient: 'पेशाब में जलन भी है', summary_en: 'Burning on passing urine.', terms: [], coverage: [] };
    expect(s.add(addition).code).toBe(200);
    expect(s.add(addition).code).toBe(200);
    clock('16:25');
    const sent = s.doctorBrief('apt-sunita').body as DoctorBrief;
    expect(sent.summary_en.match(/Burning on passing urine/g)).toHaveLength(1);
  });

  it('still answers "received" if the brief unlocked before the retry', () => {
    const { s, clock } = setup();
    s.approve(brief);
    const addition: BriefInput = { ...brief, summary_en: 'Burning on passing urine.', terms: [], coverage: [] };
    s.add(addition);
    clock('16:25');
    expect(s.add(addition).code).toBe(200);
  });
});
