import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const deps = vi.hoisted(() => ({
  role: vi.fn(),
  support: vi.fn(),
  audit: vi.fn(),
  client: vi.fn(),
}));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: deps.role }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: deps.support }));
vi.mock("@/lib/audit", () => ({ audit: deps.audit }));
vi.mock("@/lib/supabase/server", () => ({ createClient: deps.client }));

import { POST } from "./route";
import { FOLLOWUP_TEMPLATES, templateById } from "@/lib/followup/templates";

const ORG = "11111111-1111-4111-8111-111111111111";
const EU = "22222222-2222-4222-8222-222222222222";
const STAGE = "33333333-3333-4333-8333-333333333333";

/** Fake session client: stores the insert payload and answers both tables. */
function clientFake(opts: {
  etapa?: { id: string; name: string; is_archived: boolean } | null;
  erroDoInsert?: { code: string; message: string };
} = {}) {
  const captured: { tabela?: string; payload?: Record<string, unknown> } = {};
  const client = {
    from: (table: string) => {
      if (table === "crm_stages") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: opts.etapa ?? null, error: null }),
              }),
            }),
          }),
        };
      }
      return {
        insert: (payload: Record<string, unknown>) => {
          captured.tabela = table;
          captured.payload = payload;
          return {
            select: () => ({
              single: async () =>
                opts.erroDoInsert
                  ? { data: null, error: opts.erroDoInsert }
                  : { data: { id: "novo", status: "draft", ...payload }, error: null },
            }),
          };
        },
      };
    },
  };
  return { capturado: captured, client };
}

function req(body: unknown) {
  return new NextRequest("http://localhost/api/v1/ai/followup-flows/from-model", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  deps.support.mockResolvedValue(null);
  deps.role.mockResolvedValue({
    ok: true,
    user: { id: EU, idioma: "pt-BR" },
    org: { orgId: ORG, role: "manager" },
  });
});

describe("POST /api/v1/ai/followup-flows/from-model", () => {
  it("installs the silence template as a DRAFT, with the catalog's graph", async () => {
    const { capturado: captured, client } = clientFake();
    deps.client.mockResolvedValue(client);

    const res = await POST(req({ model_id: "clinica-consulta-retomada" }));
    expect(res.status).toBe(201);

    const template = templateById("clinica-consulta-retomada")!;
    expect(captured.tabela).toBe("followup_flow_pointers");
    expect(captured.payload).toMatchObject({
      organization_id: ORG,
      name: template.nome,
      draft_graph: template.grafo,
      trigger_config: { kind: "silence", cancel_on_reply: true },
      handoff_policy: template.handoffPolicy,
    });
    // Neither `status` nor `active_version_id`: publishing is a human act.
    expect(captured.payload).not.toHaveProperty("status");
    expect(captured.payload).not.toHaveProperty("active_version_id");
  });

  it("audits the installation naming WHICH template — without it nobody knows where the flow came from", async () => {
    const { client } = clientFake();
    deps.client.mockResolvedValue(client);

    await POST(req({ model_id: "clinica-falta-remarcar" }));

    expect(deps.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "followup_flow.created",
        organizationId: ORG,
        actorUserId: EU,
        metadata: expect.objectContaining({
          model_id: "clinica-falta-remarcar",
          trigger_kind: "appointment_no_show",
        }),
      }),
    );
  });

  it("a stage template without a chosen stage is refused BEFORE writing", async () => {
    const { capturado: captured, client } = clientFake();
    deps.client.mockResolvedValue(client);

    const res = await POST(req({ model_id: "clinica-exame-marcar" }));
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe("trigger_stage_missing");
    expect(captured.payload).toBeUndefined();
  });

  it("a stage that isn't this organization's is 422, not a flow that never fires", async () => {
    const { capturado: captured, client } = clientFake({ etapa: null });
    deps.client.mockResolvedValue(client);

    const res = await POST(req({ model_id: "clinica-exame-marcar", stage_id: STAGE }));
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe("trigger_stage_not_found");
    expect(captured.payload).toBeUndefined();
  });

  it("an archived stage is 422 — no card enters it", async () => {
    const { client } = clientFake({
      etapa: { id: STAGE, name: "Quer agendar", is_archived: true },
    });
    deps.client.mockResolvedValue(client);

    const res = await POST(req({ model_id: "clinica-exame-marcar", stage_id: STAGE }));
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe("trigger_stage_archived");
  });

  it("with an active stage, arms the trigger with the chosen stage_id", async () => {
    const { capturado: captured, client } = clientFake({
      etapa: { id: STAGE, name: "Quer agendar", is_archived: false },
    });
    deps.client.mockResolvedValue(client);

    const res = await POST(req({ model_id: "clinica-cirurgia-decisao", stage_id: STAGE }));
    expect(res.status).toBe(201);
    expect(captured.payload?.trigger_config).toEqual({
      kind: "stage_change",
      params: { stage_id: STAGE },
      cancel_on_reply: true,
    });
  });

  it("installing the same template twice is 409 with the name, not a clone", async () => {
    const { client } = clientFake({
      erroDoInsert: { code: "23505", message: "duplicate key" },
    });
    deps.client.mockResolvedValue(client);

    const res = await POST(req({ model_id: "clinica-consulta-retomada" }));
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.code).toBe("conflict");
    expect(body.error.message).toContain(templateById("clinica-consulta-retomada")!.nome);
  });

  it("a nonexistent template is 404", async () => {
    deps.client.mockResolvedValue(clientFake().client);
    const res = await POST(req({ model_id: "clinica-nao-existe" }));
    expect(res.status).toBe(404);
  });

  it("doesn't accept a graph in the body — the design comes from the catalog", async () => {
    const { capturado: captured, client } = clientFake();
    deps.client.mockResolvedValue(client);

    const res = await POST(
      req({
        model_id: "clinica-consulta-retomada",
        draft_graph: { nodes: [], edges: [] },
        organization_id: "99999999-9999-4999-8999-999999999999",
      }),
    );
    expect(res.status).toBe(422);
    expect(captured.payload).toBeUndefined();
  });

  it("viewer and agent don't install — the gate is requireRole('manager')", async () => {
    deps.role.mockResolvedValue({ ok: false, response: new Response(null, { status: 403 }) });
    const res = await POST(req({ model_id: "clinica-consulta-retomada" }));
    expect(res.status).toBe(403);
  });

  it("every template in the catalog installs — none fails the route's own validation", async () => {
    for (const template of FOLLOWUP_TEMPLATES) {
      const { client } = clientFake({
        etapa: { id: STAGE, name: "Quer agendar", is_archived: false },
      });
      deps.client.mockResolvedValue(client);
      const res = await POST(
        req({ model_id: template.id, ...(template.pedeEtapa ? { stage_id: STAGE } : {}) }),
      );
      expect([template.id, res.status]).toEqual([template.id, 201]);
    }
  });
});
