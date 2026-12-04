import { beforeEach, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({ audit: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: deps.audit }));

import {
  alterarAgendamentoHandler,
  cancelarAgendamentoHandler,
} from "@/app/api/v1/agenda/agendamentos/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import type { SupabaseClient } from "@supabase/supabase-js";

const ORG = "00000000-0000-4000-8000-000000000001";
const OWNER = "00000000-0000-4000-8000-0000000000aa";
const OTHER = "00000000-0000-4000-8000-0000000000bb";
const APPOINTMENT = "00000000-0000-4000-8000-0000000000cc";

const rowOfAppointment = (owner: string | null) => ({
  id: APPOINTMENT,
  revision: 3,
  owner_user_id: owner,


  contact_id: null,
  event_type_id: null,
  status: "confirmed",
  time_zone: "America/Sao_Paulo",
});

function sbOfTest(row: Record<string, unknown>, optionEnabled: boolean | null, calls: string[]) {
  const api = {
    from(table: string) {
      calls.push(`from:${table}`);
      const q = {
        select: () => q,
        eq: () => q,
        is: () => q,
        order: () => q,
        limit: () => q,
        maybeSingle: async () => ({
          data: table === "calendar_appointments" ? row : { name: "Consultation" },
          error: null,
        }),
        single: async () => ({ data: row, error: null }),
        insert: () => q,
        update: () => q,
        delete: () => q,
      };
      return q;
    },
    async rpc(nameLocal: string, args: { p_patch?: { status?: string } }) {
      calls.push(`rpc:${nameLocal}`);
      if (nameLocal === "fn_colegas_podem_mexer_na_agenda") return { data: optionEnabled, error: null };
      if (nameLocal === "fn_appointment_change") {
        return { data: { ...row, status: args?.p_patch?.status ?? row.status }, error: null };
      }
      return { data: null, error: null };
    },
  };
  return api as unknown as SupabaseClient;
}

const ctxOf = (roleLocal: string, who = OWNER): HandlerCtx =>
  ({
    organization_id: ORG,
    requestId: "req-978",
    actor: { type: "user", id: who, role: roleLocal },
  }) as unknown as HandlerCtx;

const ctxFromAi = (): HandlerCtx =>
  ({
    organization_id: ORG,
    requestId: "req-978",
    actor: { type: "ai_agent", id: "run-1", role: "agent" },
  }) as unknown as HandlerCtx;

const cancellation = { id: APPOINTMENT, revision: 3, reason: "cliente desmarcou" };

beforeEach(() => {
  vi.resetAllMocks();
});

it("attendant on a colleague's appointment with option disabled: rejects WITHOUT writes", async () => {
  const callsLocal: string[] = [];
  const sb = sbOfTest(rowOfAppointment(OWNER), false, callsLocal);

  await expect(cancelarAgendamentoHandler(sb, ctxOf("agent", OTHER), cancellation)).rejects.toMatchObject(
    { status: 403, code: "appointment_do_colega" },
  );


  expect(callsLocal).not.toContain("rpc:fn_appointment_change");
  expect(deps.audit).not.toHaveBeenCalled();
});

it("attendant on OWN appointment with option disabled: cancels", async () => {
  const callsLocal2: string[] = [];
  const sb = sbOfTest(rowOfAppointment(OWNER), false, callsLocal2);

  const saved = await cancelarAgendamentoHandler(sb, ctxOf("agent", OWNER), cancellation);

  expect(saved).toMatchObject({ id: APPOINTMENT, status: "cancelled" });
  expect(callsLocal2).toContain("rpc:fn_appointment_change");


  expect(callsLocal2).not.toContain("rpc:fn_colegas_podem_mexer_na_agenda");
});

it("manager on a colleague's appointment with option disabled: cancels", async () => {
  const callsLocal3: string[] = [];
  const sb = sbOfTest(rowOfAppointment(OWNER), false, callsLocal3);

  const savedLocal = await cancelarAgendamentoHandler(sb, ctxOf("manager", OTHER), cancellation);

  expect(savedLocal).toMatchObject({ status: "cancelled" });
  expect(callsLocal3).toContain("rpc:fn_appointment_change");
});

