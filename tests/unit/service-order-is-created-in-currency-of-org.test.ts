import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { openOrderTicketSchema } from "@/lib/finance/service-order";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

// lib/impersonate/support.test.ts) — no test here exercises tracking.
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/installation/modules", async (orig) => ({
  ...((await orig()) as Record<string, unknown>),
  isModuleEnabled: vi.fn(async () => true),
}));

const ORG = "22222222-2222-4222-8222-222222222222";
const ORG_OF_OUT = "99999999-9999-4999-8999-999999999999";
const USER = "11111111-1111-4111-8111-111111111111";
const CONTACT = "55555555-5555-4555-8555-555555555555";
const APPOINTMENT = "44444444-4444-4444-8444-444444444444";
const PAYMENT = "66666666-6666-4666-8666-666666666666";
const NUMBER = 42;

interface WorldOpts {

  moedaDaOrganizacao?: string;
}

let insertions: Record<string, Array<Record<string, unknown>>> = {};

function buildWorld(opts: WorldOpts = {}) {
  const moedaOfOrg = opts.moedaDaOrganizacao ?? "BRL";
  insertions = {};

  vi.mocked(requireRole).mockImplementation(
    async () =>
      ({
        ok: true,
        user: { id: USER, idioma: "pt-BR" },
        org: { orgId: ORG, name: "Org", role: "agent" },
      }) as never,
  );

  const APPOINTMENTS = [
    {
      id: APPOINTMENT,
      title: "Corte",
      contact_id: CONTACT,
      event_type_id: "77777777-7777-4777-8777-777777777777",
      status: "completed",
      calendar_event_types: { name: "Corte", default_price_cents: 5000 },
    },
  ];

  const from = (table: string) => {
    const chain: Record<string, unknown> = {};

    chain.select = () => chain;
    chain.order = () => chain;
    chain.limit = () => chain;
    chain.eq = () => chain;
    chain.in = () => chain;
    chain.neq = () => chain;

    chain.insert = (row: Record<string, unknown>) => {
      (insertions[table] ??= []).push(row);
      const inserido = { id: `venda-${insertions[table]!.length}`, number: NUMBER, status: "open" };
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
      table === "organizations"
        ?
          { data: { currency: moedaOfOrg }, error: null }
        : { data: null, error: null };
    chain.single = async () => ({ data: null, error: null });
    chain.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve({ data: table === "calendar_appointments" ? APPOINTMENTS : [], error: null }).then(
        resolve,
        reject,
      );
    return chain;
  };

  const rpc = async (fn: string) =>
    fn === "fn_finalizar_comanda" ? { data: null, error: null } : { data: NUMBER, error: null };

  vi.mocked(createClient).mockResolvedValue({ from, rpc } as never);
}

function order(url: string, body: Record<string, unknown>): NextRequest {
  return new NextRequest(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

const BODY_COMMANDS = "http://localhost/api/v1/financeiro/comandas";
const BODY_BATCH = "http://localhost/api/v1/financeiro/comandas/faturar-lote";
const BATCH = { appointment_ids: [APPOINTMENT], payment_method_id: PAYMENT };


function commandsRecorded(): Record<string, unknown> {
  const rows = insertions["sales"] ?? [];
  expect(rows.length, "a rota não inseriu nenhuma linha em sales").toBeGreaterThan(0);
  return rows[rows.length - 1]!;
}

beforeEach(() => vi.clearAllMocks());

describe("POST /api/v1/financieiro/comandas", () => {
  it("the command is born in EUR when the organization is in euro", async () => {
    buildWorld({ moedaDaOrganizacao: "EUR" });
    const { POST } = await import("@/app/api/v1/financeiro/comandas/route");

    const response = await POST(order(BODY_COMMANDS, { contact_id: CONTACT }));

    expect(response.status).toBe(200);
    expect(commandsRecorded().currency).toBe("EUR");
  });

  it("organization in BRL continues to be born in BRL — nothing changes", async () => {
    buildWorld({ moedaDaOrganizacao: "BRL" });
    const { POST } = await import("@/app/api/v1/financeiro/comandas/route");

    const response = await POST(order(BODY_COMMANDS, { contact_id: CONTACT }));

    expect(response.status).toBe(200);
    expect(commandsRecorded().currency).toBe("BRL");
  });

  it("currency and organization_id coming from the body are discarded", async () => {
    buildWorld({ moedaDaOrganizacao: "EUR" });
    const { POST } = await import("@/app/api/v1/financeiro/comandas/route");

    const response = await POST(
      order(BODY_COMMANDS, { contact_id: CONTACT, currency: "USD", organization_id: ORG_OF_OUT }),
    );

    expect(response.status).toBe(200);
    const row = commandsRecorded();
    expect(row.currency).toBe("EUR");
    expect(row.organization_id).toBe(ORG);


    const { success, data } = openOrderTicketSchema.safeParse({
      contact_id: CONTACT,
      currency: "USD",
    });
    expect(success).toBe(true);
    expect(data).not.toHaveProperty("currency");
  });
});

describe("POST /api/v1/financieiro/comandas/invoicing-lot", () => {
  it("the lot command is born in EUR when the organization is in euro", async () => {
    buildWorld({ moedaDaOrganizacao: "EUR" });
    const { POST } = await import("@/app/api/v1/financeiro/comandas/faturar-lote/route");

    const response = await POST(order(BODY_BATCH, BATCH));

    expect(response.status).toBe(200);
    expect(commandsRecorded().currency).toBe("EUR");
  });

  it("organization in BRL continues to be born in BRL — nothing changes", async () => {
    buildWorld({ moedaDaOrganizacao: "BRL" });
    const { POST } = await import("@/app/api/v1/financeiro/comandas/faturar-lote/route");

    const response = await POST(order(BODY_BATCH, BATCH));

    expect(response.status).toBe(200);
    expect(commandsRecorded().currency).toBe("BRL");
  });

  it("currency and organization_id coming from the body are discarded", async () => {
    buildWorld({ moedaDaOrganizacao: "EUR" });
    const { POST } = await import("@/app/api/v1/financeiro/comandas/faturar-lote/route");

    const response = await POST(order(BODY_BATCH, { ...BATCH, currency: "USD", organization_id: ORG_OF_OUT }));

    expect(response.status).toBe(200);
    const row = commandsRecorded();
    expect(row.currency).toBe("EUR");
    expect(row.organization_id).toBe(ORG);
  });
});
