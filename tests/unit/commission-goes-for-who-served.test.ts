import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/installation/modules", async (orig) => ({
  ...((await orig()) as Record<string, unknown>),
  isModuleEnabled: vi.fn(async () => true),
}));

const ORG = "22222222-2222-4222-8222-222222222222";
const RECEPTION = "11111111-1111-4111-8111-111111111111";
const PROFESSIONAL = "33333333-3333-4333-8333-333333333333";
const APPOINTMENT = "44444444-4444-4444-8444-444444444444";
const COMMANDS = "55555555-5555-4555-8555-555555555555";
const PAYMENT = "66666666-6666-4666-8666-666666666666";
const SERVICE = "77777777-7777-4777-8777-777777777777";

const RULES = [
  { attendant_user_id: RECEPTION, event_type_id: null, percent: 5 },
  { attendant_user_id: PROFESSIONAL, event_type_id: null, percent: 30 },
];

function buildWorld(opts: { dono: string | null; comanda?: Record<string, unknown> }) {
  const items: Array<Record<string, unknown>> = [];

  vi.mocked(requireRole).mockImplementation(
    async () =>
      ({
        ok: true,
        user: { id: RECEPTION, idioma: "pt-BR" },
        org: { orgId: ORG, name: "Org", role: "agent" },
      }) as never,
  );

  const read = (table: string): unknown =>
    table === "calendar_appointments"
      ? [
          {
            id: APPOINTMENT,
            title: "Corte",
            contact_id: null,
            event_type_id: SERVICE,
            owner_user_id: opts.dono,
            status: "completed",
            calendar_event_types: { name: "Corte", default_price_cents: 10000 },
          },
        ]
      : table === "commission_rules"
        ? RULES
        : [];

  const from = (table: string) => {
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "order", "limit", "eq", "in", "neq"]) chain[m] = () => chain;
    chain.insert = (row: Record<string, unknown>) => {
      if (table === "sale_items") items.push(row);
      const inserido = { id: `${table}-1`, number: 7, status: "open" };
      const elo: Record<string, unknown> = {
        select: () => elo,
        single: async () => ({ data: inserido, error: null }),
      };
      elo.then = (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) =>
        Promise.resolve({ data: inserido, error: null }).then(ok, ko);
      return elo;
    };
    chain.maybeSingle = async () =>
      table === "sales"
        ? { data: opts.comanda ?? null, error: null }
        : table === "organizations"
          ? { data: { currency: "BRL" }, error: null }
          : { data: null, error: null };
    chain.then = (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) =>
      Promise.resolve({ data: read(table), error: null }).then(ok, ko);
    return chain;
  };

  const rpc = async (fn: string) =>
    fn === "fn_finalizar_comanda" ? { data: null, error: null } : { data: 7, error: null };

  vi.mocked(createClient).mockResolvedValue({ from, rpc } as never);
  return items;
}

const order = (url: string, body: Record<string, unknown>) =>
  new NextRequest(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

describe("invoice in batch", () => {
  const url = "http://localhost/api/v1/financeiro/comandas/faturar-lote";
  const body = { appointment_ids: [APPOINTMENT], payment_method_id: PAYMENT };

  it("the item goes to the schedule owner, with HIS percentage", async () => {
    const items = buildWorld({ dono: PROFESSIONAL });
    const { POST } = await import("@/app/api/v1/financeiro/comandas/faturar-lote/route");

    expect((await POST(order(url, body))).status).toBe(200);
    expect(items[0]).toMatchObject({ attendant_user_id: PROFESSIONAL, commission_percent: 30 });
  });

  it("scheduling without an owner does not give the commission to the person who invoiced", async () => {
    const items = buildWorld({ dono: null });
    const { POST } = await import("@/app/api/v1/financeiro/comandas/faturar-lote/route");

    expect((await POST(order(url, body))).status).toBe(200);
    expect(items[0]?.attendant_user_id ?? null).toBeNull();
  });
});

describe("item thrown onto the counter", () => {
  const url = `http://localhost/api/v1/financeiro/comandas/${COMMANDS}/itens`;
  const ctx = { params: Promise.resolve({ id: COMMANDS }) };
  const body = { description: "Corte", unit_price_cents: 10000 };

  it("schedule command: the item goes to the owner of the schedule, not to the person who opened it", async () => {
    const items = buildWorld({
      dono: PROFESSIONAL,
      comanda: {
        id: COMMANDS,
        status: "open",
        number: 7,
        attendant_user_id: RECEPTION,
        calendar_appointments: { owner_user_id: PROFESSIONAL },
      },
    });
    const { POST } = await import("@/app/api/v1/financeiro/comandas/[id]/itens/route");

    expect((await POST(order(url, body), ctx)).status).toBe(200);
    expect(items[0]).toMatchObject({ attendant_user_id: PROFESSIONAL, commission_percent: 30 });
  });

  it("separate command: the item goes to the person who opened the command", async () => {
    const items = buildWorld({
      dono: null,
      comanda: { id: COMMANDS, status: "open", number: 7, attendant_user_id: RECEPTION, calendar_appointments: null },
    });
    const { POST } = await import("@/app/api/v1/financeiro/comandas/[id]/itens/route");

    expect((await POST(order(url, body), ctx)).status).toBe(200);
    expect(items[0]).toMatchObject({ attendant_user_id: RECEPTION, commission_percent: 5 });
  });

  it("chosen attendant on the body beats both", async () => {
    const items = buildWorld({
      dono: PROFESSIONAL,
      comanda: {
        id: COMMANDS,
        status: "open",
        number: 7,
        attendant_user_id: RECEPTION,
        calendar_appointments: { owner_user_id: PROFESSIONAL },
      },
    });
    const { POST } = await import("@/app/api/v1/financeiro/comandas/[id]/itens/route");

    expect((await POST(order(url, { ...body, attendant_user_id: RECEPTION }), ctx)).status).toBe(200);
    expect(items[0]).toMatchObject({ attendant_user_id: RECEPTION, commission_percent: 5 });
  });
});
