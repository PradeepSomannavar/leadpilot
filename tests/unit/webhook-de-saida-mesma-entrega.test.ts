// @vitest-environment node
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({
  role: vi.fn(),
  support: vi.fn(),
  audit: vi.fn(),
  criarClientDeSessao: vi.fn(),
  criarClientAdmin: vi.fn(),
}));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: deps.role }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: deps.support }));
vi.mock("@/lib/audit", () => ({ audit: deps.audit }));
vi.mock("@/lib/supabase/server", () => ({ createClient: deps.criarClientDeSessao }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: deps.criarClientAdmin }));
// The receiver listens on 127.0.0.1, which the anti-SSRF guards reject — and they should.

vi.mock("@/lib/automation/outbound-url", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  assertSafeOutboundUrl: () => undefined,
}));
vi.mock("@/lib/automation/outbound-ip", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  assertDestinoResolvidoSeguro: async () => undefined,
}));

import "@/lib/automation/actions/call-webhook";
import { idDaEntrega } from "@/lib/automation/actions/call-webhook";
import { runAutomationForEvent } from "@/lib/automation/engine";
import { POST } from "@/app/api/v1/automation-rules/runs/[runId]/resend/route";
import type { EventRow } from "@/lib/event-log/dispatcher";

const ORG = "11111111-1111-4111-8111-111111111111";
const EU = "22222222-2222-4222-8222-222222222222";
const RULE = "33333333-3333-4333-8333-333333333333";
const EVENT = "44444444-4444-4444-8444-444444444444";

type Row = Record<string, unknown>;

function databaseFalse(tables: Record<string, Row[]>): SupabaseClient {
  const customer = {
    from(table: string) {
      const filters: Array<[string, unknown]> = [];
      let inserida: Row | null = null;
      const rows = (): Row[] =>
        inserida
          ? [inserida]
          : (tables[table] ?? []).filter((l) => filters.every(([c, v]) => l[c] === v));
      const query = {
        select: () => query,
        order: () => query,
        update: () => query,
        eq: (column: string, value: unknown) => {
          filters.push([column, value]);
          return query;
        },
        insert: (payload: Row) => {
          inserida = { id: randomUUID(), ...payload };
          (tables[table] ??= []).push(inserida);
          return query;
        },
        maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
        single: async () => ({ data: rows()[0] ?? null, error: null }),
        then: (ok: (v: unknown) => unknown, error?: (e: unknown) => unknown) =>
          Promise.resolve({ data: rows(), error: null }).then(ok, error),
      };
      return query;
    },
  };
  return customer as unknown as SupabaseClient;
}

type Received = Record<string, string | string[] | undefined>;
const received: Received[] = [];
const corpos: Array<{ occurred_at: string; happened_at: string }> = [];
let url = "";
let closeReceptor: () => Promise<void> = async () => undefined;

