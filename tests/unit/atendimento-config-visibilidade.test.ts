import { describe, expect, it } from "vitest";

import {
  VISIBILITY_MODES,
  customerServiceConfigPatchSchema,
  mergeCustomerServiceSettings,
  routingConfigSchema,
} from "@/lib/schemas/routing";
import { MAX_RETURN_DEADLINE_MINUTES, MIN_DEADLINE_MINUTES } from "@/lib/escalation/devolucao-automatica";
import { DEFAULT_VISIBILITY_MODE, type VisibilityMode } from "@/lib/auth/types";

function nextSettings(
  current: Record<string, unknown>,
  body: unknown,
): Record<string, unknown> {


  return mergeCustomerServiceSettings(current, customerServiceConfigPatchSchema.parse(body)).settings;
}

describe("service config — routing + visibility on the same port", () => {
  it("the four schema visibility modes are the same as the auth type", () => {
    const ofType: VisibilityMode[] = ["all", "own_and_unassigned", "own", "own_and_sector"];
    expect([...VISIBILITY_MODES]).toEqual(ofType);
    expect(VISIBILITY_MODES).toContain(DEFAULT_VISIBILITY_MODE);
  });

  it("body WITHOUT visibility_mode preserves what was already valid", () => {
    const current = { visibility_mode: "own", routing: { mode: "manual" }, outra_chave: 1 };
    const next = nextSettings(current, { mode: "round_robin", max_retries: 5, backoff_seconds: 60 });

    expect(
      next.visibility_mode,
      "cliente que só conhece roteamento não pode desligar a restrição sem pedir",
    ).toBe("own");
    expect((next.routing as { mode: string }).mode).toBe("round_robin");

    expect(next.outra_chave).toBe(1);
  });

  it("WITH body visibility_mode writes the requested value", () => {
    const next = nextSettings(
      { visibility_mode: "all" },
      { mode: "round_robin", max_retries: 5, backoff_seconds: 60, visibility_mode: "own" },
    );
    expect(next.visibility_mode).toBe("own");
  });

  it("Invalid visibility mode is refused, not normalized", () => {


    expect(() =>
      customerServiceConfigPatchSchema.parse({
        mode: "manual",
        max_retries: 5,
        backoff_seconds: 60,
        visibility_mode: "somente_o_chefe",
      }),
    ).toThrow();
  });

  it("the routing scheme continues to accept the old body (compatibility guard)", () => {


    const old = { mode: "round_robin", max_retries: 3, backoff_seconds: 30 };
    const {
      handoff_return_after_minutes: padrao,
      conversation_stays_with_attendant: stays,
      manual_reply_silence_minutes: silence,
      unanswered_return_minutes: returns_to_rotation,
      ...withoutDeadline
    } = routingConfigSchema.parse(old);
    expect(customerServiceConfigPatchSchema.parse(old)).toEqual(withoutDeadline);
  });

  it("body WITHOUT unanswered_return_minutes preserves the return to the rotation that was already valid", () => {


    const current = { routing: { mode: "manual", unanswered_return_minutes: 45 } };
    const next = nextSettings(current, { mode: "round_robin", max_retries: 5, backoff_seconds: 60 });
    expect(
      (next.routing as { unanswered_return_minutes: number | null }).unanswered_return_minutes,
      "cliente que só conhece roteamento não pode mexer na devolução ao rodízio por omissão",
    ).toBe(45);
    const withoutConfigure = nextSettings(
      { routing: { mode: "manual" } },
      { mode: "round_robin", max_retries: 5, backoff_seconds: 60 },
    );
    expect((withoutConfigure.routing as { unanswered_return_minutes: unknown }).unanswered_return_minutes).toBeNull();
  });

  it("unanswered_return_minutes: writes value, null turns off, out of range is rejected", () => {
    const base = { mode: "manual", max_retries: 5, backoff_seconds: 60 };
    const with60 = nextSettings(
      { routing: { mode: "manual" } },
      { ...base, unanswered_return_minutes: 60 },
    );
    expect((with60.routing as { unanswered_return_minutes: unknown }).unanswered_return_minutes).toBe(60);
    const nulo = nextSettings(with60, { ...base, unanswered_return_minutes: null });
    expect((nulo.routing as { unanswered_return_minutes: unknown }).unanswered_return_minutes).toBeNull();
    for (const out of [4, 1441, 7.5]) {
      expect(() => customerServiceConfigPatchSchema.parse({ ...base, unanswered_return_minutes: out })).toThrow();
    }
  });

  it("body WITHOUT handoff_return_after_minutes preserves the deadline that was already valid", () => {
    const current = { routing: { mode: "manual", handoff_return_after_minutes: 60 } };
    const next = nextSettings(current, { mode: "round_robin", max_retries: 5, backoff_seconds: 60 });
    expect(
      (next.routing as { handoff_return_after_minutes: number | null }).handoff_return_after_minutes,
      "cliente que só conhece roteamento não pode desligar a devolução automática por omissão",
    ).toBe(60);
  });

  it("handoff_return_after_minutes: null hangs up; out of range is refused", () => {
    const current = { routing: { mode: "manual", handoff_return_after_minutes: 60 } };
    const next = nextSettings(current, {
      mode: "manual",
      max_retries: 5,
      backoff_seconds: 60,
      handoff_return_after_minutes: null,
    });
    expect((next.routing as { handoff_return_after_minutes: unknown }).handoff_return_after_minutes).toBeNull();
    for (const out of [4, MIN_DEADLINE_MINUTES - 1, MAX_RETURN_DEADLINE_MINUTES + 1, 7.5]) {
      expect(() =>
        customerServiceConfigPatchSchema.parse({ mode: "manual", max_retries: 5, backoff_seconds: 60, handoff_return_after_minutes: out }),
      ).toThrow();
    }
  });

  it("handoff_return_after_minutes accepts 5,000 minutes (days) — and the 30-day ceiling remains in effect", () => {
    const base = { mode: "manual", max_retries: 5, backoff_seconds: 60 } as const;
    expect(
      customerServiceConfigPatchSchema.parse({ ...base, handoff_return_after_minutes: 5000 }),
      "5.000 minutos são ~3,5 dias: é o caso medido na issue",
    ).toMatchObject({ handoff_return_after_minutes: 5000 });
    expect(MAX_RETURN_DEADLINE_MINUTES).toBe(30 * 24 * 60);
    expect(
      customerServiceConfigPatchSchema.parse({ ...base, handoff_return_after_minutes: MAX_RETURN_DEADLINE_MINUTES }),
    ).toMatchObject({ handoff_return_after_minutes: MAX_RETURN_DEADLINE_MINUTES });


    expect(() =>
      customerServiceConfigPatchSchema.parse({ ...base, manual_reply_silence_minutes: MAX_RETURN_DEADLINE_MINUTES }),
    ).toThrow();
  });

  it("body WITHOUT manual_reply_silence_minutes preserves the silence period that was already valid", () => {
    const current = { routing: { mode: "manual", manual_reply_silence_minutes: 15 } };
    const next = nextSettings(current, { mode: "round_robin", max_retries: 5, backoff_seconds: 60 });
    expect(
      (next.routing as { manual_reply_silence_minutes: number | null }).manual_reply_silence_minutes,
      "cliente que só conhece roteamento não pode voltar a clínica para 60 min por omissão",
    ).toBe(15);
  });

  it("manual_reply_silence_minutes: writes the value, null returns to default, out of range is rejected", () => {
    const current = { routing: { mode: "manual" } };
    const base = { mode: "manual", max_retries: 5, backoff_seconds: 60 };
    const with15 = nextSettings(current, { ...base, manual_reply_silence_minutes: 15 });
    expect((with15.routing as { manual_reply_silence_minutes: unknown }).manual_reply_silence_minutes).toBe(15);
    const nulo = nextSettings(with15, { ...base, manual_reply_silence_minutes: null });
    expect((nulo.routing as { manual_reply_silence_minutes: unknown }).manual_reply_silence_minutes).toBeNull();
    for (const out of [4, 1441, 7.5]) {
      expect(() => customerServiceConfigPatchSchema.parse({ ...base, manual_reply_silence_minutes: out })).toThrow();
    }
  });
});
