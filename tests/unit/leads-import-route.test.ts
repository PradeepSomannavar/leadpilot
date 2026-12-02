// @vitest-environment node


import { describe, expect, it, vi, beforeEach } from "vitest";
import { pedidoComTamanho } from "@/tests/helpers/pedido-com-tamanho";

import { ApiError } from "@/lib/api/types";
import { fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { ROLE_RANK, type AuthUser, type Role } from "@/lib/auth/types";
import { createLeadHandler } from "@/app/api/v1/leads/_handler";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/app/api/v1/leads/_handler", () => ({ createLeadHandler: vi.fn() }));

const ORG = "22222222-2222-4222-8222-222222222222";
const ANA = "11111111-1111-4111-8111-111111111111";
const PIPELINE = "33333333-3333-4333-8333-333333333333";
const STAGE = "44444444-4444-4444-8444-444444444444";

function session(role: Role) {
  const user: AuthUser = {
    id: ANA,
    email: "ana@example.com",
    full_name: "Ana",
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en" as const,
    organizations: [{ organization_id: ORG, organization_name: "Org", role: role }],
  };
  vi.mocked(requireRole).mockImplementation(async (min: Role) =>
    ROLE_RANK[role] >= ROLE_RANK[min]
      ? { ok: true, user, org: { orgId: ORG, name: "Org", role: role } }
      : { ok: false, response: fail("forbidden_role", `Requer role >= ${min}.`, 403, {}) },
  );
}


function doSupabase(existing: { id: string } | null) {
  const inserted: Record<string, unknown>[] = [];
  const from = (table: string) => {
    const elo: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "limit", "order"]) elo[m] = () => elo;
    elo.insert = (row: Record<string, unknown>) => {
      if (table === "contacts") inserted.push(row);
      return elo;
    };
    elo.single = () => Promise.resolve({ data: { id: `novo-${inserted.length}` }, error: null });
    elo.maybeSingle = () => Promise.resolve({ data: existing, error: null });
    return elo;
  };
  vi.mocked(createClient).mockResolvedValue({ from } as never);
  return { inseridos: inserted };
}

interface StagePipeline {
  id: string;
  position: number;
  pipeline_id: string;
  organization_id: string;
  is_archived: boolean;
  is_won: boolean;
  is_lost: boolean;
}


function stage(different: Partial<StagePipeline> & { id: string; position: number }): StagePipeline {
  return {
    pipeline_id: PIPELINE,
    organization_id: ORG,
    is_archived: false,
    is_won: false,
    is_lost: false,
    ...different,
  };
}

function doSupabaseWithStages(stages: StagePipeline[]) {
  const inserted: Record<string, unknown>[] = [];
  const consulted: string[] = [];
  const from = (table: string) => {
    consulted.push(table);
    const filters: [string, unknown][] = [];
    let ordenadaBy: string | null = null;
    let ceiling = Number.POSITIVE_INFINITY;
    const elo: Record<string, unknown> = {};
    for (const m of ["select", "in"]) elo[m] = () => elo;
    elo.eq = (column: string, value: unknown) => {
      filters.push([column, value]);
      return elo;
    };
    elo.order = (column: string) => {
      ordenadaBy = column;
      return elo;
    };
    elo.limit = (n: number) => {
      ceiling = n;
      return elo;
    };
    elo.insert = (row: Record<string, unknown>) => {
      if (table === "contacts") inserted.push(row);
      return elo;
    };
    elo.single = () => Promise.resolve({ data: { id: `novo-${inserted.length}` }, error: null });
    elo.maybeSingle = () => {
      if (table !== "crm_stages") return Promise.resolve({ data: null, error: null });
      const field = (row: StagePipeline, column: string) =>
        (row as unknown as Record<string, unknown>)[column];
      const restantes = stages.filter((row) =>
        filters.every(([column, value]) => field(row, column) === value),
      );
      const column = ordenadaBy;
      if (column) restantes.sort((a, b) => Number(field(a, column)) - Number(field(b, column)));
      const chosen = restantes.slice(0, ceiling)[0];
      return Promise.resolve({ data: chosen ? { id: chosen.id } : null, error: null });
    };
    return elo;
  };
  vi.mocked(createClient).mockResolvedValue({ from } as never);
  return { inseridos: inserted, consultadas: consulted };
}

