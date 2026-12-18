import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SESSION = {
  id: "sess-1",
  organization_id: "org-1",
  waha_session_name: "default",
  webhook_secret_encrypted: "\\x00",
  status: "WORKING",
  is_warmup_complete: true,
  warmup_started_at: null,
};
const TOKEN = "token-da-rota-de-producao-0001";

interface Op {
  tabela: string;
  op: "insert" | "update" | "select";
  valores?: Record<string, unknown>;
  filtros: Array<[string, unknown]>;
}
const ops: Op[] = [];
/** What the cron's `webhook_events_log` SELECT returns. */
let filePending: Record<string, unknown>[] = [];

let noticeOpen = false;

let updateFailure = false;

let insertNoticeError: { code: string; message: string } | null = null;

function query(table: string, op: Op["op"], values?: Record<string, unknown>) {
  const record: Op = { tabela: table, op, filtros: [], ...(values ? { valores: values } : {}) };
  ops.push(record);
  let returnRows = false;
  const result = () => {
    if (op === "update") {
      if (updateFailure) return { data: null, error: { message: "down" } };
      const id = record.filtros.find(([filter]) => filter === "eq:id")?.[1];
      return { data: returnRows ? filePending.filter((row) => row.id === id) : null, error: null };
    }
    if (op === "insert" && table === "agent_inbox_items" && insertNoticeError)
      return { data: null, error: insertNoticeError };
    if (op === "insert") return { data: { id: `${table}-novo` }, error: null };
    if (table === "webhook_events_log") return { data: filePending, error: null };
    if (table === "agent_inbox_items") return { data: noticeOpen ? { id: "aviso-1" } : null, error: null };
    return { data: null, error: null };
  };
  const q: Record<string, unknown> = {};
  q.or = (filter: string) => {
    record.filtros.push(["or", filter]);
    return q;
  };
  for (const f of ["eq", "neq", "like", "lt", "is", "in"]) {
    q[f] = (col: string, v: unknown) => {
      record.filtros.push([`${f}:${col}`, v]);
      return q;
    };
  }
  q.order = () => q;
  q.limit = () => q;
  q.select = () => {
    returnRows = true;
    return q;
  };
  q.maybeSingle = async () => result();
  q.then = (ok: (r: unknown) => unknown, ko?: (e: unknown) => unknown) =>
    Promise.resolve(result()).then(ok, ko);
  return q;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => ({
      insert: (v: Record<string, unknown>) => query(table, "insert", v),
      update: (v: Record<string, unknown>) => query(table, "update", v),
      select: () => query(table, "select"),
    }),
    rpc: async () => ({ data: "segredo-decifrado-longo", error: null }),
  }),
}));

vi.mock("@/lib/channels/archived", () => ({
  ARCHIVED_AT: "archived_at",
  queryTolerantToMissingArchived: async () => ({ data: SESSION, error: null }),
}));

vi.mock("@/lib/audit", () => ({ audit: async () => undefined }));
vi.mock("@/lib/auth/cron-auth", () => ({ authorizeCron: () => true }));
vi.mock("@/lib/waha/webhook-auth", () => ({
  authenticateWahaWebhook: () => ({ ok: true, signatureVerified: true }),
}));


let script: Array<"ok" | "transitoria" | "permanente"> = [];
let despachos = 0;
vi.mock("@/lib/waha/ingest", async (original) => {
  const ft = await import("@/lib/waha/failure-transient");
  return {
    ...(await original<Record<string, unknown>>()),
    dispatchWahaEvent: async () => {
      despachos += 1;
      const step = script.shift() ?? "ok";
      if (step === "transitoria") {
        throw new ft.TransientIngestionFailure("messages.insert inbound", { code: "57014", message: "timeout" });
      }
      if (step === "permanente") {
        throw new ft.PermanentIngestionFailure("messages.insert inbound", { code: "23502", message: "not null" });
      }
    },
  };
});

import { logger } from "@/lib/logger";
import { POST as postGlobal } from "@/app/api/v1/webhooks/waha/route";
import { POST as postPorToken } from "@/app/api/v1/webhooks/waha/[token]/route";
import { clearSessionCache } from "@/lib/waha/webhook-session";
import { MAX_ATTEMPTS, replayWebhookArchive } from "@/lib/channels/reprocess-webhook-file";
import { createAdminClient } from "@/lib/supabase/admin";
import { MESSAGE_NOT_RECEIVED } from "@/lib/event-log/dead-letter-event-notice";

const EVENT = {
  event: "message",
  session: "default",
  payload: { id: "wamid.OK", from: "5531988887777@c.us", body: "oi" },
};
const order = () =>
  ({
    text: async () => JSON.stringify(EVENT),
    headers: new Headers({ "x-webhook-hmac": "sha512=abc" }),
  }) as never;

const ROUTES = [
  { nome: "global", chamar: () => postGlobal(order()) },
  { nome: "por token", chamar: () => postPorToken(order(), { params: Promise.resolve({ token: TOKEN }) }) },
] as const;

const outcomesRecorded = () =>
  ops.filter((o) => o.tabela === "webhook_events_log" && o.op === "update").map((o) => o.valores);

