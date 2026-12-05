// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { ApiError } from "@/lib/api/types";

type Row = Record<string, unknown>;
interface Result {
  data: unknown;
  error: { message: string; code?: string } | null;
}

const h = vi.hoisted(() => {
  const state = {
    db: {} as Record<string, Row[]>,
    auditados: [] as { action: string; metadata?: unknown }[],
    gravacoesNoCard: [] as { leadId: string; patch: unknown }[],

    funil: null as unknown,
    erroProfundo: null as { message: string; code?: string } | null,
    erroNaGravacao: null as Error | null,
  };
  return state;
});

const ORG = "9a0b7e00-0000-4000-8000-000000000001";
const LEAD = "c2b0b7e0-0000-4000-8000-000000000003";
const PID = "f4b0b7e0-0000-4000-8000-000000000005";

const VALUE_PERSONAL = "LOCALIZADOR-SECRETO-DO-PASSAGEIRO";

const PIPELINE = {
  fields: [
    { key: "localizador", label: "Localizador", type: "text" },
    { key: "destino", label: "Destino", type: "text" },
  ],
};


function customerFalse() {
  function query(table: string) {
    const filters: ((l: Row) => boolean)[] = [];
    let op: "select" | "update" = "select";
    let patch: Row | null = null;
    const rows = () => (h.db[table] ?? []).filter((l) => filters.every((f) => f(l)));
    const executes = (): Result => {
      if (h.erroProfundo) return { data: null, error: h.erroProfundo };
      if (op === "update" && patch) {
        const target = rows();
        for (const l of target) Object.assign(l, patch);
        return { data: target.map((l) => ({ id: l.id })), error: null };
      }
      return { data: rows(), error: null };
    };
    const b = {
      select: () => b,
      order: () => b,
      limit: () => b,
      eq: (column: string, value: unknown) => {
        filters.push((l) => l[column] === value);
        return b;
      },
      gt: (column: string, value: unknown) => {
        filters.push((l) => String(l[column]) > String(value));
        return b;
      },
      lt: (column: string, value: unknown) => {
        filters.push((l) => String(l[column]) < String(value));
        return b;
      },
      update: (p: Row) => {
        op = "update";
        patch = p;
        return b;
      },
      maybeSingle: async (): Promise<Result> => {
        const r = executes();
        const arr = Array.isArray(r.data) ? r.data : r.data ? [r.data] : [];
        return { data: arr[0] ?? null, error: r.error };
      },
      single: async (): Promise<Result> => {
        const r = executes();
        const arr = Array.isArray(r.data) ? r.data : r.data ? [r.data] : [];
        return { data: arr[0] ?? null, error: r.error };
      },
      then: (ok: (r: Result) => unknown) => Promise.resolve(executes()).then(ok),
    };
    return b;
  }
  return { from: (table: string) => query(table) };
}

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => customerFalse() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/auth/require-role", () => ({
  requireRole: async () => ({
    ok: true,
    org: { orgId: ORG },
    user: { id: "u1", idioma: "pt-BR" },
  }),
}));
vi.mock("@/lib/audit", () => ({
  audit: async (e: { action: string; metadata?: unknown }) => {
    h.auditados.push({ action: e.action, metadata: e.metadata });
  },
}));
vi.mock("@/lib/leads/campos-exigidos", () => ({ pipelineSettings: async () => h.funil }));
vi.mock("@/app/api/v1/leads/_handler", () => ({
  updateLeadHandler: async (db: unknown, ctxLocal: unknown, leadId: string, patch: unknown) => {
    if (h.erroNaGravacao) throw h.erroNaGravacao;
    h.gravacoesNoCard.push({ leadId, patch });
    return { id: leadId };
  },
}));

import { GET } from "@/app/api/v1/leads/[id]/field-proposals/route";
import { POST } from "@/app/api/v1/leads/[id]/field-proposals/[pid]/route";
import { checkExtractedField } from "@/lib/leads/proposta-de-campos-por-documento";

function ctx(id = LEAD, pid = PID) {
  return { params: Promise.resolve({ id, pid }) };
}

function proposal(over: Row = {}): Row {
  return {
    id: PID,
    organization_id: ORG,
    lead_id: LEAD,
    campo: "localizador",
    valor_proposto: VALUE_PERSONAL,
    valor_anterior: null,
    trecho: `Localizador: ${VALUE_PERSONAL}`,
    status: "pending",
    attachment_id: null,
    proposed_at: "2026-10-20T10:00:00.000Z",
    expires_at: new Date(Date.now() + 3 * 24 * 3600_000).toISOString(),
    decided_at: null,
    ...over,
  };
}

function request(body?: unknown) {
  return new NextRequest("http://localhost/api/v1/leads/x/field-proposals", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: body === undefined ? null : JSON.stringify(body),
  });
}

