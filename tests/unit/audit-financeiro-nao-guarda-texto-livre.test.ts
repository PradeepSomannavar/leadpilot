import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

interface EventOfAudit {
  action: string;
  metadata?: Record<string, unknown>;
}

const auditSpy = vi.fn(async (event: EventOfAudit) => undefined);

vi.mock("@/lib/audit", () => ({
  audit: auditSpy,
  isServiceRoleConfigured: () => false,
  hashEmail: (e: string) => e,
}));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/installation/modulos", async (orig) => ({
  ...((await orig()) as Record<string, unknown>),
  isModuleEnabled: vi.fn(async () => true),
}));

const ORG = "f1a1ce00-0000-4000-8000-000000000001";
const USER = "f1a1ce00-0000-4000-8000-0000000000a1";
const COMMANDS = "f1a1ce00-0000-4000-8000-0000000000c1";
const CONTACT = "f1a1ce00-0000-4000-8000-0000000000d1";

const NOTE_OF_COMMANDS = "paciente Marta chorou na sala e pediu para remarcar";
const REASON_OF_REFUND = "estornado porque a Marta passou mal durante o procedimento";
const REASON_OF_LOYALTY = "bonus porque a Marta indicou a irmã que faz quimio";


function eventOfAudit(action: string): EventOfAudit {
  const eventLocal = auditSpy.mock.calls
    .map(([e]) => e)
    .find((e) => e.action === action);


  expect(eventLocal, `a rota não chamou audit({ action: "${action}" })`).toBeDefined();
  return eventLocal as EventOfAudit;
}


function notContem(eventLocal: EventOfAudit, phrase: string): void {
  expect(
    JSON.stringify(eventLocal),
    `o audit de "${eventLocal.action}" carrega texto livre sobre a pessoa — ele fica ` +
      "em `api_audit_log` para sempre, fora do alcance da anonimização da LGPD",
  ).not.toContain(phrase);
}

interface Chain {
  select: (columns?: string) => Chain;
  insert: (row: Record<string, unknown>) => Chain;
  update: (row: Record<string, unknown>) => Chain;
  eq: (column: string, value: unknown) => Chain;
  maybeSingle: () => Promise<{ data: unknown; error: unknown }>;
  single: () => Promise<{ data: unknown; error: unknown }>;
  then: (resolves: (v: { data: unknown; error: unknown }) => unknown) => unknown;
}

function chain(answer: { data: unknown; error: unknown }): Chain {
  const c: Chain = {
    select: () => c,
    insert: () => c,
    update: () => c,
    eq: () => c,
    maybeSingle: async () => answer,
    single: async () => answer,
    then: (resolves) => resolves(answer),
  };
  return c;
}

function supabaseFake(responses: Record<string, { data: unknown; error: unknown }>) {
  return {
    from: (table: string) => chain(responses[table] ?? { data: null, error: null }),
    rpc: async (fn: string) => responses[`rpc:${fn}`] ?? { data: null, error: null },
  };
}

function session(responses: Record<string, { data: unknown; error: unknown }>) {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: {
      id: USER,
      email: "gerente@example.com",
      full_name: null,
      avatar_url: null,
      is_platform_admin: false,
      idioma: "en" as const,
      organizations: [{ organization_id: ORG, organization_name: "Org", role: "manager" }],
    },
    org: { orgId: ORG, name: "Org", role: "manager" },
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  vi.mocked(createClient).mockResolvedValue(supabaseFake(responses) as any);
}

const ctx = { params: Promise.resolve({ id: COMMANDS }) };

function req(url: string, body: unknown, metodo: "PATCH" | "POST") {
  return new NextRequest(url, { method: metodo, body: JSON.stringify(body) });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("PATCH /api/v1/financieiro/comandas/[id] — observation does not leak to audit", () => {
  it("change `notes` audits WHAT changed, never WHAT was written", async () => {
    session({ sales: { data: { id: COMMANDS, status: "open", number: 42 }, error: null } });
    const { PATCH } = await import("@/app/api/v1/financeiro/comandas/[id]/route");

    const res = await PATCH(
      req(
        `http://localhost/api/v1/financeiro/comandas/${COMMANDS}`,
        {
          notes: NOTE_OF_COMMANDS,
          discount_cents: 500,
        },
        "PATCH",
      ),
      ctx,
    );
    expect(res.status).toBe(200);

    const eventLocal = eventOfAudit("comanda.alterada");
    notContem(eventLocal, NOTE_OF_COMMANDS);


    expect(eventLocal.metadata).toEqual({
      number: 42,
      alterou_notes: true,
      discount_cents: 500,
      cancelada: false,
    });
  });

  it("canceling also does not take the observation along with it", async () => {
    session({ sales: { data: { id: COMMANDS, status: "open", number: 7 }, error: null } });
    const { PATCH } = await import("@/app/api/v1/financeiro/comandas/[id]/route");

    const res = await PATCH(
      req(
        `http://localhost/api/v1/financeiro/comandas/${COMMANDS}`,
        {
          cancel: true,
          notes: NOTE_OF_COMMANDS,
        },
        "PATCH",
      ),
      ctx,
    );
    expect(res.status).toBe(200);

    const eventLocal = eventOfAudit("comanda.cancelada");
    notContem(eventLocal, NOTE_OF_COMMANDS);
    expect(eventLocal.metadata).toMatchObject({ number: 7, alterou_notes: true, cancelada: true });
  });
});

describe("POST /api/v1/financieiro/comandas/[id]/estornar — the reason does not leak to the audit", () => {
  it("audits that there was a reason and the size of it, never the reason", async () => {
    session({ "rpc:fn_estornar_comanda": { data: { sale_id: COMMANDS }, error: null } });
    const { POST } = await import("@/app/api/v1/financeiro/comandas/[id]/estornar/route");

    const res = await POST(
      req(
        `http://localhost/api/v1/financeiro/comandas/${COMMANDS}/estornar`,
        {
          reason: REASON_OF_REFUND,
        },
        "POST",
      ),
      ctx,
    );
    expect(res.status).toBe(200);

    const eventLocal = eventOfAudit("comanda.estornada");
    notContem(eventLocal, REASON_OF_REFUND);
    expect(eventLocal.metadata).toEqual({
      motivo_informado: true,
      motivo_chars: REASON_OF_REFUND.length,
    });
  });
});

describe("POST /api/v1/financieiro/fidelidade — reason does not leak to audit", () => {
  it("audits the points, never the justification written about the person", async () => {
    session({
      loyalty_ledger: {
        data: {
          id: "f1a1ce00-0000-4000-8000-0000000000e1",
          points: 50,
          reason: REASON_OF_LOYALTY,
          created_at: "2026-09-19T12:00:00.000Z",
        },
        error: null,
      },
    });
    const { POST } = await import("@/app/api/v1/financeiro/fidelidade/route");

    const res = await POST(
      req(
        "http://localhost/api/v1/financeiro/fidelidade",
        {
          contact_id: CONTACT,
          points: 50,
          reason: REASON_OF_LOYALTY,
        },
        "POST",
      ),
    );
    expect(res.status).toBe(200);

    const eventLocal = eventOfAudit("fidelidade.ponto_dado");
    notContem(eventLocal, REASON_OF_LOYALTY);
    expect(eventLocal.metadata).toEqual({
      points: 50,
      motivo_informado: true,
      motivo_chars: REASON_OF_LOYALTY.length,
    });
  });
});