function order(csv: string, fields: Record<string, string | null> = {}) {
  const B = "----deskcommTesteDeImportacao";
  const part = (name: string, value: string, file?: string) =>
    `--${B}\r\nContent-Disposition: form-data; name="${name}"` +
    (file ? `; filename="${file}"\r\nContent-Type: text/csv` : "") +
    `\r\n\r\n${value}\r\n`;

  let body = part("file", csv, "leads.csv");
  const pipeline = fields.pipeline_id === null ? null : (fields.pipeline_id ?? PIPELINE);
  const stage = fields.stage_id === null ? null : (fields.stage_id ?? STAGE);
  if (pipeline !== null) body += part("pipeline_id", pipeline);
  if (stage !== null) body += part("stage_id", stage);
  body += `--${B}--\r\n`;

  return pedidoComTamanho("http://x/api/v1/leads/import", {
    method: "POST",
    headers: { "content-type": `multipart/form-data; boundary=${B}` },
    body: body,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  session("agent");
  vi.mocked(createLeadHandler).mockResolvedValue({ id: "lead" } as never);
});

describe("POST /api/v1/leads/import", () => {
  it("creates one business per line, with the ORG of the session", async () => {
    doSupabase(null);
    const { POST } = await import("@/app/api/v1/leads/import/route");

    const response = await POST(await order("nome,valor\nAna,100\nBruno,200"));

    expect(response.status).toBe(200);
    expect(vi.mocked(createLeadHandler)).toHaveBeenCalledTimes(2);
    for (const [, ctx] of vi.mocked(createLeadHandler).mock.calls) {
      expect((ctx as { organization_id: string }).organization_id).toBe(ORG);
    }
  });



  it("marks each line as coming from the spreadsheet", async () => {
    doSupabase(null);
    const { POST } = await import("@/app/api/v1/leads/import/route");

    await POST(await order("nome,valor\nAna,100"));

    expect(vi.mocked(createLeadHandler).mock.calls[0]![2]).toMatchObject({ via_planilha: true });
  });

  it("does not decide the currency: leaves it to the organization", async () => {
    doSupabase(null);
    const { POST } = await import("@/app/api/v1/leads/import/route");

    await POST(await order("nome,valor\nAna,100"));

    const [, , input] = vi.mocked(createLeadHandler).mock.calls[0]!;
    expect(input).not.toHaveProperty("currency");
  });

  it("a bad line doesn't take down the others — and the reason comes back with the line number", async () => {
    doSupabase(null);
    const { POST } = await import("@/app/api/v1/leads/import/route");

    const response = await POST(await order("nome,valor\nAna,100\nBruno,doze mil\nCarla,300"));
    const body = (await response.json()) as { data: { criados: number; erros: { linha: number }[] } };

    expect(body.data.criados).toBe(2);
    expect(body.data.erros.map((e) => e.linha)).toEqual([3]);
  });

  it("one STAGE from another organization knocks down the entire import, and soon", async () => {


    doSupabase(null);
    vi.mocked(createLeadHandler).mockRejectedValue(
      new ApiError(404, "not_found", undefined, "rid", "Stage not found."),
    );
    const { POST } = await import("@/app/api/v1/leads/import/route");

    const response = await POST(await order("nome\nAna\nBruno\nCarla"));

    expect(response.status).toBe(404);
    expect(vi.mocked(createLeadHandler)).toHaveBeenCalledTimes(1);
  });

  it("the same telephone number on three lines becomes ONE contact", async () => {
    const spy = doSupabase(null);
    const { POST } = await import("@/app/api/v1/leads/import/route");

    await POST(
      await order(
        "nome,telefone\nAna,11988887777\nAna (2),(11) 98888-7777\nAna (3),+5511988887777",
      ),
    );

    expect(spy.inseridos).toHaveLength(1);
  });

  it("contact that already exists is REUSED, not duplicated", async () => {
    const spy = doSupabase({ id: "contato-existente" });
    const { POST } = await import("@/app/api/v1/leads/import/route");

    await POST(await order("nome,telefone\nAna,11988887777"));

    expect(spy.inseridos).toHaveLength(0);
    expect(vi.mocked(createLeadHandler).mock.calls[0]![2]).toMatchObject({
      contact_id: "contato-existente",
    });
  });

  it("audits the GESTO, not just the 300 loose lead.created", async () => {
    doSupabase(null);
    const { POST } = await import("@/app/api/v1/leads/import/route");

    await POST(await order("nome\nAna\nBruno"));

    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "lead.imported",
        organizationId: ORG,
        metadata: expect.objectContaining({ criados: 2 }),
      }),
    );
  });

  it("no funnel chosen, 422 before reading file", async () => {
    doSupabase(null);
    const { POST } = await import("@/app/api/v1/leads/import/route");
    const response = await POST(await order("nome\nAna", { pipeline_id: null, stage_id: null }));
    expect(response.status).toBe(422);
    expect(vi.mocked(createLeadHandler)).not.toHaveBeenCalled();
  });

  it("spreadsheet without a column that names the business is rejected with 422", async () => {
    doSupabase(null);
    const { POST } = await import("@/app/api/v1/leads/import/route");
    const response = await POST(await order("valor,origem\n100,site"));
    expect(response.status).toBe(422);
    expect(vi.mocked(createLeadHandler)).not.toHaveBeenCalled();
  });

  it("without stage_id in the form (the REAL path of ImportarLeads.tsx) enters the first stage of the funnel", async () => {
    doSupabaseWithStages([stage({ id: STAGE, position: 1000 })]);
    const { POST } = await import("@/app/api/v1/leads/import/route");

    const response = await POST(await order("nome\nAna", { stage_id: null }));

    expect(response.status).toBe(200);
    expect(vi.mocked(createLeadHandler)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(createLeadHandler).mock.calls[0]![2]).toMatchObject({
      pipeline_id: PIPELINE,
      stage_id: STAGE,
    });
  });

  it("without stage_id and without OPEN stage in the funnel, 422 — and 422 is the fallback one, not the old guard one", async () => {
    const spy = doSupabaseWithStages([stage({ id: "so-ganho", position: 500, is_won: true })]);
    const { POST } = await import("@/app/api/v1/leads/import/route");

    const response = await POST(await order("nome\nAna", { stage_id: null }));
    const body = (await response.json()) as { error: { message: string } };

    expect(response.status).toBe(422);
    expect(spy.consultadas).toContain("crm_stages");
    expect(body.error.message).toBe("This pipeline has no open stages.");
    expect(vi.mocked(createLeadHandler)).not.toHaveBeenCalled();
  });

  it("step from ANOTHER ORGANIZATION with lower position is not chosen", async () => {
    doSupabaseWithStages([
      stage({
        id: "de-outra-org",
        position: 100,
        organization_id: "99999999-9999-4999-8999-999999999999",
      }),
      stage({ id: STAGE, position: 1000 }),
    ]);
    const { POST } = await import("@/app/api/v1/leads/import/route");

    const response = await POST(await order("nome\nAna", { stage_id: null }));

    expect(response.status).toBe(200);
    expect(vi.mocked(createLeadHandler).mock.calls[0]![2]).toMatchObject({ stage_id: STAGE });
  });

  it("GAIN step with lower position is not chosen — the spreadsheet is not sold", async () => {
    doSupabaseWithStages([
      stage({ id: "pago", position: 500, is_won: true }),
      stage({ id: STAGE, position: 1000 }),
    ]);
    const { POST } = await import("@/app/api/v1/leads/import/route");

    const response = await POST(await order("nome\nAna", { stage_id: null }));

    expect(response.status).toBe(200);
    expect(vi.mocked(createLeadHandler).mock.calls[0]![2]).toMatchObject({ stage_id: STAGE });
  });

  it("LOSS step with smaller position is not chosen — the spreadsheet is not born lost", async () => {


    doSupabaseWithStages([
      stage({ id: "cancelado", position: 500, is_lost: true }),
      stage({ id: STAGE, position: 1000 }),
    ]);
    const { POST } = await import("@/app/api/v1/leads/import/route");

    const response = await POST(await order("nome\nAna", { stage_id: null }));

    expect(response.status).toBe(200);
    expect(vi.mocked(createLeadHandler).mock.calls[0]![2]).toMatchObject({ stage_id: STAGE });
  });

  it("viewer doesn't matter", async () => {
    session("viewer");
    doSupabase(null);
    const { POST } = await import("@/app/api/v1/leads/import/route");
    const response = await POST(await order("nome\nAna"));
    expect(response.status).toBe(403);
  });
});


vi.mock("@/lib/impersonate/support", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/impersonate/support")>(),
  requireSupportWrite: vi.fn(async () => null),
  authenticatedSessionId: vi.fn(async () => "f2200000-0000-4000-8000-000000000099"),
}));