beforeEach(() => {
  h.db = {
    crm_leads: [{ id: LEAD, organization_id: ORG, pipeline_id: "p1", custom_fields: {} }],
    lead_field_proposals: [],
  };
  h.auditados = [];
  h.gravacoesNoCard = [];
  h.funil = PIPELINE;
  h.erroProfundo = null;
  h.erroNaGravacao = null;
});

describe("the confirmation retains the number that the review showed", () => {
  it.each([
    { tipo: "number", documento: "1,234", esperado: 1.234 },
    { tipo: "number", documento: "1.234,567", esperado: 1234.567 },
    { tipo: "currency", documento: "-1,234", esperado: -1.234 },
    { tipo: "number", documento: "1234.56", esperado: 1234.56 },
  ] as const)("$type: $document does not change scale when saving", async ({ tipo: type, documento: document, esperado: expected }) => {
    const field = { key: "medida", label: "Medida", type: type };


    const reading = checkExtractedField(field, document);
    expect(reading).toEqual({ ok: true, valor: expected });
    if (!reading.ok) return;
    h.funil = { fields: [field] };
    h.db.lead_field_proposals = [proposal({ campo: field.key, valor_proposto: reading.valor })];

    const r = await POST(request({ decision: "accept" }), ctx());

    expect(r.status).toBe(200);
    expect(h.gravacoesNoCard).toEqual([
      { leadId: LEAD, patch: { custom_fields: { medida: expected } } },
    ]);
    expect((await r.json()).data.valor).toBe(expected);
  });

  it("Typed correction continues to be read as form text", async () => {
    h.funil = { fields: [{ key: "medida", label: "Medida", type: "number" }] };
    h.db.lead_field_proposals = [proposal({ campo: "medida", valor_proposto: 1.234 })];

    const r = await POST(request({ decision: "accept", valor: "9,876" }), ctx());

    expect(r.status).toBe(200);
    expect(h.gravacoesNoCard).toEqual([
      { leadId: LEAD, patch: { custom_fields: { medida: 9.876 } } },
    ]);
  });

  it("number already typed remains subject to the current funnel pattern", async () => {
    h.funil = { fields: [{ key: "medida", label: "Medida", type: "number", padrao: "^[0-9]+$" }] };
    h.db.lead_field_proposals = [proposal({ campo: "medida", valor_proposto: 1.234 })];

    const r = await POST(request({ decision: "accept" }), ctx());

    expect(r.status).toBe(422);
    expect(h.gravacoesNoCard).toHaveLength(0);
    expect(h.db.lead_field_proposals[0]!.status).toBe("pending");
  });
});



describe("GET from queue: expired proposal is NOT eligible (#3316)", () => {
  it("⭐ the loser disappears from the queue and the living one remains — the filter belongs to the bank", async () => {
    h.db.lead_field_proposals = [
      proposal({ id: "vencida", campo: "localizador", expires_at: "2020-01-01T00:00:00.000Z" }),
      proposal({
        id: "viva",
        campo: "destino",
        valor_proposto: "Maceió",
        expires_at: new Date(Date.now() + 24 * 3600_000).toISOString(),
      }),
    ];

    const r = await GET(request() as never, { params: Promise.resolve({ id: LEAD }) });
    const body = (await r.json()) as { data: { propostas: { id: string }[] } };

    expect(r.status).toBe(200);
    expect(body.data.propostas.map((p) => p.id)).toEqual(["viva"]);
  });

  it("the deadline (`expires_at` = now) also doesn’t pass — the deadline is `<=`", async () => {


    h.db.lead_field_proposals = [
      proposal({ id: "no-limite", expires_at: new Date(Date.now() - 1000).toISOString() }),
    ];

    const r = await GET(request() as never, { params: Promise.resolve({ id: LEAD }) });
    const body = (await r.json()) as { data: { propostas: unknown[] } };
    expect(body.data.propostas).toHaveLength(0);
  });
});



describe("POST of the decision: expiration is valid BEFORE any recording (#3316)", () => {
  it("⭐ won: 409, closed as `expired` and the card is NOT played", async () => {
    h.db.lead_field_proposals = [
      proposal({ expires_at: "2020-01-01T00:00:00.000Z" }),
    ];

    const r = await POST(request({ decision: "accept" }), ctx());
    const body = (await r.json()) as { error: { code: string; message: string } };

    expect(r.status).toBe(409);
    expect(body.error.code).toBe("proposal_expired");
    expect(body.error.message).toContain("This suggestion expired due to its deadline.");

    expect(h.db.lead_field_proposals[0]!.status).toBe("expired");


    expect(h.gravacoesNoCard).toHaveLength(0);
  });

  it("won't even be DISCARDED: the 409 is the same, and nothing is decided in the name of whoever clicked", async () => {
    h.db.lead_field_proposals = [proposal({ expires_at: "2020-01-01T00:00:00.000Z" })];

    const r = await POST(request({ decision: "dismiss" }), ctx());

    expect(r.status).toBe(409);
    expect(h.db.lead_field_proposals[0]!.status).toBe("expired");
  });

  it("live and pending: accepts, writes through the edit port and returns 200", async () => {
    h.db.lead_field_proposals = [proposal()];

    const r = await POST(request({ decision: "accept" }), ctx());

    expect(r.status).toBe(200);
    expect(h.gravacoesNoCard).toEqual([
      { leadId: LEAD, patch: { custom_fields: { localizador: VALUE_PERSONAL } } },
    ]);
    expect(h.db.lead_field_proposals[0]!.status).toBe("accepted");
  });
});

