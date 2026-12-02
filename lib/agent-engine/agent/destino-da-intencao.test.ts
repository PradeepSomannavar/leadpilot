import { beforeEach, describe, expect, it, vi } from "vitest";

import type { HandlerCtx } from "@/lib/api/handlers/types";
import { ApiError } from "@/lib/api/types";

vi.mock("@/lib/leads/transfere-para-o-funil", () => ({
  COLUNAS_DA_ORIGEM: "id, pipeline_id, status, contact_id",
  transfereParaOFunil: vi.fn(async () => ({ ok: true, clone: { id: "clone-1" } })),
}));

vi.mock("@/lib/leads/abre-card-adicional", () => ({
  abreCardAdicionalNoFunil: vi.fn(),
}));

import { transfereParaOFunil } from "@/lib/leads/transfere-para-o-funil";

import { TITULO_AVISO_DE_DESTINO_RECUSADO, tituloDoAvisoDeDestinoRecusado } from "./aviso-de-destino-recusado";
import { aplicaDestinoDaIntencao } from "./destino-da-intencao";

const transfer = vi.mocked(transfereParaOFunil);

const handlerCtx: HandlerCtx = {
  organization_id: "org-1",
  actor: { type: "ai_agent", id: "job-1", role: "ai_operator", agent_id: "agent-vendas" },
  requestId: "job-1",
};


function adminWith(rows: unknown[]) {
  return {
    from: () => ({
      select: () => ({
        eq: () => ({ eq: () => ({ eq: async () => ({ data: rows, error: null }) }) }),
      }),
    }),
  } as never;
}

function deal(id: string, pipeline: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    organization_id: "org-1",
    pipeline_id: pipeline,
    status: "open",
    contact_id: "c1",
    last_activity_at: "2026-10-04T12:00:00+00:00",
    created_at: "2026-10-01T12:00:00+00:00",
    title: "Deal",
    description: null,
    value_cents: null,
    currency: "BRL",
    owner_user_id: null,
    owner_agent_id: null,
    expected_close_date: null,
    tags: [],
    source: null,
    custom_fields: {},
    source_metadata: {},
    ...extra,
  };
}

function deps(admin: never, destinationPipelineId = "pipe-b", destinationStageId: string | null = "stage-b1") {
  return {
    admin,
    organizationId: "org-1",
    contactId: "c1",
    destinoPipelineId: destinationPipelineId,
    destinoStageId: destinationStageId,
    handlerCtx,
  };
}

describe("aplicaDestinoDaIntencao (#2155 — the card goes to the intent pipeline)", () => {
  beforeEach(() => transfer.mockClear());

  it("card in ENTRY pipeline with declared destination → transfers to destination pipeline", async () => {
    const r = await aplicaDestinoDaIntencao(deps(adminWith([deal("lead-1", "pipe-entrada")])));

    expect(r.status).toBe("transferido");
    expect(r.origemId).toBe("lead-1");
    expect(r.cloneId).toBe("clone-1");
    expect(transfer).toHaveBeenCalledTimes(1);

    expect(transfer.mock.calls[0]![3]).toMatchObject({ id: "lead-1", pipeline_id: "pipe-entrada" });
    expect(transfer.mock.calls[0]![4]).toBe("pipe-b");
    expect(transfer.mock.calls[0]![5]).toBe("stage-b1");

    expect(transfer.mock.calls[0]![6]).toBe("Moved to another pipeline by the intent router");
  });

  it("card ALREADY in destination pipeline → no action; idempotent on subsequent messages", async () => {
    const r = await aplicaDestinoDaIntencao(deps(adminWith([deal("lead-1", "pipe-b")])));

    expect(r.status).toBe("ja_no_destino");
    expect(transfer).not.toHaveBeenCalled();
  });

  it("destination already has ANOTHER open deal → does not duplicate the customer card", async () => {
    const r = await aplicaDestinoDaIntencao(
      deps(adminWith([deal("lead-1", "pipe-entrada"), deal("lead-2", "pipe-b")])),
    );

    expect(r.status).toBe("destino_ocupado");
    expect(transfer).not.toHaveBeenCalled();
  });

  it("no open deal → no card to move, never throws", async () => {
    const r = await aplicaDestinoDaIntencao(deps(adminWith([])));

    expect(r.status).toBe("sem_negocio");
    expect(transfer).not.toHaveBeenCalled();
  });

  it("transfer rejected (stage in another pipeline) → rejection with code, no exception", async () => {
    transfer.mockResolvedValueOnce({ ok: false, error: "stage_pipeline_mismatch" });

    const r = await aplicaDestinoDaIntencao(deps(adminWith([deal("lead-1", "pipe-entrada")])));

    expect(r.status).toBe("recusado");
    expect(r.error).toBe("stage_pipeline_mismatch");
  });

  it("no declared stage → sends null so the transfer selects the first open stage", async () => {
    await aplicaDestinoDaIntencao(
      deps(adminWith([deal("lead-1", "pipe-entrada")]), "pipe-b", null),
    );

    expect(transfer.mock.calls[0]![5]).toBeNull();
  });
});


