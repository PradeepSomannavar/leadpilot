import { randomUUID } from "node:crypto";
import pg from "pg";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { pgComoSupabase } from "../pg-como-supabase";

type Sent = { to: string; subject: string; html: string; text: string; tags?: unknown };
type Audit = { action: string; metadata?: Record<string, unknown> };

const sent = vi.hoisted(() => [] as Sent[]);
const auditorias = vi.hoisted(() => [] as Audit[]);

const state = vi.hoisted(() => ({ orgId: "", ator: "" }));

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => database }));
vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async (entry: Audit) => {
    auditorias.push(entry);
  }),
}));
vi.mock("@/lib/email/roteador", () => ({
  sendEmail: vi.fn(async (email: Sent) => {
    sent.push(email);
    return { ok: true, id: "m1" };
  }),
}));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/auth/require-role", () => ({
  requireRole: vi.fn(async () => ({
    ok: true,
    user: { id: state.ator, idioma: "pt-BR" },
    org: { orgId: state.orgId },
  })),
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));


if (!process.env.TEST_DB_CONTAINER) throw new Error("rode via pnpm test:db");
const pool = new pg.Pool({
  host: "127.0.0.1",
  port: Number(process.env.TEST_DB_PORT ?? 54329),
  user: "postgres",
  password: "postgres",
  database: "postgres",
  max: 4,
});
const database = pgComoSupabase(pool);

import type { EventRow } from "@/lib/event-log/dispatcher";
import { POST as postArt12 } from "@/app/api/v1/lgpd/requests/[id]/art12/route";
import { processLgpdRedact } from "@/workers/lgpd-redact-worker";

const ORG_BR = "0657c000-0000-4000-8000-000000000001";
const ORG_PT = "0657c000-0000-4000-8000-000000000002";
const CONTACTBR = "0657c000-1111-4000-8000-000000000001";
const CONTACTPT = "0657c000-1111-4000-8000-000000000002";

const ORDER_BR = "0657c000-2222-4000-8000-000000000001";
const ORDER_PT = "0657c000-2222-4000-8000-000000000002";

const ORDER_BR_ROUTE = "0657c000-2222-4000-8000-000000000003";
const ORDER_PT_ROUTE = "0657c000-2222-4000-8000-000000000004";

const EMAIL_BR = "titular.br@exemplo.test";
const EMAIL_PT = "titular.pt@exemplo.test";

const EMAIL_PT_ROUTE = "titular.rota@exemplo.test";
const RECEIVED = "2026-09-10T12:00:00.000Z";
const DUE = "2026-10-05T00:00:00.000Z";

beforeAll(async () => {
  state.ator = randomUUID();
  await pool.query(
    `insert into organizations(id, slug, legal_name, display_name, country)
     values ($1, $2, 'Loja BR', 'Loja BR', null), ($3, $4, 'Loja PT', 'Loja PT', 'PT')`,
    [ORG_BR, `br-2342-${ORG_BR}`, ORG_PT, `pt-2342-${ORG_PT}`],
  );
  await pool.query(
    `insert into contacts(id, organization_id, name, display_name, email)
     values ($1, $2, 'Beatriz BR', 'Beatriz BR', $3), ($4, $5, 'Ana PT', 'Ana PT', $6)`,
    [CONTACTBR, ORG_BR, EMAIL_BR, CONTACTPT, ORG_PT, EMAIL_PT],
  );
  for (const [request, org, contact, payload] of [
    [ORDER_BR, ORG_BR, CONTACTBR, {}],
    [ORDER_PT, ORG_PT, CONTACTPT, {}],
    [ORDER_BR_ROUTE, ORG_BR, CONTACTBR, {}],
    [ORDER_PT_ROUTE, ORG_PT, CONTACTPT, { email: EMAIL_PT_ROUTE }],
  ] as const) {
    await pool.query(
      `insert into lgpd_requests
         (id, organization_id, request_type, source, contact_id, status, received_at, due_at, request_payload, scope)
       values ($1, $2, 'redact', 'manual', $3, 'received', $4, $5, $6::jsonb, 'contact')`,
      [request, org, contact, RECEIVED, DUE, JSON.stringify(payload)],
    );
  }
});

