import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { assertCalendarEffectSupabase } from "@/lib/calendar/efeito";
import {
  CalendarSkipError,
  CHAVE_DA_ESCOLHA,
  DEFAULT_CHOICE,
  MOTIVO_DO_PULO,
  decideAtSend,
  readSendChoice,
} from "@/lib/calendar/escolha-no-envio";
import { flowChoice } from "@/lib/calendar/escolha-no-envio-leitura";
import { CalendarDeferredError, type CalendarProtection } from "@/lib/calendar/protecao-followup";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT = "44444444-4444-4444-8444-444444444444";


const COMMITMENT = {
  id: "appointment-futuro",
  contact_id: CONTACT,
  revision: 1,
  status: "confirmed",
  starts_at: "2027-01-31T12:00:00.000Z",
  ends_at: "2027-01-31T13:00:00.000Z",
};

const PROTECTION_POSTPONED: CalendarProtection = {
  adiar: true,
  motivo: "agendado",
  appointment_id: COMMITMENT.id,
  reavaliar_em: "2027-01-31T12:00:00.000Z",
};

function databaseFalse(options: {
  compromissos?: Record<string, unknown>[];
  settings?: unknown;
  falharAgenda?: boolean;
  followup?: unknown;
  falharFollowup?: boolean;
}): SupabaseClient {
  const table = (name: string) => {
    let paginado = false;
    const page = () => {
      if (name === "calendar_appointments") {
        if (options.falharAgenda) return { data: null, error: new Error("agenda_fora") };
        return { data: paginado ? [] : (options.compromissos ?? []), error: null };
      }
      if (name === "organizations") {
        return { data: { settings: options.settings ?? {} }, error: null };
      }
      if (name === "followup_enrollments") {
        if (options.falharFollowup) return { data: null, error: new Error("enrollment_fora") };
        return { data: { agent_id: "agente-1" }, error: null };
      }
      if (name === "ai_agents") return { data: { published_version_id: "versao-1" }, error: null };
      if (name === "ai_agent_versions") return { data: { followup: options.followup ?? null }, error: null };
      return { data: null, error: null };
    };
    const elo: Record<string, unknown> = {
      select: () => elo,
      eq: () => elo,
      in: () => elo,
      order: () => elo,
      limit: () => elo,
      gt: () => {
        paginado = true;
        return elo;
      },
      single: async () => page(),
      maybeSingle: async () => page(),

      then: (resolves: (v: unknown) => unknown) => Promise.resolve(page()).then(resolves),
    };
    return elo;
  };
  return { from: (name: string) => table(name) } as unknown as SupabaseClient;
}

describe("#3813 — the decision, no bench", () => {
  it("pattern (`adiar`) retains today's postponement: same reason, same instant", () => {
    expect(decideAtSend(PROTECTION_POSTPONED, DEFAULT_CHOICE)).toEqual({
      acao: "adiar",
      motivo: "agendado",
      appointment_id: COMMITMENT.id,
      reavaliar_em: PROTECTION_POSTPONED.reavaliar_em,
    });
  });

  it("`enviar mesmo assim` does not postpone — the commitment no longer holds the shipment", () => {
    expect(decideAtSend(PROTECTION_POSTPONED, "enviar")).toEqual({
      acao: "enviar",
      motivo: "agendado",
      appointment_id: COMMITMENT.id,
    });
  });

  it("`não enviar` SKIP with recordable reason — does not delay and does not fail", () => {
    expect(decideAtSend(PROTECTION_POSTPONED, "nao_enviar")).toEqual({
      acao: "pular",
      motivo: MOTIVO_DO_PULO,
      appointment_id: COMMITMENT.id,
    });
  });

  it("without commitment, the three choices send (the choice does not create a block)", () => {
    const withoutCommitment: CalendarProtection = {
      adiar: false,
      motivo: "sem_compromisso",
      appointment_id: null,
      reavaliar_em: null,
    };
    for (const choice of ["adiar", "enviar", "nao_enviar"] as const) {
      expect(decideAtSend(withoutCommitment, choice), choice).toMatchObject({ acao: "enviar" });
    }
  });

  it("reading unavailable remains CLOSED in any choice", () => {


    const indisponivel: CalendarProtection = {
      adiar: true,
      motivo: "leitura_indisponivel",
      appointment_id: null,
      reavaliar_em: "2026-10-31T12:01:00.000Z",
    };
    for (const choice of ["adiar", "enviar", "nao_enviar"] as const) {
      expect(decideAtSend(indisponivel, choice), choice).toMatchObject({
        acao: "adiar",
        motivo: "leitura_indisponivel",
      });
    }
  });
});