beforeAll(async () => {
  const server = createServer((req, response) => {
    const pieces: Buffer[] = [];
    req.on("data", (c: Buffer) => pieces.push(c));
    req.on("end", () => {
      received.push(req.headers);
      corpos.push(JSON.parse(Buffer.concat(pieces).toString("utf8")));
      response.writeHead(200);
      response.end("ok");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  url = `http://127.0.0.1:${port}/hook`;
  closeReceptor = () => new Promise((resolve) => server.close(() => resolve()));
});

afterAll(async () => {
  await closeReceptor();
});

beforeEach(() => {
  vi.clearAllMocks();
  received.length = 0;
  corpos.length = 0;
  deps.support.mockResolvedValue(null);
  deps.role.mockResolvedValue({ ok: true, user: { id: EU, idioma: "pt-BR" }, org: { orgId: ORG } });
});

function event(): EventRow & Row {
  return {
    id: EVENT,
    organization_id: ORG,
    event_type: "lead.created",
    entity_kind: "crm_lead",
    entity_id: null,
    payload: {},
    metadata: {},
    consumed_by: [],
    attempts: 0,
    created_at: "2026-01-01T00:00:00.000Z",
  };
}

function resend(runId: string): Promise<Response> {
  return POST(
    new Request(`http://localhost/api/v1/automation-rules/runs/${runId}/resend`, {
      method: "POST",
    }) as unknown as NextRequest,
    { params: Promise.resolve({ runId }) },
  );
}

describe("Outbound webhook: Resend is the same delivery (#1529)", () => {
  it("engine → Resend → Resend: same Delivery, Attempt 1, 2, 3 and the new run points to the original", async () => {
    const actions = [
      { type: "acao_inexistente" },
      { type: "call_webhook", config: { url, secret: "s3cr3t" } },
    ];
    const tables: Record<string, Row[]> = {
      automation_rules: [
        {
          id: RULE,
          organization_id: ORG,
          trigger_event: "lead.created",
          is_active: true,
          name: "Regra de teste",
          conditions: [],


          actions: actions,
        },
      ],
      event_log: [event()],
      automation_rule_runs: [],
    };
    const database = databaseFalse(tables);
    deps.criarClientDeSessao.mockResolvedValue(database);
    deps.criarClientAdmin.mockReturnValue(database);

    const delivery = idDaEntrega(EVENT, RULE, 1, actions);


    await runAutomationForEvent(database, event());
    expect(received).toHaveLength(1);
    expect(received[0]?.["x-webhook-delivery"]).toBe(delivery);
    expect(received[0]?.["x-webhook-attempt"]).toBe("1");
    const original = tables.automation_rule_runs?.[0];
    if (!original) throw new Error("o motor não gravou o run");
    const resultOriginal = (original.actions_result as Array<{ detail?: Row }>)[1];
    expect(resultOriginal?.detail).toMatchObject({ delivery_id: delivery, attempt: 1 });


    const beforeResend = Date.now();
    const first = await resend(original.id as string);
    const afterResend = Date.now();
    expect(first.status).toBe(201);
    expect(received).toHaveLength(2);
    expect(received[1]?.["x-webhook-delivery"]).toBe(delivery);
    expect(received[1]?.["x-webhook-attempt"]).toBe("2");


    expect(corpos.map((c) => c.happened_at)).toEqual(["2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z"]);
    const resentIn = Date.parse(corpos[1]?.occurred_at ?? "");
    expect(resentIn).toBeGreaterThanOrEqual(beforeResend);
    expect(resentIn).toBeLessThanOrEqual(afterResend);
    const resent = tables.automation_rule_runs?.[1];
    expect((resent?.actions_result as Array<{ detail?: Row }>)[0]?.detail).toMatchObject({
      delivery_id: delivery,
      attempt: 2,
      resent_from_run_id: original.id,
    });


    const second = await resend(original.id as string);
    expect(second.status).toBe(201);
    expect(received[2]?.["x-webhook-delivery"]).toBe(delivery);
    expect(received[2]?.["x-webhook-attempt"]).toBe("3");
    expect(deps.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "automation.run_resent",
        metadata: expect.objectContaining({ original_run_id: original.id }),
      }),
    );
  });

  it("action removed before Resend: the one that inherits the position leaves with a new id, not the removed one", async () => {

    const webhook = { type: "call_webhook", config: { url } };
    const rule: Row = {
      id: RULE,
      organization_id: ORG,
      trigger_event: "lead.created",
      is_active: true,
      name: "Regra de teste",
      conditions: [],
      actions: [webhook, webhook],
    };
    const tables: Record<string, Row[]> = {
      automation_rules: [rule],
      event_log: [event()],
      automation_rule_runs: [],
    };
    const database = databaseFalse(tables);
    deps.criarClientDeSessao.mockResolvedValue(database);
    deps.criarClientAdmin.mockReturnValue(database);

    await runAutomationForEvent(database, event());
    const [ofFirst, ofSecond] = received.map((r) => r["x-webhook-delivery"]);
    expect(ofFirst).toBeTypeOf("string");
    expect(ofSecond).toBeTypeOf("string");
    expect(ofSecond).not.toBe(ofFirst);
    const original = tables.automation_rule_runs?.[0];
    if (!original) throw new Error("o motor não gravou o run");


    rule.actions = [webhook];
    const answer = await resend(original.id as string);
    expect(answer.status).toBe(201);
    const resendLocal = received[2]?.["x-webhook-delivery"];
    expect(resendLocal).not.toBe(ofFirst);
    expect(resendLocal).toBe(idDaEntrega(EVENT, RULE, 0, [webhook]));
  });
});
