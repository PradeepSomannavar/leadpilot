import { describe, expect, it } from 'vitest';

import { buildTemporalBlock, followupTurnPayloadSchema } from './followup-turn';

describe('followupTurnPayloadSchema: only well-formed payloads enter the runner', () => {
  it('TOLERATES the minimal variant without a promise (reentry acc3)', () => {
    expect(followupTurnPayloadSchema.safeParse({}).success).toBe(true);
  });

  it('accepts legitimate reentry modes (agent/template)', () => {
    expect(followupTurnPayloadSchema.safeParse({ mode: 'agent' }).success).toBe(true);
    expect(followupTurnPayloadSchema.safeParse({ mode: 'template' }).success).toBe(true);
  });

  it('rejects FORGED modes outside the enum before the runner', () => {
    expect(followupTurnPayloadSchema.safeParse({ mode: 'sms' }).success).toBe(false);
  });

  it('empty fixed_body cannot be dispatched (min(1)); follow-ups never lack a body', () => {
    expect(followupTurnPayloadSchema.safeParse({ fixed_body: '' }).success).toBe(false);
    expect(followupTurnPayloadSchema.safeParse({ fixed_body: 'Oi, tudo bem?' }).success).toBe(true);
  });

  it('rejects forged non-UUID enrollment at the gate', () => {
    expect(
      followupTurnPayloadSchema.safeParse({ followup_enrollment_id: 'não-é-uuid' }).success,
    ).toBe(false);
    expect(
      followupTurnPayloadSchema.safeParse({
        followup_enrollment_id: '3f1a9b7e-0000-4000-8000-000000000001',
      }).success,
    ).toBe(true);
  });
});

describe('buildTemporalBlock: reentry tracks time without inventing promises', () => {
  const nowLocal = new Date('2026-10-13T12:00:00Z');

  it('with a promise, declares BOTH the promise and its deadline', () => {
    const block = buildTemporalBlock({
      now: nowLocal,
      promise: 'retorno amanhã de manhã com o valor',
      promisedAt: '2026-10-14T09:00:00Z',
      lastInbound: { body: 'obrigada!', sentAt: '2026-10-13T10:00:00Z' },
    });
    expect(block).toContain('You promised: retorno amanhã de manhã com o valor (for 2026-10-14T09:00:00Z).');
  });

  it('WITHOUT a promise, the block never invents one (acc3 contract)', () => {
    const blockLocal = buildTemporalBlock({
      now: nowLocal,
      lastInbound: { body: 'ok', sentAt: '2026-10-13T11:00:00Z' },
    });
    expect(blockLocal).not.toContain('prometeu');
  });

  it('measures time since the last inbound at a human scale', () => {
    const blockLocal2 = buildTemporalBlock({
      now: nowLocal,
      lastInbound: { body: 'ok', sentAt: '2026-10-11T12:00:00Z' },
    });
    expect(blockLocal2).toContain('2 dias have passed since the lead\'s last reply.');
  });

  it('no inbound in context falls back to a resumption opening, not an invented delta', () => {
    const blockLocal3 = buildTemporalBlock({ now: nowLocal, lastInbound: null });
    expect(blockLocal3).toContain('You\'re resuming contact with the lead; there\'s no recent reply recorded in the conversation.');
    expect(blockLocal3).not.toContain('Passaram');
  });

  it('unreadable sentAt never leaks "NaN" into the prompt (parsing guard)', () => {
    const blockLocal4 = buildTemporalBlock({
      now: nowLocal,
      lastInbound: { body: 'ok', sentAt: 'data-invalida' },
    });
    expect(blockLocal4).toContain('You\'re resuming contact with the lead after the agreed interval.');
    expect(blockLocal4).not.toContain('NaN');
  });
});
