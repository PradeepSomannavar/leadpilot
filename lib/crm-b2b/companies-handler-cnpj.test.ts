import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/crm-b2b/enrich", () => ({ enrichCompanyFromBrasilApi: vi.fn() }));

import type { HandlerCtx } from "@/lib/api/handlers/types";
import { ApiError } from "@/lib/api/types";
import {
  createCompanyHandler,
  lookupCompanyCnpjHandler,
  patchCompanyHandler,
} from "@/lib/crm-b2b/companies-handler";

const ORG = "11111111-1111-4111-8111-111111111111";
const COMPANY = "22222222-2222-4222-8222-222222222222";
const ACTOR = "33333333-3333-4333-8333-333333333333";

const CTX: HandlerCtx = {
  organization_id: ORG,
  actor: { type: "user", id: ACTOR, role: "manager" },
  requestId: "req-3495",
  idioma: "en",
};

const ALPHA = "12ABC34501DE35";
const ALPHA_FORMATTED = "12.ABC.345/01DE-35";
const NUMERIC = "11222333000181";
const NUMERIC_FORMATTED = "11.222.333/0001-81";

function databaseOfCreation() {
  const insertions: Array<Record<string, unknown>> = [];
  const database = {
    from: () => ({
      select: () => {
        const query = {
          eq: () => query,
          maybeSingle: async () => ({ data: null, error: null }),
        };
        return query;
      },
      insert: (dataLocal: Record<string, unknown>) => {
        insertions.push(dataLocal);
        return {
          select: () => ({
            single: async () => ({ data: { id: COMPANY, ...dataLocal }, error: null }),
          }),
        };
      },
    }),
  };
  return { banco: database as unknown as SupabaseClient, insercoes: insertions };
}

function databaseOfPatch() {
  const updates: Array<Record<string, unknown>> = [];
  const databaseLocal = {
    from: () => ({
      update: (dataLocal2: Record<string, unknown>) => {
        updates.push(dataLocal2);
        const queryLocal = {
          eq: () => queryLocal,
          select: () => ({
            maybeSingle: async () => ({ data: { id: COMPANY, ...dataLocal2 }, error: null }),
          }),
        };
        return queryLocal;
      },
    }),
  };
  return { banco: databaseLocal as unknown as SupabaseClient, atualizacoes: updates };
}

function databaseOfQuery() {
  const queryLocal2 = {
    eq: () => queryLocal2,
    maybeSingle: async () => ({ data: null, error: null }),
  };
  return { from: () => ({ select: () => queryLocal2 }) } as unknown as SupabaseClient;
}

function failureOfValidation(errorLocal: unknown): ApiError {
  expect(errorLocal).toBeInstanceOf(ApiError);
  const api = errorLocal as ApiError;
  expect(api.status).toBe(422);
  expect(api.code).toBe("validation_failed");
  return api;
}

describe("Company registration accepts Receita alphanumeric CNPJ (#3495)", () => {
  it.each([
    ["sem máscara", ALPHA, ALPHA],
    ["com máscara", ALPHA_FORMATTED, ALPHA],
    ["em minúsculas", "12.abc.345/01de-35", ALPHA],
  ])("Creation saves alphanumeric %s in UPPERCASE", async (_case, entry, expected) => {
    const { banco: databaseLocal2, insercoes: insertionsLocal } = databaseOfCreation();
    await createCompanyHandler(databaseLocal2, CTX, ACTOR, {
      legal_name: "Empresa Alfanumérica LTDA",
      cnpj: entry,
      enrich: false,
    });
    expect(insertionsLocal).toHaveLength(1);
    expect(insertionsLocal[0]).toMatchObject({ normalized_cnpj: expected, cnpj: ALPHA_FORMATTED });
  });

  it("Creation still accepts the existing numeric CNPJ format", async () => {
    const { banco: databaseLocal3, insercoes: insertionsLocal2 } = databaseOfCreation();
    await createCompanyHandler(databaseLocal3, CTX, ACTOR, {
      legal_name: "Empresa Numérica LTDA",
      cnpj: NUMERIC_FORMATTED,
      enrich: false,
    });
    expect(insertionsLocal2[0]).toMatchObject({
      normalized_cnpj: NUMERIC,
      cnpj: NUMERIC_FORMATTED,
    });
  });

  it.each([
    ["numérico com o DV errado", "11.222.333/0001-00"],
    ["alfanumérico com o DV errado", "12ABC34501DE36"],
  ])("Creation rejects CNPJ %s with verification guidance and no write", async (_caseLocal, entryLocal) => {
    const { banco: databaseLocal4, insercoes: insertionsLocal3 } = databaseOfCreation();
    const errorLocal2 = await createCompanyHandler(databaseLocal4, CTX, ACTOR, {
      legal_name: "Empresa Errada LTDA",
      cnpj: entryLocal,
      enrich: false,
    }).catch((e: unknown) => e);
    const api = failureOfValidation(errorLocal2);
    expect(api.message).toMatch(/check the 12 positions \(digits or letters\) and the 2 check digits\./);
    expect(insertionsLocal3).toEqual([]);
  });

  it("Editing saves alphanumeric CNPJ in UPPERCASE", async () => {
    const { banco: databaseLocal5, atualizacoes: updatesLocal } = databaseOfPatch();
    await patchCompanyHandler(databaseLocal5, CTX, ACTOR, COMPANY, { cnpj: "12.abc.345/01de-35" });
    expect(updatesLocal[0]).toMatchObject({ normalized_cnpj: ALPHA, cnpj: ALPHA_FORMATTED });
  });

  it("Editing rejects an incorrect alphanumeric check digit without touching the company", async () => {
    const { banco: databaseLocal6, atualizacoes: updatesLocal2 } = databaseOfPatch();
    const errorLocal3 = await patchCompanyHandler(databaseLocal6, CTX, ACTOR, COMPANY, {
      cnpj: "12ABC34501DE36",
    }).catch((e: unknown) => e);
    failureOfValidation(errorLocal3);
    expect(updatesLocal2).toEqual([]);
  });

  it("Lookup accepts alphanumeric CNPJ and queries BrasilAPI with normalized form", async () => {
    const lookupCnpj = vi.fn(async () => ({
      ok: true as const,
      data: { cnpj: ALPHA, razao_social: "EMPRESA ALFANUMERICA LTDA" },
      raw: {},
    }));
    const result = await lookupCompanyCnpjHandler(
      databaseOfQuery(),
      CTX,
      { cnpj: "12.abc.345/01de-35" },
      { lookupCnpj },
    );
    expect(lookupCnpj).toHaveBeenCalledWith(ALPHA);
    expect(result).toMatchObject({ cnpj: ALPHA_FORMATTED, normalized_cnpj: ALPHA });
  });

  it("Lookup rejects an incorrect alphanumeric check digit without network calls", async () => {
    const lookupCnpj = vi.fn();
    const errorLocal4 = await lookupCompanyCnpjHandler(
      databaseOfQuery(),
      CTX,
      { cnpj: "12ABC34501DE36" },
      { lookupCnpj },
    ).catch((e: unknown) => e);
    failureOfValidation(errorLocal4);
    expect(lookupCnpj).not.toHaveBeenCalled();
  });
});
