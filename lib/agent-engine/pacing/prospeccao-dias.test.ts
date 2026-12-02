import { describe, expect, it } from 'vitest';

import { PACING_DEFAULTS, type PacingKnobs } from './defaults';
import {
  decidePacing,
  janelaDeEnvioAberta,
  janelaDeProspeccaoAberta,
  proximaAberturaDaProspeccao,
} from './engine';
import { parseDiasDaProspeccao } from './store';


const SAT_10H = new Date('2026-10-10T10:00:00-03:00');
const SUN_10H = new Date('2026-10-11T10:00:00-03:00');
const MON_10H = new Date('2026-10-12T10:00:00-03:00');
const MON_23H = new Date('2026-10-12T23:00:00-03:00');

const TZ = PACING_DEFAULTS.timezone;
const hourInTimezone = (d: Date): number =>
  Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hour12: false }).format(d));
const dayInTimezone = (d: Date): string =>
  new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short' }).format(d);

const knobs = (over: Partial<PacingKnobs> = {}): PacingKnobs => ({
  ...PACING_DEFAULTS,
  ...over,
});

const state = { lastSentAt: null, sentToday: 0, numberActivatedAt: null };

const MON_TO_FRI = [1, 2, 3, 4, 5];
const ALL_WEEK = [0, 1, 2, 3, 4, 5, 6];

describe("prospecting days per connection (0642)", () => {
  it("parseDiasDaProspeccao filters, deduplicates and sorts; empty or strange means null", () => {
    expect(parseDiasDaProspeccao([5, 1, 1, 0])).toEqual([0, 1, 5]);
    expect(parseDiasDaProspeccao([])).toBeNull();
    expect(parseDiasDaProspeccao(null)).toBeNull();
    expect(parseDiasDaProspeccao(undefined)).toBeNull();
    expect(parseDiasDaProspeccao('seg-sex')).toBeNull();
    expect(parseDiasDaProspeccao([1, 7, -1, 2.5, '3'])).toEqual([1]);
    expect(parseDiasDaProspeccao([9, 'x'])).toBeNull();
  });

  it("independent Sunday: replies without prospecting", () => {
    const k = knobs({ allowSunday: true, prospeccaoDias: MON_TO_FRI });
    expect(janelaDeEnvioAberta(SUN_10H, k)).toBe(true);
    expect(janelaDeProspeccaoAberta(SUN_10H, k)).toBe(false);
  });

  it("independent Sunday in reverse: prospects without replying", () => {
    const k = knobs({ allowSunday: false, prospeccaoDias: ALL_WEEK });
    expect(janelaDeEnvioAberta(SUN_10H, k)).toBe(false);
    expect(janelaDeProspeccaoAberta(SUN_10H, k)).toBe(true);
  });

  it("Saturday excluded, Monday included", () => {
    const k = knobs({ prospeccaoDias: MON_TO_FRI });
    expect(janelaDeProspeccaoAberta(SAT_10H, k)).toBe(false);
    expect(janelaDeProspeccaoAberta(MON_10H, k)).toBe(true);
  });

  it("time still applies on an allowed day", () => {
    const k = knobs({ prospeccaoDias: MON_TO_FRI });
    expect(janelaDeProspeccaoAberta(MON_23H, k)).toBe(false);
  });

  it("deferral reaches the next ALLOWED DAY opening", () => {
    const k = knobs({ prospeccaoDias: MON_TO_FRI });
    const nextValue = proximaAberturaDaProspeccao(SAT_10H, k, () => 0);
    expect(dayInTimezone(nextValue)).toBe('Mon');
    expect(hourInTimezone(nextValue)).toBe(7);
  });

  it("decidePacing with prospeccao:true vetoes excluded days; without the flag passes", () => {
    const k = knobs({ allowSunday: true, prospeccaoDias: MON_TO_FRI });
    const withFlag = decidePacing({
      now: SAT_10H,
      knobs: k,
      state: state,
      crmDailyLimit: null,
      prospeccao: true,
    });
    expect(withFlag.allow).toBe(false);
    if (!withFlag.allow) {
      expect(withFlag.code).toBe('outside_window');
      expect(withFlag.reason).toContain('prospecção');
      expect(dayInTimezone(withFlag.nextAllowedAt)).toBe('Mon');
    }
    expect(
      decidePacing({ now: SAT_10H, knobs: k, state: state, crmDailyLimit: null }).allow,
    ).toBe(true);
  });

  it("exceeded cap with prospeccao:true reopens on an allowed day", () => {
    const k = knobs({ prospeccaoDias: [1] });
    const veto = decidePacing({
      now: MON_10H,
      knobs: k,
      state: { ...state, sentToday: 10_000 },
      crmDailyLimit: 1,
      prospeccao: true,
    });
    expect(veto.allow).toBe(false);
    if (!veto.allow) {

      expect(dayInTimezone(veto.nextAllowedAt)).toBe('Mon');
      expect(hourInTimezone(veto.nextAllowedAt)).toBe(7);
      expect(veto.nextAllowedAt.getTime()).toBeGreaterThan(MON_10H.getTime() + 6 * 86_400_000);
    }
  });

  it("an empty array falls back to the old rule instead of blocking the loop", () => {
    const k = knobs({ allowSunday: false, prospeccaoDias: [] });

    expect(janelaDeProspeccaoAberta(SUN_10H, k)).toBe(false);
    const veto = decidePacing({
      now: SUN_10H,
      knobs: k,
      state: state,
      crmDailyLimit: null,
      prospeccao: true,
    });
    expect(veto.allow).toBe(false);
    if (!veto.allow) expect(Number.isFinite(veto.nextAllowedAt.getTime())).toBe(true);
  });
});