afterAll(async () => {
  await pool.query("delete from lgpd_requests where organization_id = any($1)", [[ORG_BR, ORG_PT]]);
  await pool.query(
    "delete from storage_redaction_queue where organization_id = any($1)",
    [[ORG_BR, ORG_PT]],
  );
  await pool.query("delete from contacts where organization_id = any($1)", [[ORG_BR, ORG_PT]]);
  await pool.query("delete from organizations where id = any($1)", [[ORG_BR, ORG_PT]]);
  await pool.end();
});


function event(org: string, request: string): EventRow {
  return {
    id: randomUUID(),
    organization_id: org,
    event_type: "lgpd.redact_received",
    entity_kind: "lgpd_request",
    entity_id: request,
    payload: { request_id: request, scope: "contact" },
    metadata: {},
    consumed_by: [],
    attempts: 0,
  } as EventRow;
}


function callRoute(request: string, kind: "refusal" | "extension"): Promise<Response> {
  const req = new NextRequest(`http://localhost/api/v1/lgpd/requests/${request}/art12`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      kind,
      reason: "a terceira pessoa envolvida ainda não respondeu ao pedido",
    }),
  });
  return postArt12(req, { params: Promise.resolve({ id: request }) });
}

async function column<T>(request: string, columnName: string): Promise<T> {
  const { rows } = await pool.query(`select ${columnName} as valor from lgpd_requests where id = $1`, [
    request,
  ]);
  return rows[0]?.valor as T;
}


function lastAudit(action: string): Audit {
  const achadas = auditorias.filter((a) => a.action === action);
  expect(achadas.length, `a auditoria ${action} não foi gravada`).toBeGreaterThan(0);
  return achadas.at(-1)!;
}

describe("o WORKER: the deletion notice only goes out outside Brazil", () => {
  it("BRAZILIAN organization: no email, and NO `art12_notice` in the request or in the audit", async () => {
    const before = sent.length;

    const resultLocal = await processLgpdRedact(event(ORG_BR, ORDER_BR));

    expect(resultLocal.status).toBe("ok");
    expect(sent.length, "o Brasil voltou a receber o e-mail do art. 12.º").toBe(before);

    const result = await column<Record<string, unknown>>(ORDER_BR, "result");
    expect(Object.prototype.hasOwnProperty.call(result, "art12_notice")).toBe(false);

    const audit = lastAudit("lgpd.redact_completed");
    expect(Object.prototype.hasOwnProperty.call(audit.metadata ?? {}, "art12_notice")).toBe(false);

    expect(result).toMatchObject({ contact_id: CONTACTBR });
    const emailOfContact = await pool.query("select email from contacts where id = $1", [CONTACTBR]);
    expect(emailOfContact.rows[0].email, "o contato não foi anonimizado — o caso mediu outra coisa").toBeNull();
  });

  it("PORTUGUESE organization: the email goes out, and the result says `sent`", async () => {
    const before = sent.length;

    const resultLocal = await processLgpdRedact(event(ORG_PT, ORDER_PT));

    expect(resultLocal.status).toBe("ok");
    expect(sent.length - before, "o aviso não saiu para a organização portuguesa").toBe(1);
    const email = sent.at(-1)!;
    expect(email.to).toBe(EMAIL_PT);
    expect(email.subject).toContain("O seu pedido de dados pessoais foi atendido");
    expect(await column<Record<string, unknown>>(ORDER_PT, "result")).toMatchObject({
      art12_notice: "sent",
    });
    expect(lastAudit("lgpd.redact_completed").metadata).toMatchObject({
      art12_notice: "sent",
    });
  });
});

