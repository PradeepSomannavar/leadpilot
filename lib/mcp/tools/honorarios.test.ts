import { describe, expect, it } from "vitest";

import { crmGetProfessionalFeeContract, crmListProfessionalFeeInstallments } from "./honorarios";
import type { McpContext } from "../types";

const ORG_ID = "22222222-2222-4222-8222-222222222222";

function ctxOf(
  result: { data: unknown; error: { code?: string; message?: string } | null },
  filtersSeen: Array<{ coluna: string; valor: unknown }> = [],
): McpContext {
  const query = {
    select: () => query,
    eq: (column: string, value: unknown) => {
      filtersSeen.push({ coluna: column, valor: value });
      return query;
    },
    order: () => Promise.resolve(result),
    maybeSingle: () => Promise.resolve(result),
  };
  return {
    organizationId: ORG_ID,
    role: "agent",
    actor: { type: "ai_agent", id: "run-1", agent_id: "agent-1" },
    apiTokenId: "33333333-3333-4333-8333-333333333333",
    requestId: "44444444-4444-4444-8444-444444444444",
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    supabase: { from: () => query } as any,
  } as McpContext;
}

describe("crm_get_honorarios_contrato", () => {
  it("filtra by organizaçãthe and by the lead pedido, NEVER só by the lead", async () => {
    const filters: Array<{ coluna: string; valor: unknown }> = [];
    const contract = { id: "c1", modelo: "fixo", valor_fixo_cents: 500000 };
    const ctx = ctxOf({ data: contract, error: null }, filters);

    const result = (await crmGetProfessionalFeeContract.handler(
      { lead_id: "11111111-1111-4111-8111-111111111111" },
      ctx,
    )) as { contrato: unknown };

    expect(result.contrato).toEqual(contract);
    expect(filters).toEqual([
      { coluna: "organization_id", valor: ORG_ID },
      { coluna: "lead_id", valor: "11111111-1111-4111-8111-111111111111" },
    ]);
  });

  it("returns contrato: null when the case nãthe tem contrato — nãthe é error", async () => {
    const ctx = ctxOf({ data: null, error: null });

    const result = (await crmGetProfessionalFeeContract.handler(
      { lead_id: "11111111-1111-4111-8111-111111111111" },
      ctx,
    )) as { contrato: unknown };

    expect(result.contrato).toBeNull();
  });

  it("lançthe with the message clara when the módulo nãthe está instalado (42P01)", async () => {
    const ctx = ctxOf({ data: null, error: { code: "42P01", message: "relation does not exist" } });

    await expect(
      crmGetProfessionalFeeContract.handler(
        { lead_id: "11111111-1111-4111-8111-111111111111" },
        ctx,
      ),
    ).rejects.toThrow(/módulo de honorários não está instalado/);
  });
});

describe("crm_list_honorarios_parcelas", () => {
  it("lista the parcelas of the contrato pedido, filtrando by organizaçãthe", async () => {
    const filters: Array<{ coluna: string; valor: unknown }> = [];
    const installments = [
      { id: "p1", numero: 1, vencimento: "2026-10-01", valor_cents: 50000, status: "pendente" },
      { id: "p2", numero: 2, vencimento: "2026-11-01", valor_cents: 50000, status: "pendente" },
    ];
    const ctx = ctxOf({ data: installments, error: null }, filters);

    const result = (await crmListProfessionalFeeInstallments.handler(
      { contrato_id: "c1" },
      ctx,
    )) as { parcelas: unknown[] };

    expect(result.parcelas).toEqual(installments);
    expect(filters).toEqual([
      { coluna: "organization_id", valor: ORG_ID },
      { coluna: "contrato_id", valor: "c1" },
    ]);
  });

  it("lançthe with the message clara when the módulo nãthe está instalado (42P01)", async () => {
    const ctx = ctxOf({ data: null, error: { code: "42P01", message: "relation does not exist" } });

    await expect(
      crmListProfessionalFeeInstallments.handler({ contrato_id: "c1" }, ctx),
    ).rejects.toThrow(/módulo de honorários não está instalado/);
  });
});