it("administrator on a colleague's appointment with option disabled: cancels", async () => {
  const callsLocal4: string[] = [];
  const sb = sbOfTest(rowOfAppointment(OWNER), false, callsLocal4);

  const savedLocal2 = await cancelarAgendamentoHandler(sb, ctxOf("admin", OTHER), cancellation);

  expect(savedLocal2).toMatchObject({ status: "cancelled" });
  expect(callsLocal4).toContain("rpc:fn_appointment_change");
});

it("attendant on a colleague's appointment with option ENABLED: cancels as before", async () => {
  const callsLocal5: string[] = [];
  const sb = sbOfTest(rowOfAppointment(OWNER), true, callsLocal5);

  const savedLocal3 = await cancelarAgendamentoHandler(sb, ctxOf("agent", OTHER), cancellation);

  expect(savedLocal3).toMatchObject({ status: "cancelled" });
  expect(callsLocal5).toContain("rpc:fn_appointment_change");
});

it("UNASSIGNED appointment with option disabled: attendant cannot change it, manager can", async () => {
  const callsOfAgent: string[] = [];
  await expect(
    cancelarAgendamentoHandler(
      sbOfTest(rowOfAppointment(null), false, callsOfAgent),
      ctxOf("agent", OTHER),
      cancellation,
    ),
  ).rejects.toMatchObject({ status: 403, code: "appointment_do_colega" });
  expect(callsOfAgent).not.toContain("rpc:fn_appointment_change");

  const callsOfManager: string[] = [];
  await expect(
    cancelarAgendamentoHandler(
      sbOfTest(rowOfAppointment(null), false, callsOfManager),
      ctxOf("manager", OTHER),
      cancellation,
    ),
  ).resolves.toMatchObject({ status: "cancelled" });
});

it("AI on a colleague's appointment with option disabled: passes (not an attendant)", async () => {
  const callsLocal6: string[] = [];
  const sb = sbOfTest(rowOfAppointment(OWNER), false, callsLocal6);

  const savedLocal4 = await cancelarAgendamentoHandler(sb, ctxFromAi(), cancellation);

  expect(savedLocal4).toMatchObject({ status: "cancelled" });
  expect(callsLocal6).toContain("rpc:fn_appointment_change");
});

const NEW_START = "2026-09-21T13:00:00.000Z";

it("attendant RESCHEDULING a colleague's appointment with option disabled: rejects WITHOUT writes", async () => {
  const callsLocal7: string[] = [];
  const sb = sbOfTest(rowOfAppointment(OTHER), false, callsLocal7);

  await expect(
    alterarAgendamentoHandler(sb, ctxOf("agent", OWNER), {
      id: APPOINTMENT,
      revision: 3,
      starts_at: NEW_START,
    }),
  ).rejects.toMatchObject({ status: 403, code: "appointment_do_colega" });

  expect(callsLocal7).not.toContain("rpc:fn_appointment_change");
  expect(deps.audit).not.toHaveBeenCalled();
});

it("attendant on a colleague's appointment with option ENABLED: updates as before", async () => {
  const callsLocal8: string[] = [];
  const sb = sbOfTest(rowOfAppointment(OTHER), true, callsLocal8);

  const savedLocal5 = await alterarAgendamentoHandler(sb, ctxOf("agent", OWNER), {
    id: APPOINTMENT,
    revision: 3,
    notes: "anotar o portão de entrada",
  });

  expect(savedLocal5).toBeTruthy();
  expect(callsLocal8).toContain("rpc:fn_appointment_change");
});

it("manager updating a colleague's appointment with option disabled: passes", async () => {
  const callsLocal9: string[] = [];
  const sb = sbOfTest(rowOfAppointment(OTHER), false, callsLocal9);

  const savedLocal6 = await alterarAgendamentoHandler(sb, ctxOf("manager", OWNER), {
    id: APPOINTMENT,
    revision: 3,
    notes: "encaixe combinado por telefone",
  });

  expect(savedLocal6).toBeTruthy();
  expect(callsLocal9).toContain("rpc:fn_appointment_change");
});
