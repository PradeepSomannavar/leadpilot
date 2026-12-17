import { describe, expect, it } from 'vitest';
import { decidePacing } from '@/lib/agent-engine/pacing/engine';
import { PACING_DEFAULTS } from '@/lib/agent-engine/pacing/defaults';

const SALES = new Date('2026-07-28T13:00:00Z');
const MADRUGADA = new Date('2026-07-28T06:00:00Z');

function input(over: {
  now?: Date;
  resposta?: boolean;
  sentToday?: number;
  lastSentAt?: Date | null;
  crmDailyLimit?: number | null;
}) {
  return {
    now: over.now ?? SALES,
    knobs: PACING_DEFAULTS,
    resposta: over.resposta,
    state: {
      lastSentAt: over.lastSentAt ?? null,
      sentToday: over.sentToday ?? 0,
      numberActivatedAt: null,
    },
    crmDailyLimit: over.crmDailyLimit ?? null,
    rng: () => 0,
  };
}

describe('response is not barred by the ceiling of the day', () => {
  it('shooting with the beaten warm-up remains vetoed', () => {
    const d = decidePacing(input({ sentToday: 20 }));
    expect(d.allow).toBe(false);
    if (d.allow) throw new Error('inalcançável');
    expect(d.code).toBe('warmup_cap');
  });

  it('response with the shaken warm-up comes out', () => {
    expect(decidePacing(input({ sentToday: 20, resposta: true })).allow).toBe(true);
  });

  it('response with the CRM limit reached comes out', () => {
    const d = decidePacing(input({ sentToday: 999, crmDailyLimit: 10, resposta: true }));
    expect(d.allow).toBe(true);
  });

  it('response continues respecting the spacing between messages', () => {
    const d = decidePacing(
      input({ sentToday: 20, resposta: true, lastSentAt: new Date(SALES.getTime() - 200) }),
    );
    expect(d).toEqual({ allow: true, waitMs: PACING_DEFAULTS.throttleMs - 200 });
  });

  it('prospecting prevails: cold approach never opens the ceiling, even declaring an answer', () => {
    const d = decidePacing({ ...input({ sentToday: 20, resposta: true }), prospeccao: true });
    expect(d.allow).toBe(false);
    if (d.allow) throw new Error('inalcançável');
    expect(d.code).toBe('warmup_cap');
  });

  it('response continues respecting the response window', () => {
    const d = decidePacing(input({ now: MADRUGADA, resposta: true }));
    expect(d.allow).toBe(false);
    if (d.allow) throw new Error('inalcançável');
    expect(d.code).toBe('outside_window');
  });
});
