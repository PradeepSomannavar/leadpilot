import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { COLUNAS_POR_ENTIDADE, contaSchema, recorrenciaSchema } from "@/lib/financeiro/catalogo";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));

const ORG = "22222222-2222-4222-8222-222222222222";
const ORG_OF_OUT = "99999999-9999-4999-8999-999999999999";
const USER = "11111111-1111-4111-8111-111111111111";
const ACCOUNT = "33333333-3333-4333-8333-333333333333";
const CONTRACT = "55555555-5555-4555-8555-555555555555";
const PLAN = "77777777-7777-4777-8777-777777777777";


let insertions: Record<string, Array<Record<string, unknown>>> = {};

function buildWorld(moedaOfOrganization: string) {
  insertions = {};

  vi.mocked(requireRole).mockImplementation(
    async () =>
      ({
        ok: true,
        user: { id: USER, idioma: "pt-BR" },
        org: { orgId: ORG, name: "Org", role: "manager" },
      }) as never,
  );

  const from = (table: string) => {
    const chain: Record<string, unknown> = {};

    chain.select = () => chain;
    chain.order = () => chain;
    chain.limit = () => chain;
    chain.eq = () => chain;

    chain.insert = (row: Record<string, unknown>) => {
      (insertions[table] ??= []).push(row);
      const inserido = { id: `linha-${insertions[table]!.length}` };
      const elo: Record<string, unknown> = {
        select: () => elo,
        single: async () => ({ data: inserido, error: null }),
        maybeSingle: async () => ({ data: inserido, error: null }),
      };
      elo.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
        Promise.resolve({ data: inserido, error: null }).then(resolve, reject);
      return elo;
    };

    chain.maybeSingle = async () =>
      table === "organizations" ? { data: { currency: moedaOfOrganization }, error: null } : { data: null, error: null };
    chain.single = async () => ({ data: null, error: null });
    chain.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve({ data: [], error: null }).then(resolve, reject);

    return chain;
  };

  vi.mocked(createClient).mockResolvedValue({ from } as never);
}

