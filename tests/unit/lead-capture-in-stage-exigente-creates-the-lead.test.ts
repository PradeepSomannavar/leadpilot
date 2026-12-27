// @vitest-environment node













import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PIPELINE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const STAGE = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const h = vi.hoisted(() => ({
  registrar: vi.fn(async () => undefined),
  leadsInseridos: [] as Record<string, unknown>[],
}));

const SOURCE = {
  id: "fonte-1",
  name: "Formulário do site",
  organization_id: ORG,
  secret_encrypted: null,
  default_pipeline_id: PIPELINE,
  default_stage_id: STAGE,
  field_map: {},
  redirect_to: null,
  is_active: true,
};


function chain(table: string): unknown {
  const result = { data: table === "webhook_sources" ? SOURCE : null, error: null };
  const proxy: unknown = new Proxy(() => undefined, {
    get(target, prop) {
      if (prop === "then") return (ok: (v: unknown) => unknown) => ok(result);
      return () => proxy;
    },
  });
  return proxy;
}


function supabaseDoHandler(): unknown {
  const from = (table: string) => {
    const q: Record<string, unknown> = {};
    const same = () => q;
    for (const name of ["select", "eq", "neq", "is", "order", "limit"]) q[name] = same;
    q.insert = (row: Record<string, unknown>) => {
      if (table === "crm_leads") h.leadsInseridos.push(row);
      return q;
    };
    q.maybeSingle = async () => {
      if (table === "crm_stages") return { data: { id: STAGE, pipeline_id: PIPELINE, organization_id: ORG }, error: null };
      if (table === "crm_pipelines") {
        return {
          data: {
            settings: {
              fields: [
                {
                  key: "concorrente",
                  label: "Concorrente",
                  type: "text",
                  obrigatorio_em: { etapas: [STAGE] },

                  padrao: "^[A-Z]+$",
                },
              ],
            },
          },
          error: null,
        };
      }
      if (table === "organizations") return { data: { currency: "BRL" }, error: null };
      return { data: null, error: null };
    };
    q.single = async () => ({ data: { ...h.leadsInseridos.at(-1), id: "lead-novo" }, error: null });
    q.then = (ok: (v: unknown) => void) => ok({ data: null, error: null });
    return q;
  };
  return { from };
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: (t: string) => chain(t), rpc: async () => ({ data: null, error: null }) }),
}));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: async () => ({ allowed: true }) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/customer-service/source", () => ({ observeServiceOrigin: async () => "humano" }));
vi.mock("@/lib/dev/kick-local-pipeline", () => ({ kickLocalPipeline: async () => undefined }));
vi.mock("@/lib/webhooks/lead-capture", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  recordLeadCapture: h.registrar,
}));

vi.mock("@/app/api/v1/leads/_handler", async (original) => {
  const real = await original<{ createLeadHandler: (...a: unknown[]) => unknown }>();
  return {
    ...real,
    createLeadHandler: (sb: unknown, ...rest: unknown[]) => real.createLeadHandler(supabaseDoHandler(), ...rest),
  };
});

import { POST } from "@/app/api/v1/webhooks/in/[token]/route";

beforeEach(() => {
  h.registrar.mockClear();
  h.leadsInseridos.length = 0;
});

describe("capture webhook in a stage that requires field", () => {
  it("the form without the field creates the deal as before", async () => {
    const req = new NextRequest("http://localhost/api/v1/webhooks/in/token-da-fonte-0001", {
      method: "POST",
      body: JSON.stringify({ nome: "Dora", email: "dora@example.com" }),
      headers: { "content-type": "application/json" },
    });

    const response = await POST(req, { params: Promise.resolve({ token: "token-da-fonte-0001" }) });

    expect(h.registrar).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ outcome: "recusado" }),
    );
    expect(response.status).toBe(200);
    expect(h.leadsInseridos, "o negócio não nasceu").toHaveLength(1);
    expect(h.leadsInseridos[0]).toMatchObject({ pipeline_id: PIPELINE, stage_id: STAGE });
  });

  it("⭐ the card is STAMPED with the source that created it (#2316, migration 0683)", async () => {
    const req = new NextRequest("http://localhost/api/v1/webhooks/in/token-da-fonte-0001", {
      method: "POST",
      body: JSON.stringify({ nome: "Dora", email: "dora@example.com" }),
      headers: { "content-type": "application/json" },
    });

    await POST(req, { params: Promise.resolve({ token: "token-da-fonte-0001" }) });

    expect(h.leadsInseridos[0]).toMatchObject({ webhook_source_id: "fonte-1" });
  });
});

describe("capture webhook with value outside the field standard (#2730)", () => {
  it("the form that sends the wrong value DOES NOT lose the lead", async () => {
    const req = new NextRequest("http://localhost/api/v1/webhooks/in/token-da-fonte-0001", {
      method: "POST",
      body: JSON.stringify({ nome: "Dora", email: "dora@example.com", concorrente: "acme-ltda" }),
      headers: { "content-type": "application/json" },
    });

    const response = await POST(req, { params: Promise.resolve({ token: "token-da-fonte-0001" }) });

    expect(h.registrar).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ outcome: "recusado" }),
    );
    expect(response.status).toBe(200);
    expect(h.leadsInseridos, "o lead do formulário se perdeu").toHaveLength(1);
    expect(h.leadsInseridos[0]).toMatchObject({ custom_fields: { concorrente: "acme-ltda" } });
  });
});
