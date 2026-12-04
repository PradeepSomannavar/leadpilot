import { describe, expect, it } from 'vitest';

import { effectiveKnobs, type ChannelKnobsRow } from '@/lib/ai/pacing-knobs';

import { PACING_DEFAULTS, type PacingKnobs } from './defaults';
import {
  decidePacing,
  janelaDeEnvioAberta,
  proximaAberturaDaJanela,
} from './engine';


const AT_3H = new Date('2026-09-30T03:00:00-03:00');
const AT_21H = new Date('2026-09-30T21:00:00-03:00');
const AT_10H = new Date('2026-09-30T10:00:00-03:00');

const TZ = PACING_DEFAULTS.timezone;
const hourInTimezone = (d: Date): number =>
  Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hour12: false }).format(d));

const knobs = (over: Partial<PacingKnobs> = {}): PacingKnobs => ({
  ...PACING_DEFAULTS,
  ...over,
});

const state = { lastSentAt: null, sentToday: 0, numberActivatedAt: null };

const EMPTY_ROW: ChannelKnobsRow = {
  throttle_ms: null, jitter_max_ms: null, window_start_hour: null, window_end_hour: null,
  allow_sunday: null, timezone: null, warmup_daily_caps: null,
};

describe("reply window separate from send window (0495)", () => {
  it("at 3h replies are allowed and proactive sends blocked", () => {
    const k = knobs({ respostaStartHour: 0, respostaEndHour: 24 });

    expect(janelaDeEnvioAberta(AT_3H, k, true)).toBe(true);
    expect(janelaDeEnvioAberta(AT_3H, k, false)).toBe(false);
  });

  it("the same knob values decide differently by send type", () => {
    const k = knobs({ respostaStartHour: 0, respostaEndHour: 24 });

    const response = decidePacing({
      now: AT_3H, knobs: k, state: state, crmDailyLimit: null, resposta: true,
    });
    const proactiveSend = decidePacing({
      now: AT_3H, knobs: k, state: state, crmDailyLimit: null, resposta: false,
    });

    expect(response.allow).toBe(true);
    expect(proactiveSend.allow).toBe(false);
    if (!proactiveSend.allow) expect(proactiveSend.code).toBe('outside_window');
  });

  it("omitting `resposta` means PROACTIVE SEND: the direction that closes the number", () => {
    const k = knobs({ respostaStartHour: 0, respostaEndHour: 24 });

    expect(janelaDeEnvioAberta(AT_3H, k)).toBe(false);
    expect(decidePacing({ now: AT_3H, knobs: k, state: state, crmDailyLimit: null }).allow).toBe(false);
  });

  it("during business hours both are allowed", () => {
    const k = knobs({ respostaStartHour: 0, respostaEndHour: 24 });
    expect(janelaDeEnvioAberta(AT_10H, k, true)).toBe(true);
    expect(janelaDeEnvioAberta(AT_10H, k, false)).toBe(true);
  });

  it("empty database column: reply inherits the send window", () => {


    const k = effectiveKnobs({
      ...EMPTY_ROW, window_start_hour: 9, window_end_hour: 18,
      resposta_start_hour: null, resposta_end_hour: null,
    });
    expect([k.respostaStartHour, k.respostaEndHour]).toEqual([9, 18]);
    expect(janelaDeEnvioAberta(AT_3H, k, true)).toBe(false);
    expect(janelaDeEnvioAberta(AT_10H, k, true)).toBe(true);
  });

  it("fallback is column by column, matching the screen placeholder", () => {


    const k = effectiveKnobs({
      ...EMPTY_ROW, window_start_hour: 7, window_end_hour: 22,
      resposta_start_hour: 0, resposta_end_hour: null,
    });
    expect([k.respostaStartHour, k.respostaEndHour]).toEqual([0, 22]);
  });

  it("a REPLY veto defers to reply opening, not 7h", () => {


    const k = knobs({ respostaStartHour: 9, respostaEndHour: 21 });
    const d = decidePacing({
      now: AT_3H, knobs: k, state: state, crmDailyLimit: null, resposta: true, rng: () => 0,
    });
    expect(d.allow).toBe(false);
    if (!d.allow) {
      expect(hourInTimezone(d.nextAllowedAt)).toBe(9);
      expect(d.reason).toContain('resposta');
      expect(d.reason).toContain('9h-21h');
    }
  });

  it("a SEND veto still cites the send window", () => {
    const k = knobs({ respostaStartHour: 0, respostaEndHour: 24 });
    const d = decidePacing({
      now: AT_3H, knobs: k, state: state, crmDailyLimit: null, resposta: false, rng: () => 0,
    });
    expect(d.allow).toBe(false);
    if (!d.allow) {
      expect(d.reason).toContain('7h-22h');
      expect(d.reason).not.toContain('0h-24h');
    }
  });

  it("REPLY is not blocked by the daily cap; spacing remains (9061)", () => {
    const k = knobs({ respostaStartHour: 0, respostaEndHour: 24 });
    const d = decidePacing({
      now: AT_3H,
      knobs: k,
      state: { ...state, sentToday: 999, lastSentAt: new Date(AT_3H.getTime() - 100) },
      crmDailyLimit: null,
      resposta: true,
      rng: () => 0,
    });
    expect(d).toEqual({ allow: true, waitMs: k.throttleMs - 100 });
  });

  it("disabling Sunday also silences replies (single knob, no pair)", () => {
    const k = knobs({ respostaStartHour: 0, respostaEndHour: 24, allowSunday: false });
    const sunday = new Date('2026-10-04T12:00:00-03:00');
    expect(janelaDeEnvioAberta(sunday, k, true)).toBe(false);
  });

  it("the repository default still mirrors the send window", () => {


    expect(PACING_DEFAULTS.respostaStartHour).toBe(PACING_DEFAULTS.windowStartHour);
    expect(PACING_DEFAULTS.respostaEndHour).toBe(PACING_DEFAULTS.windowEndHour);
  });

  it("proximaAberturaDaJanela follows the send-type window", () => {
    const k = knobs({ respostaStartHour: 0, respostaEndHour: 24 });

    const forSend = proximaAberturaDaJanela(AT_21H, k, false, () => 0);
    const forReply = proximaAberturaDaJanela(AT_21H, k, true, () => 0);
    expect(hourInTimezone(forSend)).toBe(7);
    expect(hourInTimezone(forReply)).toBe(0);
  });
});
describe("reply-window readers (0495)", () => {
  it("only a turn reacting to someone who wrote is a reply", async () => {
    const { eTurnoDeResposta: isReplyTurn } = await import('@/lib/agent-engine/agent/inbound-turn');
    expect(isReplyTurn({ kind: 'inbound_turn' })).toBe(true);
    expect(isReplyTurn({ kind: 'case_reply_turn' })).toBe(true);

    expect(isReplyTurn({ kind: 'followup_turn' })).toBe(false);
  });
});
