import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as ClienteBrasilApi from "@/lib/brasil-api/client";
import type { BrasilApiClient, BrasilApiResult } from "@/lib/brasil-api/client";
import { mapBrasilApiToCompanyFields } from "@/lib/brasil-api/client";

vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
}));
vi.mock("@/lib/logger", () => ({
  logger: { warn: vi.fn(), info: vi.fn() },
}));
vi.mock("@/lib/brasil-api/client", async (importOriginal) => {
  const real = await importOriginal<typeof ClienteBrasilApi>();
  return { ...real, createBrasilApiClient: vi.fn() };
});

import { createBrasilApiClient } from "@/lib/brasil-api/client";
import { audit } from "@/lib/audit";
import { deleteCompanyHandler, lookupCompanyCnpjHandler } from "@/lib/crm-b2b/companies-handler";
import { enrichCompanyFromBrasilApi } from "@/lib/crm-b2b/enrich";
import type { HandlerCtx } from "@/lib/api/handlers/types";

const ORG = "11111111-1111-4111-8111-111111111111";
const COMPANY = "22222222-2222-4222-8222-222222222222";
const CNPJ_NORMALIZADO = "33547054000120";
const CNPJ_FORMATADO = "33.547.054/0001-20";

const CTX: HandlerCtx = {
  organization_id: ORG,
  actor: { type: "user", id: "u-1", role: "manager" },
  requestId: "req-test",
  idioma: "en",
};

function databaseOfReading(data: unknown, error: unknown = null) {
  const reading = {
    eq: () => reading,
    maybeSingle: async () => ({ data, error }),
  };
  return { from: () => ({ select: () => reading }) };
}


function databaseOfEnrich(row: unknown, updates: Record<string, unknown>[]) {
  const reading = {
    eq: () => reading,
    maybeSingle: async () => ({ data: row, error: null }),
  };
  const from = (table: string) => {
    if (table !== "companies") throw new Error(`tabela inesperada: ${table}`);
    const write = {
      eq: () => write,
    };
    return {
      select: () => reading,
      update: (values: Record<string, unknown>) => {
        updates.push(values);
        return write;
      },
    };
  };
  return { from } as never;
}

describe("enrichment preserves the CNPJ mask (#5)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("failure keeps the CNPJ FORMATTED and the digit remains in normalized_cnpj", async () => {
    vi.mocked(createBrasilApiClient as () => Pick<BrasilApiClient, "lookupCnpj">).mockReturnValue({
      lookupCnpj: async () => ({
        ok: false,
        code: "upstream_error",
        message: "BrasilAPI respondeu 403.",
        status: 403,
      }),
    });

    const updates: Record<string, unknown>[] = [];
    const database = databaseOfEnrich(
      {
        id: COMPANY,
        cnpj: CNPJ_FORMATADO,
        normalized_cnpj: CNPJ_NORMALIZADO,
        enrichment_status: "pending",
      },
      updates,
    );

    const r = await enrichCompanyFromBrasilApi(database, {
      organizationId: ORG,
      companyId: COMPANY,
    });
    expect(r.status).toBe("failed");

    const failure = updates.find((u) => u.enrichment_status === "failed");
    expect(failure?.cnpj).toBe(CNPJ_FORMATADO);
    expect(failure?.normalized_cnpj).toBe(CNPJ_NORMALIZADO);
  });

  it("Successfully saves the formatted CNPJ", async () => {
    vi.mocked(createBrasilApiClient as () => Pick<BrasilApiClient, "lookupCnpj">).mockReturnValue({
      lookupCnpj: async () => ({
        ok: true,
        data: { razao_social: "ACME LTDA", cnpj: CNPJ_NORMALIZADO },
        raw: { razao_social: "ACME LTDA" },
      }),
    });

    const updates: Record<string, unknown>[] = [];
    const database = databaseOfEnrich(
      {
        id: COMPANY,
        cnpj: CNPJ_FORMATADO,
        normalized_cnpj: CNPJ_NORMALIZADO,
        enrichment_status: "pending",
      },
      updates,
    );

    const r = await enrichCompanyFromBrasilApi(database, {
      organizationId: ORG,
      companyId: COMPANY,
    });
    expect(r.status).toBe("completed");

    const okUpdate = updates.find((u) => u.enrichment_status === "completed");
    expect(okUpdate?.cnpj).toBe(CNPJ_FORMATADO);
    expect(okUpdate?.normalized_cnpj).toBe(CNPJ_NORMALIZADO);
  });
});