function adminWithNotices(
  rowsLocal: unknown[],
  { jaAberto: alreadyOpen = false, locale = null }: { jaAberto?: boolean; locale?: string | null } = {},
) {
  const inserted: Record<string, unknown>[] = [];
  const from = (table: string) => {
    if (table === "organizations") {
      return {
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { locale }, error: null }) }) }),
      };
    }
    if (table !== "agent_inbox_items") {
      return {
        select: () => ({
          eq: () => ({ eq: () => ({ eq: async () => ({ data: rowsLocal, error: null }) }) }),
        }),
      };
    }
    const chain: Record<string, unknown> = {};
    const chains = () => chain;
    for (const name of ["select", "eq", "limit"]) chain[name] = chains;
    chain.maybeSingle = async () => ({ data: alreadyOpen ? { id: "aviso-aberto" } : null, error: null });
    chain.insert = (row: Record<string, unknown>) => {
      inserted.push(row);
      return { error: null };
    };
    return chain;
  };
  return { cliente: { from } as never, inseridos: inserted };
}

describe("rejected transfer opens a Central warning (#2297, path 1)", () => {
  it("rule THROWS → rejects with code, identified source and an open warning", async () => {
    transfer.mockRejectedValueOnce(
      new ApiError(422, "required_fields_missing", { faltando: [] }, "job-1", "Preencha os campos"),
    );
    const { cliente: customer, inseridos: insertedLocal } = adminWithNotices([deal("lead-1", "pipe-entrada")]);

    const r = await aplicaDestinoDaIntencao(deps(customer));

    expect(r.status).toBe("recusado");
    expect(r.error).toBe("required_fields_missing");
    expect(r.origemId).toBe("lead-1");
    expect(insertedLocal).toHaveLength(1);
    expect(insertedLocal[0]).toMatchObject({
      organization_id: "org-1",
      kind: "other",
      severity: "warn",
      ref_kind: "lead",
      ref_id: "lead-1",
      title: TITULO_AVISO_DE_DESTINO_RECUSADO,
    });
    expect(String(insertedLocal[0]!.body)).toContain("required fields");
  });

  it("non-throwing rejection ({ok:false}) opens the SAME warning", async () => {
    transfer.mockResolvedValueOnce({ ok: false, error: "origem_sem_etapa_de_perda" });
    const { cliente: customerLocal, inseridos: insertedLocal2 } = adminWithNotices([deal("lead-1", "pipe-entrada")]);

    const r = await aplicaDestinoDaIntencao(deps(customerLocal));

    expect(r.status).toBe("recusado");
    expect(insertedLocal2).toHaveLength(1);
    expect(String(insertedLocal2[0]!.body)).toContain("origem_sem_etapa_de_perda");
  });

  it("warning already open for this deal → does not stack another", async () => {
    transfer.mockResolvedValueOnce({ ok: false, error: "required_fields_missing" });
    const { cliente: customerLocal2, inseridos: insertedLocal3 } = adminWithNotices([deal("lead-1", "pipe-entrada")], {
      jaAberto: true,
    });

    const r = await aplicaDestinoDaIntencao(deps(customerLocal2));

    expect(r.status).toBe("recusado");
    expect(insertedLocal3).toHaveLength(0);
  });

  it("SUCCESSFUL transfer → no warning (control)", async () => {
    const { cliente: customerLocal3, inseridos: insertedLocal4 } = adminWithNotices([deal("lead-1", "pipe-entrada")]);

    const r = await aplicaDestinoDaIntencao(deps(customerLocal3));

    expect(r.status).toBe("transferido");
    expect(insertedLocal4).toHaveLength(0);
  });


  it("failures unrelated to the rule (e.g. `encerraDemanda` after cloning) propagate without warning", async () => {


    transfer.mockRejectedValueOnce(
      new ApiError(422, "lost_reason_invalid", undefined, "job-1", "Motivo fora da lista"),
    );
    const { cliente: customerLocal4, inseridos: insertedLocal5 } = adminWithNotices([deal("lead-1", "pipe-entrada")]);

    await expect(aplicaDestinoDaIntencao(deps(customerLocal4))).rejects.toMatchObject({ code: "lost_reason_invalid" });
    expect(insertedLocal5).toHaveLength(0);
  });
});