describe("the ROTA: the Brazilian organization is refused before touching anything", () => {
  it("BRAZIL: 422 `lgpd_art12_so_fora_do_brasil` — no email, `due_at` intact and unaudited", async () => {
    state.orgId = ORG_BR;
    const sentBefore = sent.length;
    const auditoriasBefore = auditorias.length;
    const dueBefore = await column<string>(ORDER_BR_ROUTE, "due_at");



    const response = await callRoute(ORDER_BR_ROUTE, "extension");

    expect(response.status).toBe(422);
    const body = (await response.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("lgpd_art12_so_fora_do_brasil");
    expect(sent.length, "a recusa mandou e-mail").toBe(sentBefore);
    expect(new Date(await column<string>(ORDER_BR_ROUTE, "due_at")).toISOString()).toBe(
      new Date(dueBefore).toISOString(),
    );
    expect(
      auditorias.slice(auditoriasBefore).filter((a) => a.action === "lgpd.art12_notice_sent"),
    ).toHaveLength(0);
    const payload = await column<Record<string, unknown>>(ORDER_BR_ROUTE, "request_payload");
    expect(payload.art12, "a recusa gravou o marcador do aviso").toBeUndefined();
  });

  it("PORTUGAL: 200, email sent, audit recorded and extension pushes `due_at`", async () => {
    state.orgId = ORG_PT;
    const sentBefore = sent.length;
    const auditoriasBefore = auditorias.length;

    await pool.query("update lgpd_requests set due_at = $2 where id = $1", [
      ORDER_PT_ROUTE,
      "2020-01-05T00:00:00.000Z",
    ]);

    const response = await callRoute(ORDER_PT_ROUTE, "extension");

    expect(response.status).toBe(200);
    expect(sent.length - sentBefore).toBe(1);
    expect(sent.at(-1)!.to).toBe(EMAIL_PT_ROUTE);
    const newValues = auditorias
      .slice(auditoriasBefore)
      .filter((a) => a.action === "lgpd.art12_notice_sent");
    expect(newValues).toHaveLength(1);
    expect(newValues[0]!.metadata).toMatchObject({ kind: "extension", prorrogou_prazo: true });


    const dueNew = new Date(await column<string>(ORDER_PT_ROUTE, "due_at"));
    expect(dueNew.toISOString()).toMatch(/T00:00:00\.000Z$/);
    expect(dueNew.getTime()).toBeGreaterThan(Date.parse("2020-01-05T00:00:00.000Z"));
    const payload = await column<{ art12?: { dentro_do_prazo?: unknown } }>(
      ORDER_PT_ROUTE,
      "request_payload",
    );
    expect(payload.art12?.dentro_do_prazo).toBeDefined();
  });

  it("PORTUGAL: each outcome comes out ONCE — alternating refusal and extension does not resend or push the deadline", async () => {
    state.orgId = ORG_PT;

    const sentBefore = sent.length;

    const refusal = await callRoute(ORDER_PT_ROUTE, "refusal");
    expect(refusal.status).toBe(200);
    expect(sent.length - sentBefore, "a primeira recusa não saiu").toBe(1);
    const dueAfterOfRefusal = await column<string>(ORDER_PT_ROUTE, "due_at");

    for (const kind of ["extension", "refusal"] as const) {
      const response = await callRoute(ORDER_PT_ROUTE, kind);
      expect(response.status).toBe(200);
      const body = (await response.json()) as { data: { duplicate: boolean } };
      expect(body.data.duplicate, `${kind} repetido saiu como novo`).toBe(true);
    }
    expect(sent.length - sentBefore, "alternar os desfechos reenviou e-mail").toBe(1);
    expect(new Date(await column<string>(ORDER_PT_ROUTE, "due_at")).toISOString()).toBe(
      new Date(dueAfterOfRefusal).toISOString(),
    );
  });
});
