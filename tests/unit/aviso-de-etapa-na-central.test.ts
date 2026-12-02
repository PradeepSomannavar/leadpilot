import { beforeEach, describe, expect, it, vi } from "vitest";

import { avisoDeEtapaHandler } from "@/lib/leads/aviso-de-etapa.handler";
import { atualizarEtapa, corpo } from "@/lib/leads/stage-operations";
import { tituloDoAvisoDeEtapa } from "@/lib/leads/aviso-de-etapa";
import type { EventRow } from "@/lib/event-log/dispatcher";
import { IDIOMAS } from "@/lib/i18n/idiomas";
import { createAdminClient } from "@/lib/supabase/admin";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG = "11111111-1111-1111-1111-111111111111";
const LEAD = "22222222-2222-2222-2222-222222222222";
const STAGE = "33333333-3333-3333-3333-333333333333";

const inserted: Record<string, unknown>[] = [];
const filters: Array<[string, string, unknown]> = [];

function fakeAdmin(t: {
  avisar: boolean | null;
  jaAberto?: boolean;
  locale?: string;
  erroNaEtapa?: boolean;
  erroNoInsert?: boolean;
}) {
  return {
    from(table: string) {
      const q = {
        select: () => q,
        eq: (column: string, value: unknown) => {
          filters.push([table, column, value]);
          return q;
        },
        limit: async () => ({ data: t.jaAberto ? [{ id: "x" }] : [], error: null }),
        maybeSingle: async () => {
          if (table === "crm_stages" && t.erroNaEtapa) return { data: null, error: { message: "conexão caiu" } };
          return {
            data:
              table === "crm_stages"
                ? { name: "Pedido confirmado", avisar_na_central: t.avisar }
                : table === "organizations"
                  ? { locale: t.locale ?? "es" }
                  : null,
            error: null,
          };
        },
        insert: async (row: Record<string, unknown>) => {
          if (t.erroNoInsert) return { error: { message: "check violation" } };
          inserted.push(row);
          return { error: null };
        },
      };
      return q;
    },
  };
}

const event = (payload: Record<string, unknown>): EventRow => ({
  id: "evt",
  organization_id: ORG,
  event_type: "lead.stage_changed",
  entity_kind: "crm_lead",
  entity_id: LEAD,
  payload,
  metadata: {},
  consumed_by: [],
  attempts: 0,
  created_at: new Date().toISOString(),
});

beforeEach(() => {
  inserted.length = 0;
  filters.length = 0;
});

describe("warning in the Central when entering a marked stage", () => {
  it("listen to the change of stage", () => {
    expect(avisoDeEtapaHandler.events).toContain("lead.stage_changed");
  });

  it("marked step: opens a notice that points to the business, in the organization's language", async () => {
    vi.mocked(createAdminClient).mockReturnValue(fakeAdmin({ avisar: true }) as never);

    const r = await avisoDeEtapaHandler.handle(event({ from_stage_id: "outra", to_stage_id: STAGE }));

    expect(r.status).toBe("ok");
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({
      organization_id: ORG,
      kind: "other",
      severity: "info",
      ref_kind: "lead",
      ref_id: LEAD,
      title: "Deal entered «Pedido confirmado»",
      body: "Open the deal to take the next step. This alert was requested in the stage settings.",
    });
  });

  it("the step is read WITH the event organization filter (the client ignores RLS)", async () => {
    vi.mocked(createAdminClient).mockReturnValue(fakeAdmin({ avisar: true }) as never);
    await avisoDeEtapaHandler.handle(event({ to_stage_id: STAGE }));
    expect(filters).toContainEqual(["crm_stages", "organization_id", ORG]);
    expect(filters).toContainEqual(["agent_inbox_items", "organization_id", ORG]);
  });

  it("the text does not carry anything from the customer — just the step", async () => {
    vi.mocked(createAdminClient).mockReturnValue(fakeAdmin({ avisar: true, locale: "pt-BR" }) as never);

    await avisoDeEtapaHandler.handle(event({ to_stage_id: STAGE, lead_title: "Maria Souza +5511999990000" }));

    const text = JSON.stringify(inserted[0]);
    expect(text).not.toContain("Maria");
    expect(text).not.toContain("99999");
    expect(inserted[0]!.title).toBe("Deal entered «Pedido confirmado»");
  });

  it("stage without the mark does not warn", async () => {
    vi.mocked(createAdminClient).mockReturnValue(fakeAdmin({ avisar: false }) as never);
    const r = await avisoDeEtapaHandler.handle(event({ to_stage_id: STAGE }));
    expect(r.status).toBe("skipped");
    expect(inserted).toHaveLength(0);
  });

  it("notice already open for the same business and stage does not stack", async () => {
    vi.mocked(createAdminClient).mockReturnValue(fakeAdmin({ avisar: true, jaAberto: true }) as never);
    const r = await avisoDeEtapaHandler.handle(event({ to_stage_id: STAGE }));
    expect(r.detail).toBe("aviso_ja_aberto");
    expect(inserted).toHaveLength(0);
  });

  it("no target step, or moving to the same step, does nothing", async () => {
    vi.mocked(createAdminClient).mockReturnValue(fakeAdmin({ avisar: true }) as never);
    expect((await avisoDeEtapaHandler.handle(event({}))).status).toBe("skipped");
    expect((await avisoDeEtapaHandler.handle(event({ from_stage_id: STAGE, to_stage_id: STAGE }))).status).toBe("skipped");
    expect(inserted).toHaveLength(0);
  });

  it("bank failure is `error` (drain attempt account), never `retry` benign", async () => {
    vi.mocked(createAdminClient).mockReturnValue(fakeAdmin({ avisar: true, erroNaEtapa: true }) as never);
    const reading = await avisoDeEtapaHandler.handle(event({ to_stage_id: STAGE }));
    expect(reading.status).toBe("error");

    vi.mocked(createAdminClient).mockReturnValue(fakeAdmin({ avisar: true, erroNoInsert: true }) as never);
    const recording = await avisoDeEtapaHandler.handle(event({ to_stage_id: STAGE }));
    expect(recording.status).toBe("error");
    expect(recording.detail).toContain("notification didn't reach the Hub:");
  });
});

