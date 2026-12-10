import { beforeEach, describe, expect, it, vi } from "vitest";

import type { HandlerCtx } from "@/lib/api/handlers/types";

vi.mock("@/app/api/v1/leads/_handler", () => ({
  createLeadHandler: vi.fn(async (_admin: unknown, _ctx: unknown, input: Record<string, unknown>) => ({
    id: "card-novo",
    ...input,
  })),
}));

import { createLeadHandler } from "@/app/api/v1/leads/_handler";

import { openAdditionalPipelineCard } from "./opens-card-additional";
import type { CloneSource } from "./clonar-for-pipeline";

const create = vi.mocked(createLeadHandler);

const handlerCtx: HandlerCtx = {
  organization_id: "org-1",
  actor: { type: "ai_agent", id: "job-1", role: "ai_operator" },
  requestId: "job-1",
};

const stage = (id: string, position: number, extra: Record<string, unknown> = {}) => ({
  id,
  pipeline_id: "pipe-destino",
  position,
  is_won: false,
  is_lost: false,
  is_archived: false,
  ...extra,
});

function admin(stages: unknown[], error: { message: string } | null = null) {
  const chain: Record<string, unknown> = {};
  chain.select = () => chain;
  chain.eq = () => chain;
  chain.order = async () => ({ data: stages, error });
  return { from: () => chain } as never;
}

const source = {
  id: "lead-con",
  pipeline_id: "pipe-origem",
  status: "open",
  title: "Maria",
  description: "interessada em carta contemplada",
  contact_id: "c1",
  value_cents: 30000000,
  currency: "BRL",
  owner_user_id: "consultor-consorcio",
  owner_agent_id: null,
  expected_close_date: "2026-12-01",
  tags: ["lance", "fgts"],
  source: "whatsapp",
  custom_fields: { valor_da_carta: 300000 },
  source_metadata: { utm_source: "anuncio" },
} as unknown as CloneSource;

describe("abreCardAdicionalNoFunil", () => {
  beforeEach(() => create.mockClear());

  it("creates card in destination pipeline and requested stage, carrying only identity", async () => {
    const r = await openAdditionalPipelineCard(
      admin([stage("e1", 1000), stage("e2", 2000)]),
      "org-1",
      handlerCtx,
      source,
      "pipe-destino",
      "e2",
    );

    expect(r.ok).toBe(true);
    const payload = create.mock.calls[0]![2] as unknown as Record<string, unknown>;
    expect(payload).toMatchObject({
      pipeline_id: "pipe-destino",
      stage_id: "e2",
      title: "Maria",
      contact_id: "c1",
      source: "whatsapp",
      source_metadata: { aberto_ao_lado_de: { lead_id: "lead-con", pipeline_id: "pipe-origem" } },
    });

    expect(payload.tags).toEqual([]);
    for (const field of ["custom_fields", "value_cents", "owner_user_id", "owner_agent_id", "description"]) {
      expect(payload).not.toHaveProperty(field);
    }

    expect(payload.source_metadata).not.toHaveProperty("utm_source");
  });

  it("no declared stage → first open stage in pipeline", async () => {
    await openAdditionalPipelineCard(
      admin([stage("ganho", 100, { is_won: true }), stage("e2", 2000), stage("e1", 1000)]),
      "org-1",
      handlerCtx,
      source,
      "pipe-destino",
      null,
    );

    expect((create.mock.calls[0]![2] as unknown as Record<string, unknown>).stage_id).toBe("e1");
  });

  it("stage from another pipeline → rejection code without creation", async () => {
    const r = await openAdditionalPipelineCard(
      admin([stage("e1", 1000)]),
      "org-1",
      handlerCtx,
      source,
      "pipe-destino",
      "etapa-de-outro-funil",
    );

    expect(r).toEqual({ ok: false, error: "stage_pipeline_mismatch" });
    expect(create).not.toHaveBeenCalled();
  });

  it("closing stage as destination → rejection", async () => {
    const r = await openAdditionalPipelineCard(
      admin([stage("perdido", 9000, { is_lost: true })]),
      "org-1",
      handlerCtx,
      source,
      "pipe-destino",
      "perdido",
    );

    expect(r).toEqual({ ok: false, error: "stage_destino_terminal" });
    expect(create).not.toHaveBeenCalled();
  });

  it("stage read failure → returns error without throwing", async () => {
    const r = await openAdditionalPipelineCard(admin([], { message: "banco fora" }), "org-1", handlerCtx, source, "pipe-destino", null);

    expect(r).toEqual({ ok: false, error: "banco fora" });
    expect(create).not.toHaveBeenCalled();
  });

  it("required-fields rules (createLeadHandler 422) reach caller unchanged", async () => {
    create.mockRejectedValueOnce(Object.assign(new Error("faltam campos"), { code: "required_fields_missing" }));

    await expect(
      openAdditionalPipelineCard(admin([stage("e1", 1000)]), "org-1", handlerCtx, source, "pipe-destino", null),
    ).rejects.toMatchObject({ code: "required_fields_missing" });
  });
});