function order(url: string, body: Record<string, unknown>): NextRequest {
  return new NextRequest(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}


function recorded(table: string): Record<string, unknown> {
  const rows = insertions[table] ?? [];
  expect(rows.length, `a rota não inseriu nenhuma linha em ${table}`).toBeGreaterThan(0);
  return rows[rows.length - 1]!;
}

const EXPIRATION = "2026-11-10";

beforeEach(() => vi.clearAllMocks());

describe("POST /api/v1/financial/launches — the manual release", () => {
  async function launch(body: Record<string, unknown>) {
    const { POST } = await import("@/app/api/v1/financeiro/lancamentos/route");
    return POST(order("http://localhost/api/v1/financeiro/lancamentos", body));
  }

  const BODY = {
    account_id: ACCOUNT,
    direction: "in",
    amount_cents: 130000,
    description: "Consultoria",
    entry_date: "2026-11-01",
  };

  it("born in USD when the organization is in dollars", async () => {
    buildWorld("USD");
    const response = await launch(BODY);

    expect(response.status).toBe(200);
    expect(recorded("financial_entries").currency).toBe("USD");
  });

  it("organization in BRL continues to be born in BRL — nothing changes", async () => {
    buildWorld("BRL");
    const response = await launch(BODY);

    expect(response.status).toBe(200);
    expect(recorded("financial_entries").currency).toBe("BRL");
  });

  it("currency and body organization are ignored", async () => {
    buildWorld("USD");
    const response = await launch({ ...BODY, currency: "EUR", organization_id: ORG_OF_OUT });

    expect(response.status).toBe(200);
    const row = recorded("financial_entries");
    expect(row.currency).toBe("USD");
    expect(row.organization_id).toBe(ORG);
  });
});

describe("POST /api/v1/financeiro/catalogo/contas — the catalog account", () => {
  async function createAccount(body: Record<string, unknown>) {
    const { POST } = await import("@/app/api/v1/financeiro/catalogo/[tipo]/route");
    return POST(
      order("http://localhost/api/v1/financeiro/catalogo/contas", body),
      { params: Promise.resolve({ tipo: "contas" }) },
    );
  }

  it("born in USD when the organization is in dollars", async () => {
    buildWorld("USD");
    const response = await createAccount({ name: "Conta corrente", kind: "bank" });

    expect(response.status).toBe(201);
    expect(recorded("financial_accounts").currency).toBe("USD");
  });

  it("organization in BRL continues to be born in BRL — nothing changes", async () => {
    buildWorld("BRL");
    const response = await createAccount({ name: "Cash", kind: "cash" });

    expect(response.status).toBe(201);
    expect(recorded("financial_accounts").currency).toBe("BRL");
  });

  it("the currency of the body is ignored — the organization chooses the unit", async () => {
    buildWorld("USD");
    const response = await createAccount({ name: "Cash", kind: "cash", currency: "EUR" });

    expect(response.status).toBe(201);
    expect(recorded("financial_accounts").currency).toBe("USD");
  });
});

describe("POST /api/v1/financeiro/catalogo/recurencias — the pattern that repeats itself", () => {
  async function createRecurrence(body: Record<string, unknown>) {
    const { POST } = await import("@/app/api/v1/financeiro/catalogo/[tipo]/route");
    return POST(
      order("http://localhost/api/v1/financeiro/catalogo/recorrencias", body),
      { params: Promise.resolve({ tipo: "recorrencias" }) },
    );
  }

  const BODY = {
    name: "Rent",
    account_id: ACCOUNT,
    direction: "out",
    amount_cents: 130000,
    day_of_month: 5,
  };

  it("born in USD when the organization is in dollars", async () => {
    buildWorld("USD");
    const response = await createRecurrence(BODY);

    expect(response.status).toBe(201);
    expect(recorded("recurring_entries").currency).toBe("USD");
  });

  it("organization in BRL continues to be born in BRL — nothing changes", async () => {
    buildWorld("BRL");
    const response = await createRecurrence(BODY);

    expect(response.status).toBe(201);
    expect(recorded("recurring_entries").currency).toBe("BRL");
  });

  it("body currency is ignored", async () => {
    buildWorld("USD");
    const response = await createRecurrence({ ...BODY, currency: "EUR" });

    expect(response.status).toBe(201);
    expect(recorded("recurring_entries").currency).toBe("USD");
  });
});

describe("POST /api/v1/honorarios/contratos/[id]/parcelas — the installment of fees", () => {
  const params = { params: Promise.resolve({ id: CONTRACT }) };

  async function createInstallment(body: Record<string, unknown>) {
    const { POST } = await import("@/app/api/v1/honorarios/contratos/[id]/parcelas/route");
    return POST(
      order(`http://localhost/api/v1/honorarios/contratos/${CONTRACT}/parcelas`, body),
      params,
    );
  }

  it("born in USD when the organization is in dollars", async () => {
    buildWorld("USD");
    const response = await createInstallment({ numero: 1, vencimento: EXPIRATION, valor_cents: 130000 });

    expect(response.status).toBe(200);
    expect(recorded("honorarios_parcelas").currency).toBe("USD");
  });

  it("organization in BRL continues to be born in BRL — nothing changes", async () => {
    buildWorld("BRL");
    const response = await createInstallment({ numero: 1, vencimento: EXPIRATION, valor_cents: 130000 });

    expect(response.status).toBe(200);
    expect(recorded("honorarios_parcelas").currency).toBe("BRL");
  });

  it("body currency is ignored", async () => {
    buildWorld("USD");
    const response = await createInstallment({
      numero: 1,
      vencimento: EXPIRATION,
      valor_cents: 130000,
      currency: "EUR",
    });

    expect(response.status).toBe(200);
    expect(recorded("honorarios_parcelas").currency).toBe("USD");
  });
});

describe("catalog schemas do not accept caller currency", () => {
  it("the account is created WITHOUT currency in the body — the server injects the organization's", () => {
    const read = contaSchema.parse({ name: "Cash", kind: "cash", currency: "EUR" });


    expect(read).not.toHaveProperty("currency");
  });

  it("recurrence is born WITHOUT currency in the body", () => {
    const read = recorrenciaSchema.parse({
      name: "Rent",
      account_id: ACCOUNT,
      account_plan_id: PLAN,
      direction: "out",
      amount_cents: 130000,
      day_of_month: 5,
      currency: "EUR",
    });

    expect(read).not.toHaveProperty("currency");
  });

  it("the two entities with a currency column continue to return the column in the listings", () => {


    for (const type of ["contas", "recorrencias"] as const) {
      expect(COLUNAS_POR_ENTIDADE[type].split(", ")).toContain("currency");
    }
  });
});