describe("the title of the notice", () => {
  it("exists in every language served and carries the step name in angle quotes", () => {
    expect(IDIOMAS.length).toBeGreaterThan(0);
    for (const idioma of IDIOMAS) {
      const titulo = tituloDoAvisoDeEtapa("Pedido confirmado", idioma);
      expect(titulo.endsWith(" «Pedido confirmado»")).toBe(true);
      expect(titulo.length).toBeGreaterThan(" «Pedido confirmado»".length);
    }
  });
});

describe("the step key is written to and read by the step rule", () => {
  const PIPE = "44444444-4444-4444-4444-444444444444";
  const stage = (over: Record<string, unknown> = {}) => ({
    id: STAGE, name: "Pedido confirmado", slug: "pedido-confirmado", position: 2,
    is_won: false, is_lost: false, is_archived: false, win_probability: null,
    agent_stage_hint: null, last_change_actor_kind: null, last_change_at: null, ...over,
  });

  function supabaseOfSession(rows: Record<string, unknown>[], updates: Record<string, unknown>[]) {
    return {
      from(table: string) {
        const q = {
          select: () => q,
          eq: () => q,
          order: async () => ({ data: rows, error: null }),
          maybeSingle: async () => ({ data: table === "crm_pipelines" ? { id: PIPE } : null, error: null }),
          update: (patch: Record<string, unknown>) => {
            updates.push(patch);
            const u = { eq: () => u, then: (ok: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(ok) };
            return u;
          },
        };
        return q;
      },
    };
  }

  it("PATCH with `avisar_na_central` records the column — and only it, with the authorship", async () => {
    const updates: Record<string, unknown>[] = [];
    await atualizarEtapa(
      {
        supabase: supabaseOfSession([stage()], updates) as never,
        organizationId: ORG,
        actor: { type: "user", id: "u1", role: "manager" } as never,
        requestId: "r1",
      },
      { pipelineId: PIPE, stageId: STAGE, pedido: { avisar_na_central: true } },
    );
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({ avisar_na_central: true, last_change_actor_kind: "user" });
    expect(Object.keys(updates[0]!).sort()).toEqual(["avisar_na_central", "last_change_actor_kind", "last_change_at"]);
  });

  it("the step exits to the screen with the key; step before the column is turned off", () => {
    expect(corpo([stage({ avisar_na_central: true }) as never]).etapas[0]!.avisar_na_central).toBe(true);
    expect(corpo([stage() as never]).etapas[0]!.avisar_na_central).toBe(false);
  });
});
