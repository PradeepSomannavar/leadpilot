import { describe, expect, it } from 'vitest';
import { decidePacing } from '@/lib/agent-engine/pacing/engine';
import { PACING_DEFAULTS } from '@/lib/agent-engine/pacing/defaults';

const MADRUGADA = new Date('2026-07-28T06:00:00Z'); // 03h BRT — outside the 7h-22h window
const SALES = new Date('2026-07-28T13:00:00Z');

function input(over: { now: Date; banRisk?: boolean; sentToday?: number }) {
  return {
    now: over.now,
    knobs: PACING_DEFAULTS,
    banRisk: over.banRisk,
    state: {
      lastSentAt: null,
      sentToday: over.sentToday ?? 0,
      numberActivatedAt: null,
    },
    crmDailyLimit: null,
    rng: () => 0,
  };
}

describe('courtesy is not anti-ban', () => {
  it('without risk of ban, business hours REMAIN armed', () => {
    const d = decidePacing(input({ now: MADRUGADA, banRisk: false }));
    expect(d.allow).toBe(false);
    if (d.allow) throw new Error('inalcançável');
    expect(d.code).toBe('outside_window');
  });

  it('without risk of ban, the warm-up cap DISARMA', () => {
    const d = decidePacing(input({ now: SALES, banRisk: false, sentToday: 999 }));
    expect(d.allow).toBe(true);
  });

  it('WITH ban risk, the warm-up cap continues to veto (current behavior)', () => {
    const d = decidePacing(input({ now: SALES, banRisk: true, sentToday: 999 }));
    expect(d.allow).toBe(false);
    if (d.allow) throw new Error('inalcançável');
    expect(d.code).toBe('warmup_cap');
  });

  it('omitting banRisk preserves the current behavior (default = true)', () => {
    const d = decidePacing(input({ now: SALES, sentToday: 999 }));
    expect(d.allow).toBe(false);
  });
});