describe("CNPJ lookup before creation", () => {
  it("returns public fields without saving and marks duplicate registration", async () => {
    const lookupCnpj = vi.fn(async (): Promise<BrasilApiResult> => ({
      ok: true,
      data: {
        razao_social: "ACME LTDA",
        nome_fantasia: "Acme",
        municipio: "Fortaleza",
        uf: "CE",
      },
      raw: {},
    }));


    const database = databaseOfReading({ id: COMPANY });
    const r = await lookupCompanyCnpjHandler(
      database as never,
      CTX,
      { cnpj: CNPJ_FORMATADO },
      { lookupCnpj },
    );

    expect(lookupCnpj).toHaveBeenCalledWith(CNPJ_NORMALIZADO);
    expect(r.cnpj).toBe(CNPJ_FORMATADO);
    expect(r.normalized_cnpj).toBe(CNPJ_NORMALIZADO);
    expect(r.already_registered).toBe(true);
    expect(r.fields.legal_name).toBe("ACME LTDA");
    expect(r.fields.city).toBe("Fortaleza");

    expect(databaseOfReading({ id: COMPANY }).from).toBeDefined();
  });

  it("mark already_registered = false when the CNPJ is new", async () => {
    const lookupCnpj = vi.fn(async (): Promise<BrasilApiResult> => ({
      ok: true,
      data: { razao_social: "ACME LTDA" },
      raw: {},
    }));
    const r = await lookupCompanyCnpjHandler(
      databaseOfReading(null) as never,
      CTX,
      { cnpj: CNPJ_NORMALIZADO },
      { lookupCnpj },
    );
    expect(r.already_registered).toBe(false);
  });

  it("403 from BrasilAPI becomes 502 with retry tip (distinguishable feedback)", async () => {
    const lookupCnpj = vi.fn(async (): Promise<BrasilApiResult> => ({
      ok: false,
      code: "upstream_error",
      message: "BrasilAPI respondeu 403.",
      status: 403,
    }));
    await expect(
      lookupCompanyCnpjHandler(
        databaseOfReading(null) as never,
        CTX,
        { cnpj: CNPJ_FORMATADO },
        { lookupCnpj },
      ),
    ).rejects.toMatchObject({
      status: 502,
      details: expect.objectContaining({ dica: expect.stringContaining("403") }),
    });
  });

  it("429 from BrasilAPI also gets a tip, and the tip does not promise a cause", async () => {
    const lookupCnpj = vi.fn(async (): Promise<BrasilApiResult> => ({
      ok: false,
      code: "upstream_error",
      message: "BrasilAPI respondeu 429.",
      status: 429,
    }));
    const failure = await lookupCompanyCnpjHandler(
      databaseOfReading(null) as never,
      CTX,
      { cnpj: CNPJ_FORMATADO },
      { lookupCnpj },
    ).catch((e: unknown) => e);
    expect(failure).toMatchObject({
      status: 502,
      details: expect.objectContaining({ dica: expect.stringContaining("HTTP 429") }),
    });
    expect((failure as { details: { dica: string } }).details.dica).not.toMatch(/tempor/i);
  });

  it("Invalid CNPJ is rejected without calling the network", async () => {
    const lookupCnpj = vi.fn();
    await expect(
      lookupCompanyCnpjHandler(databaseOfReading(null) as never, CTX, { cnpj: "123" }, { lookupCnpj }),
    ).rejects.toMatchObject({ status: 422 });
    expect(lookupCnpj).not.toHaveBeenCalled();
  });
});

function databaseOfExclusao(opts: { vinculos: number; erroDoDelete?: unknown }) {
  const deletes: string[] = [];
  const database = {
    from: (table: string) => {
      if (table === "company_people") {
        const count = {
          eq: () => count,
          then: (resolve: (v: unknown) => unknown) =>
            resolve({ count: opts.vinculos, error: null }),
        };
        return { select: () => count };
      }
      if (table !== "companies") throw new Error(`tabela inesperada: ${table}`);
      const reading = {
        eq: () => reading,
        maybeSingle: async () => ({
          data: { id: COMPANY, trade_name: "Acme", legal_name: "ACME LTDA" },
          error: null,
        }),
      };
      return {
        select: () => reading,
        delete: () => {
          deletes.push(table);
          return { eq: () => ({ eq: async () => ({ error: opts.erroDoDelete ?? null }) }) };
        },
      };
    },
  };
  return { banco: database as never, deletes };
}

describe("secure company deletion", () => {
  beforeEach(() => vi.clearAllMocks());

  it("deletes, adds audit and returns what was removed", async () => {
    const { banco: database, deletes } = databaseOfExclusao({ vinculos: 0 });
    const r = await deleteCompanyHandler(database, CTX, "u-1", COMPANY);
    expect(r.deleted).toBe(true);
    expect(r.legal_name).toBe("ACME LTDA");
    expect(deletes).toEqual(["companies"]);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "companies.deleted", resourceId: COMPANY }),
    );
  });

  it("404 when the company does not exist", async () => {
    await expect(
      deleteCompanyHandler(databaseOfReading(null) as never, CTX, "u-1", COMPANY),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("409 with count when people are linked — and DELETE is not called", async () => {
    const { banco: database, deletes } = databaseOfExclusao({ vinculos: 2 });
    await expect(deleteCompanyHandler(database, CTX, "u-1", COMPANY)).rejects.toMatchObject({
      status: 409,
      code: "conflict",
      message: expect.stringContaining("2 person(s) linked"),
    });
    expect(deletes).toEqual([]);
    expect(audit).not.toHaveBeenCalled();
  });

  it("409 when an FK without cascade refuses (23503) — network", async () => {
    const { banco: database } = databaseOfExclusao({
      vinculos: 0,
      erroDoDelete: { code: "23503", message: "violates FK" },
    });
    await expect(deleteCompanyHandler(database, CTX, "u-1", COMPANY)).rejects.toMatchObject({
      status: 409,
      code: "conflict",
    });
    expect(audit).not.toHaveBeenCalled();
  });
});


it("mapBrasilApiToCompanyFields is still exported", () => {
  expect(mapBrasilApiToCompanyFields).toBeTypeOf("function");
});
