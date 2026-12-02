import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { hubSections, searchable } from "@/lib/navigation/registry";
import { LIMITES_DO_PLANO } from "@/lib/tarefas/limites-do-plano";
import { explicarRecusaDoPlano } from "@/lib/tarefas/recusa-do-plano";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const { requireRole } = await import("@/lib/auth/require-role");
const { createAdminClient } = await import("@/lib/supabase/admin");
const { GET, PATCH } = await import("@/app/api/v1/settings/task-plans/route");

const ORG = "aaaaaaaa-0000-4000-8000-00000000000a";
const USER = "99999999-0000-4000-8000-000000000009";

const PLAN = {
  id: "proposta-enviada",
  nome: "Sent proposal",
  descricao: null,
  passos: [
    { ordem: 1, titulo: "Ligar em 2 dias", vence_em_dias: 2, prioridade: "medium", atribuir_a: "dono_do_lead" },
  ],
};

const writes: Array<{
  tabela: string;
  payload: Record<string, unknown>;
  filtro: [string, unknown];
}> = [];

function adminWith(settings: unknown) {
  return {
    from(table: string) {
      return {
        select: () => ({
          eq: () => ({ maybeSingle: async () => ({ data: { settings }, error: null }) }),
        }),
        update: (payload: Record<string, unknown>) => ({
          eq: async (column: string, value: unknown) => {
            writes.push({ tabela: table, payload, filtro: [column, value] });
            return { error: null };
          },
        }),
      };
    },
  };
}

function request(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/v1/settings/task-plans", {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  writes.length = 0;
  vi.mocked(requireRole).mockReset();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    org: { orgId: ORG },
    user: { id: USER, idioma: "pt-BR" },
  } as never);
  vi.mocked(createAdminClient).mockReset();
});

describe("the Tasks › Plans screen appears in the menu", () => {
  it("is in the CRM and ⌘K hub record and projections", () => {
    const HREF = "/app/tasks/planos";

    const inBuscador = searchable(false, "manager");
    expect(
      inBuscador.map((d) => d.href),
      "sem a entrada em lib/navigation/catalogo.ts o registry deriva nada",
    ).toContain(HREF);

    const sections = hubSections("crm", false, "manager");
    const destination = sections.flatMap((s) => s.items).find((d) => d.href === HREF);
    expect(destination, "destino ausente do hub do CRM").toBeDefined();
    expect(destination!.section).toBe("The day-to-day of selling");

    expect(destination!.sidebar).toBeUndefined();
  });
});

describe("GET /api/v1/settings/task-plans", () => {
  it("returns the plans that the engine reads", async () => {
    vi.mocked(createAdminClient).mockReturnValue(adminWith({ task_plans: [PLAN] }) as never);

    const response = await GET();
    const body = (await response.json()) as { data: { planos: Array<{ id: string }> } };

    expect(response.status).toBe(200);
    expect(body.data.planos.map((p) => p.id)).toEqual(["proposta-enviada"]);
  });
});

describe("PATCH /api/v1/settings/task-plans", () => {
  it("records through the SAME schema plan as the engine and preserves the other settings keys", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      adminWith({ campanhas: { intervalo_segundos: 60 }, task_plans: [] }) as never,
    );

    const response = await PATCH(request({ planos: [PLAN] }));
    const body = (await response.json()) as { data: { planos: Array<{ id: string }> } };

    expect(response.status).toBe(200);
    expect(body.data.planos.map((p) => p.id)).toEqual(["proposta-enviada"]);
    expect(writes).toHaveLength(1);
    expect(writes[0]!.payload).toEqual({
      settings: {
        campanhas: { intervalo_segundos: 60 },
        task_plans: [PLAN],
      },
    });
  });

  it("refuses with 422 a plan that the engine would not apply — and DOES NOT write anything", async () => {
    vi.mocked(createAdminClient).mockReturnValue(adminWith({ task_plans: [] }) as never);

    const torto = { ...PLAN, passos: [{ titulo: "No deadline" }] };
    const response = await PATCH(request({ planos: [torto] }));
    const body = (await response.json()) as { error: { code: string } };

    expect(response.status).toBe(422);
    expect(body.error.code).toBe("validation_failed");
    expect(writes, "a recusa tem de vir ANTES da escrita").toHaveLength(0);
  });

  it("only records with manager+ and only when organizing the session", async () => {
    vi.mocked(createAdminClient).mockReturnValue(adminWith({ task_plans: [] }) as never);

    const response = await PATCH(request({ planos: [PLAN] }));

    expect(response.status).toBe(200);
    expect(vi.mocked(requireRole).mock.calls[0]?.[0]).toBe("manager");
    expect(writes.map((e) => [e.tabela, e.filtro])).toEqual([["organizations", ["id", ORG]]]);
  });

  it("paper below manager is rejected BEFORE any writing", async () => {
    vi.mocked(createAdminClient).mockReturnValue(adminWith({ task_plans: [] }) as never);
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: new Response(null, { status: 403 }),
    } as never);

    const response = await PATCH(request({ planos: [PLAN] }));

    expect(response.status).toBe(403);
    expect(writes).toHaveLength(0);
  });

  it("refuses a body that is not a list of plans", async () => {
    vi.mocked(createAdminClient).mockReturnValue(adminWith({ task_plans: [] }) as never);

    const response = await PATCH(request({ planos: "lixo" }));
    expect(response.status).toBe(422);
    expect(writes).toHaveLength(0);
  });
});

describe("PATCH refusal says WHICH field has passed the ceiling", () => {
  const t = (text: string) => text;

  it("description on the ceiling engraves; one more character is rejected and the phrase names the field", async () => {
    vi.mocked(createAdminClient).mockReturnValue(adminWith({ task_plans: [] }) as never);

    const inCeiling = await PATCH(
      request({ planos: [{ ...PLAN, descricao: "$%&".repeat(100) }] }),
    );
    expect(inCeiling.status, "300 caracteres com $%& cabem").toBe(200);

    const long = { ...PLAN, descricao: "a".repeat(LIMITES_DO_PLANO.descricao + 1) };
    const response = await PATCH(request({ planos: [PLAN, long] }));
    const body = (await response.json()) as { error: { details: Record<string, unknown> } };

    expect(response.status).toBe(422);
    expect(Object.keys(body.error.details)).toEqual(["1.descricao"]);
    expect(explicarRecusaDoPlano(body.error.details, t)).toBe(
      "The plan description can have up to 300 characters.",
    );
  });

  it("step title and deadline tell WHICH step", async () => {
    vi.mocked(createAdminClient).mockReturnValue(adminWith({ task_plans: [] }) as never);
    const step = PLAN.passos[0]!;
    const torto = {
      ...PLAN,
      passos: [step, { ...step, titulo: "x".repeat(LIMITES_DO_PLANO.tituloDoPasso + 1) }],
    };

    const response = await PATCH(request({ planos: [torto] }));
    const body = (await response.json()) as { error: { details: Record<string, unknown> } };
    expect(explicarRecusaDoPlano(body.error.details, t)).toBe(
      "The title of step 2 can have up to 200 characters.",
    );

    expect(explicarRecusaDoPlano({ "0.passos.0.vence_em_dias": "x" }, t)).toBe(
      "The due date of step 1 must be a whole number of days, from 0 to 365.",
    );
    expect(explicarRecusaDoPlano({ "0.id": "x" }, t), "campo sem frase cai no genérico").toBeNull();
  });
});