describe("#3813 — read tolerant to old/missing configuration", () => {
  it.each([
    ["ausente", undefined],
    ["objeto vazio", {}],
    ["null", null],
    ["lista", [{ [CHAVE_DA_ESCOLHA]: "enviar" }]],
    ["string torta", { [CHAVE_DA_ESCOLHA]: "enviar_mesmo_assim" }],
    ["booleano (o `proteger_pela_agenda` de outra tela)", { [CHAVE_DA_ESCOLHA]: true }],
    ["maiúsculas", { [CHAVE_DA_ESCOLHA]: "ENVIAR" }],
  ])("%s falls into default and NEVER launches", (label, bruto) => {
    expect(readSendChoice(bruto)).toBe("adiar");
  });

  it.each(["adiar", "enviar", "nao_enviar"] as const)("`%s` is read as is", (value) => {
    expect(readSendChoice({ [CHAVE_DA_ESCOLHA]: value })).toBe(value);
  });
});

describe("#3813 — shipping hold respects choice", () => {
  const ctx = (choiceInSend?: "adiar" | "enviar" | "nao_enviar") => ({
    organizationId: ORG,
    contactId: CONTACT,
    ...(choiceInSend ? { escolhaNoEnvio: choiceInSend } : {}),
  });

  it("no choice: postpone as usual (AgendaDeferredError)", async () => {
    const admin = databaseFalse({ compromissos: [COMMITMENT] });
    await expect(assertCalendarEffectSupabase(admin, ctx())).rejects.toBeInstanceOf(CalendarDeferredError);
  });

  it("`enviar`: DOES NOT launch — shipping continues even with future commitment", async () => {
    const admin = databaseFalse({ compromissos: [COMMITMENT] });
    await expect(assertCalendarEffectSupabase(admin, ctx("enviar"))).resolves.toBeUndefined();
  });

  it("`nao_enviar`: throws SKIP (with reason), never AgendaDeferredError", async () => {
    const admin = databaseFalse({ compromissos: [COMMITMENT] });
    const error = await assertCalendarEffectSupabase(admin, ctx("nao_enviar")).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CalendarSkipError);
    expect(error).not.toBeInstanceOf(CalendarDeferredError);
    expect((error as CalendarSkipError).protection.appointment_id).toBe(COMMITMENT.id);
    expect((error as CalendarSkipError).message).toContain(MOTIVO_DO_PULO);
  });
});

describe("#3813 — choosing the follow-up FLOW", () => {
  it("reads the published configuration of the agent (`ai_agent_versions.followup`)", async () => {
    const admin = databaseFalse({ followup: { enabled: true, [CHAVE_DA_ESCOLHA]: "enviar" } });
    await expect(flowChoice(admin, ORG, "enr-1")).resolves.toBe("enviar");
  });

  it("old configuration, without the key, falls into default", async () => {
    const admin = databaseFalse({ followup: { enabled: true, flow_pointer_ids: [], send_window: null } });
    await expect(flowChoice(admin, ORG, "enr-1")).resolves.toBe(DEFAULT_CHOICE);
  });

  it("Failed read falls back to default instead of dropping the send", async () => {
    const admin = databaseFalse({ falharFollowup: true });
    await expect(flowChoice(admin, ORG, "enr-1")).resolves.toBe(DEFAULT_CHOICE);
  });
});
