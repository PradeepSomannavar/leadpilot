import { beforeEach, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({ audit: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: deps.audit }));

const query = vi.hoisted(() => ({
  horarios: vi.fn(async () => ({
    ok: true,
    publicouHorarios: true,
    fusoDaRegra: "America/Sao_Paulo",
    slots: [
      {
        inicio: new Date("2026-09-21T13:00:00.000Z"),
        fim: new Date("2026-09-21T13:30:00.000Z"),
      },
    ],
  })),
  ocupacao: vi.fn(async () => ({ ok: true, ocupados: [] })),
}));
vi.mock("@/lib/agenda/consulta", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  organizationAvailableSlots: query.horarios,
  collectBusyTimes: query.ocupacao,
}));

import { marcarAgendamentoHandler } from "@/app/api/v1/agenda/agendamentos/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import type { SupabaseClient } from "@supabase/supabase-js";

const ORG = "00000000-0000-4000-8000-000000000001";
const OWNER = "00000000-0000-4000-8000-0000000000aa";
const OTHER = "00000000-0000-4000-8000-0000000000bb";
const TYPE = "00000000-0000-4000-8000-0000000000dd";
const START = "2026-09-21T13:00:00.000Z";

const typeOf = (ownerDefault: string | null) => ({
  id: TYPE,
  name: "Consultation",
  is_active: true,
  duration_minutes: 30,
  default_owner_user_id: ownerDefault,
  requires_confirmation: false,
  location_kind: "none",
  location_details: null,
});

function sbOfTest(
  typeLocal: Record<string, unknown>,
  optionEnabled: boolean | null,
  calls: string[],
  inserted: Record<string, unknown>[],
) {
  const created = {
    id: "00000000-0000-4000-8000-0000000000ee",
    starts_at: START,
    ends_at: "2026-09-21T13:30:00.000Z",
    status: "confirmed",
    time_zone: "America/Sao_Paulo",
    revision: 1,
    meeting_state: "none",
    meeting_url: null,
  };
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
          data: table === "calendar_event_types" ? typeLocal : null,
          error: null,
        }),
        single: async () => ({ data: created, error: null }),
        insert: (row: Record<string, unknown>) => {
          calls.push(`inserir:${table}`);
          inserted.push(row);
          return q;
        },
        update: () => {
          calls.push(`atualizar:${table}`);
          return q;
        },
        delete: () => q,
      };
      return q;
    },
    async rpc(nameLocal: string) {
      calls.push(`rpc:${nameLocal}`);
      if (nameLocal === "fn_colegas_podem_mexer_na_agenda") return { data: optionEnabled, error: null };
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

const request = { event_type_id: TYPE, starts_at: START } as const;

beforeEach(() => {
  vi.resetAllMocks();
  query.horarios.mockResolvedValue({
    ok: true,
    publicouHorarios: true,
    fusoDaRegra: "America/Sao_Paulo",
    slots: [
      { inicio: new Date(START), fim: new Date("2026-09-21T13:30:00.000Z") },
    ],
  });
  query.ocupacao.mockResolvedValue({ ok: true, ocupados: [] });
});

it("attendant with ANOTHER assignee in body and option disabled: rejects WITHOUT writes", async () => {
  const callsLocal: string[] = [];
  const insertedLocal: Record<string, unknown>[] = [];
  const sb = sbOfTest(typeOf(null), false, callsLocal, insertedLocal);

  await expect(
    marcarAgendamentoHandler(sb, ctxOf("agent", OWNER), { ...request, owner_user_id: OTHER }),
  ).rejects.toMatchObject({ status: 403, code: "appointment_do_colega" });


  expect(insertedLocal).toHaveLength(0);
  expect(callsLocal).not.toContain("inserir:calendar_appointments");
  expect(deps.audit).not.toHaveBeenCalled();
});

it("attendant with a colleague INHERITED from the type and option disabled: rejects WITHOUT writes", async () => {
  const callsLocal2: string[] = [];
  const insertedLocal2: Record<string, unknown>[] = [];
  const sb = sbOfTest(typeOf(OTHER), false, callsLocal2, insertedLocal2);

  await expect(marcarAgendamentoHandler(sb, ctxOf("agent", OWNER), request)).rejects.toMatchObject({
    status: 403,
    code: "appointment_do_colega",
  });

  expect(insertedLocal2).toHaveLength(0);
  expect(callsLocal2).not.toContain("inserir:calendar_appointments");
  expect(deps.audit).not.toHaveBeenCalled();
});

it("attendant scheduling for SELF with option disabled: passes", async () => {
  const callsLocal3: string[] = [];
  const insertedLocal3: Record<string, unknown>[] = [];
  const sb = sbOfTest(typeOf(null), false, callsLocal3, insertedLocal3);

  await marcarAgendamentoHandler(sb, ctxOf("agent", OWNER), { ...request, owner_user_id: OWNER });

  expect(insertedLocal3).toHaveLength(1);
  expect(insertedLocal3[0]).toMatchObject({ owner_user_id: OWNER });
});

it("attendant with ANOTHER assignee in body and option ENABLED: passes as before", async () => {
  const callsLocal4: string[] = [];
  const insertedLocal4: Record<string, unknown>[] = [];
  const sb = sbOfTest(typeOf(null), true, callsLocal4, insertedLocal4);

  await marcarAgendamentoHandler(sb, ctxOf("agent", OWNER), { ...request, owner_user_id: OTHER });

  expect(insertedLocal4).toHaveLength(1);
  expect(insertedLocal4[0]).toMatchObject({ owner_user_id: OTHER });
});

it("manager with a colleague as assignee in body and option disabled: passes", async () => {
  const callsLocal5: string[] = [];
  const insertedLocal5: Record<string, unknown>[] = [];
  const sb = sbOfTest(typeOf(null), false, callsLocal5, insertedLocal5);

  await marcarAgendamentoHandler(sb, ctxOf("manager", OWNER), { ...request, owner_user_id: OTHER });

  expect(insertedLocal5).toHaveLength(1);
  expect(insertedLocal5[0]).toMatchObject({ owner_user_id: OTHER });
});

it("AI scheduling for a colleague with option disabled: passes (not an attendant)", async () => {
  const callsLocal6: string[] = [];
  const insertedLocal6: Record<string, unknown>[] = [];
  const sb = sbOfTest(typeOf(null), false, callsLocal6, insertedLocal6);

  await marcarAgendamentoHandler(sb, ctxFromAi(), { ...request, owner_user_id: OTHER });

  expect(insertedLocal6).toHaveLength(1);
  expect(insertedLocal6[0]).toMatchObject({ owner_user_id: OTHER });
});

it("type without assignee and no body assignee: 422 (missing value precedes colleague rule)", async () => {
  const callsLocal7: string[] = [];
  const insertedLocal7: Record<string, unknown>[] = [];
  const sb = sbOfTest(typeOf(null), false, callsLocal7, insertedLocal7);

  await expect(marcarAgendamentoHandler(sb, ctxOf("agent", OWNER), request)).rejects.toMatchObject({
    status: 422,
    code: "agenda_sem_responsavel",
  });

  expect(insertedLocal7).toHaveLength(0);
});