describe("failure to save the card keeps the proposal pending and the API protocol", () => {
  it("unexpected error returns generic JSON 500 without copying personal content", async () => {
    h.db.lead_field_proposals = [proposal()];
    h.erroNaGravacao = new Error(`Falha inesperada com ${VALUE_PERSONAL}`);

    const r = await POST(request({ decision: "accept" }), ctx());
    const body = await r.json();

    expect(r.status).toBe(500);
    expect(r.headers.get("content-type")).toContain("application/json");
    expect(r.headers.get("x-request-id")).toBeTruthy();
    expect(body).toEqual({
      error: { code: "internal_error", message: "It wasn't possible to save the data." },
    });
    expect(JSON.stringify(body)).not.toContain(VALUE_PERSONAL);
    expect(h.db.lead_field_proposals[0]).toMatchObject({
      status: "pending", decided_at: null, decided_by_user_id: null,
    });
    expect(h.auditados).toHaveLength(0);
  });

  it("ApiError preserves the expected code, message and status", async () => {
    h.db.lead_field_proposals = [proposal()];
    h.erroNaGravacao = new ApiError(
      422, "custom_field_pattern_mismatch", undefined, "pedido-da-prova", "Valor fora do padrão.",
    );

    const r = await POST(request({ decision: "accept" }), ctx());

    expect(r.status).toBe(422);
    expect(await r.json()).toEqual({
      error: { code: "custom_field_pattern_mismatch", message: "Valor fora do padrão." },
    });
    expect(h.db.lead_field_proposals[0]).toMatchObject({
      status: "pending", decided_at: null, decided_by_user_id: null,
    });
    expect(h.auditados).toHaveLength(0);
  });
});



describe("decision audit does NOT copy personal content (#3316)", () => {
  it("⭐ `lead.field_confirmed` without the value recorded — neither in the root nor nested", async () => {
    h.db.lead_field_proposals = [proposal()];

    const r = await POST(request({ decision: "accept" }), ctx());
    expect(r.status).toBe(200);

    const event = h.auditados.find((a) => a.action === "lead.field_confirmed");
    expect(event).toBeDefined();

    const serializado = JSON.stringify(event?.metadata ?? {});
    expect(serializado).not.toContain(VALUE_PERSONAL);
    expect(serializado).not.toContain("valor_gravado");


    expect(event?.metadata).toMatchObject({
      proposal_id: PID,
      campo: "localizador",
      origem: "documento",
      corrigido_pela_pessoa: false,
    });
  });

  it("⭐ `lead.field_rejected` without the amount refused and without the free reason", async () => {
    h.db.lead_field_proposals = [proposal()];

    const r = await POST(


      request({ decision: "dismiss", motivo: `leu errado: ${VALUE_PERSONAL}` }),
      ctx(),
    );
    expect(r.status).toBe(200);

    const event = h.auditados.find((a) => a.action === "lead.field_rejected");
    const serializado = JSON.stringify(event?.metadata ?? {});
    expect(serializado).not.toContain(VALUE_PERSONAL);
    expect(serializado).not.toContain("valor_recusado");
    expect(event?.metadata).toMatchObject({
      proposal_id: PID,
      campo: "localizador",
      origem: "documento",
      tem_motivo: true,
    });


    expect(h.db.lead_field_proposals[0]!.motivo_recusa).toContain(VALUE_PERSONAL);
  });

  it("expiration also only audits metadata (reason: deadline)", async () => {
    h.db.lead_field_proposals = [proposal({ expires_at: "2020-01-01T00:00:00.000Z" })];

    await POST(request({ decision: "accept" }), ctx());

    const event = h.auditados.find((a) => a.action === "lead.field_rejected");
    expect(JSON.stringify(event?.metadata ?? {})).not.toContain(VALUE_PERSONAL);
    expect(event?.metadata).toMatchObject({ motivo: "prazo", origem: "documento" });
    expect(event?.metadata).toHaveProperty("proposal_id", PID);
  });
});