beforeEach(() => {

  clearSessionCache();
  ops.length = 0;
  script = [];
  despachos = 0;
  filePending = [];
  noticeOpen = false;
  updateFailure = false;
  insertNoticeError = null;
  vi.spyOn(logger, "warn").mockImplementation(() => undefined);
  vi.spyOn(logger, "error").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe.each(ROUTES)("route $name", ({ chamar: call }) => {
  it("bank away for a moment → 503 with Retry-After, and the file is marked for reprocessing", async () => {
    script = ["transitoria"];
    const response = await call();
    expect(response.status).toBe(503);
    expect(response.headers.get("Retry-After")).toBe("5");
    expect(outcomesRecorded()).toEqual([
      expect.objectContaining({ status: "error", error_message: expect.stringMatching(/^transient:/) }),
    ]);
  });

  it("Even without being able to record the outcome (the entire bench was out), he responded 503", async () => {
    script = ["transitoria"];
    updateFailure = true;
    expect((await call()).status).toBe(503);
  });

  it("permanent failure → 200 as before, but the file says `error`, not `processed`", async () => {
    script = ["permanente"];
    const response = await call();
    expect(response.status).toBe(200);
    expect(outcomesRecorded()).toEqual([
      expect.objectContaining({ status: "error", error_message: expect.stringMatching(/^handler:/) }),
    ]);
  });

  it("control: success → 200 and the file becomes `processed`", async () => {
    const response = await call();
    expect(response.status).toBe(200);
    expect(outcomesRecorded()).toEqual([{ status: "processed", error_message: null }]);
  });
});

const row = (id: string, attempts: number, payload: unknown = EVENT) => ({
  id,
  organization_id: "org-1",
  channel_session_id: "sess-1",
  payload_parsed: payload,
  attempts,
  error_message: "transitoria: messages.insert inbound: 57014 timeout",
});
const replay = () => replayWebhookArchive(createAdminClient(), new Date(), "req-cron");
const noticesOpen = () =>
  ops.filter((o) => o.tabela === "agent_inbox_items" && o.op === "insert").map((o) => o.valores);

describe("cron webhook-replay", () => {
  it("only reads current and legacy transient WAHA errors older than the wait", async () => {
    await replay();
    const reading = ops.find((o) => o.tabela === "webhook_events_log" && o.op === "select");
    expect(reading?.filtros).toEqual(
      expect.arrayContaining([
        ["eq:provider", "waha"],
        ["eq:status", "error"],
        ["or", "error_message.like.transient:%,error_message.like.transitoria:%"],
        ["lt:received_at", expect.any(String)],
      ]),
    );
  });

  it("back seat → reprocess and mark `processed`", async () => {
    filePending = [row("l1", 3)];
    const r = await replay();
    expect(r).toEqual({ lidas: 1, processadas: 1, ainda_falhando: 0, desistidas: 0 });
    expect(outcomesRecorded()).toContainEqual({ status: "processed", error_message: null });
  });

  it("still out → make one attempt and don’t give up before the ceiling", async () => {
    filePending = [row("l1", 3)];
    script = ["transitoria"];
    const r = await replay();
    expect(r.ainda_falhando).toBe(1);
    expect(outcomesRecorded()).toContainEqual({ attempts: 4 });
    expect(noticesOpen()).toEqual([]);
  });

  it("on the ceiling → `dead` and ONE notice in the Central, with the family title", async () => {
    filePending = [row("l1", MAX_ATTEMPTS - 1)];
    script = ["transitoria"];
    const r = await replay();
    expect(r.desistidas).toBe(1);
    expect(outcomesRecorded()).toContainEqual(
      expect.objectContaining({ status: "dead", attempts: MAX_ATTEMPTS }),
    );
    expect(noticesOpen()).toEqual([
      expect.objectContaining({
        organization_id: "org-1",
        kind: "event_dead",
        severity: "critical",
        title: MESSAGE_NOT_RECEIVED.titulo,
      }),
    ]);
  });

  it("if the dead write fails, the line is dangling and the warning does not open", async () => {
    filePending = [row("l1", MAX_ATTEMPTS - 1)];
    script = ["transitoria"];
    updateFailure = true;

    const r = await replay();

    expect(outcomesRecorded()).toContainEqual(expect.objectContaining({ status: "dead" }));
    expect(r).toEqual({ lidas: 1, processadas: 0, ainda_falhando: 1, desistidas: 0 });
    expect(noticesOpen()).toEqual([]);
  });

  it("with notice from the same family already opened, do not open another", async () => {
    filePending = [row("l1", MAX_ATTEMPTS - 1)];
    script = ["transitoria"];
    noticeOpen = true;
    await replay();
    expect(noticesOpen()).toEqual([]);
  });

  it("another round opened the warning in the middle (23505 of the 0491 index) → normal outcome, no error in the log", async () => {
    filePending = [row("l1", MAX_ATTEMPTS - 1)];
    script = ["transitoria"];
    insertNoticeError = { code: "23505", message: "duplicate key value violates unique constraint" };
    await replay();
    expect(logger.error).not.toHaveBeenCalledWith("[webhook-replay] aviso na Central falhou", expect.anything());
  });

  it("control: another error in the warning insert continues to go to the log", async () => {
    filePending = [row("l1", MAX_ATTEMPTS - 1)];
    script = ["transitoria"];
    insertNoticeError = { code: "57014", message: "timeout" };
    await replay();
    expect(logger.error).toHaveBeenCalledWith("[webhook-replay] aviso na Central falhou", expect.anything());
  });

  it("file without body (retention already cleared) → `dead` with warning, without calling ingestion", async () => {
    filePending = [row("l1", 0, null)];
    const r = await replay();
    expect(despachos).toBe(0);
    expect(r.desistidas).toBe(1);
    expect(noticesOpen()).toHaveLength(1);
  });

  it("three consecutive failures in the round → stop hammering the bench", async () => {
    filePending = [row("l1", 0), row("l2", 0), row("l3", 0), row("l4", 0), row("l5", 0)];
    script = ["transitoria", "transitoria", "transitoria", "transitoria", "transitoria"];
    const r = await replay();
    expect(despachos).toBe(3);
    expect(r.ainda_falhando).toBe(3);
  });
});
