import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as NextServer from "next/server";

import type * as Ingest from "@/lib/channels/zernio/ingest";



type Row = Record<string, unknown>;
const database = vi.hoisted(() => ({
  tabelas: {} as Record<string, Record<string, unknown>[]>,
  seq: 0,

  falhaDeEscrita: {} as Record<string, string>,
  falhaAoDesistir: false,
}));

function filter(rows: Row[], filters: Array<(l: Row) => boolean>): Row[] {
  return rows.filter((l) => filters.every((f) => f(l)));
}

function query(table: string) {
  const filters: Array<(l: Row) => boolean> = [];
  let order: { coluna: string; asc: boolean } | null = null;
  let limit: number | null = null;
  let op: { tipo: "select" } | { tipo: "update"; patch: Row } | { tipo: "insert"; linha: Row } = {
    tipo: "select",
  };

  const run = () => {
    const all = (database.tabelas[table] ??= []);
    if (op.tipo === "insert") {
      if (database.falhaDeEscrita[table]) return { data: null, error: { message: database.falhaDeEscrita[table] } };

      const pattern: Row =
        table === "webhook_events_log"
          ? { received_at: new Date().toISOString(), processed_at: null, valid_signature: null }
          : table === "agent_inbox_items"
            ? { status: "open" }
            : {};
      const newValue = { id: `${table}-${++database.seq}`, ...pattern, ...op.linha };
      all.push(newValue);
      return { data: [{ id: newValue.id }], error: null };
    }
    let target = filter(all, filters);
    if (op.tipo === "update") {
      if (database.falhaDeEscrita[table]) return { data: null, error: { message: database.falhaDeEscrita[table] } };
      if (table === "webhook_events_log" && op.patch.status === "dead" && database.falhaAoDesistir) {
        return { data: null, error: { message: "canceling statement due to statement timeout" } };
      }
      for (const l of target) Object.assign(l, op.patch);
      return { data: target.map((l) => ({ id: l.id })), error: null };
    }
    if (order) {
      const { coluna: column, asc } = order;
      target = [...target].sort((a, b) => (String(a[column]) < String(b[column]) ? -1 : 1) * (asc ? 1 : -1));
    }
    if (limit !== null) target = target.slice(0, limit);
    return { data: target.map((l) => ({ ...l })), error: null };
  };

  const q: Record<string, unknown> = {
    select: () => q,
    insert: (row: Row) => ((op = { tipo: "insert", linha: row }), q),
    update: (patch: Row) => ((op = { tipo: "update", patch }), q),
    eq: (c: string, v: unknown) => (filters.push((l) => l[c] === v), q),
    neq: (c: string, v: unknown) => (filters.push((l) => l[c] !== v), q),
    in: (c: string, vs: unknown[]) => (filters.push((l) => vs.includes(l[c])), q),
    gte: (c: string, v: string) => (filters.push((l) => String(l[c]) >= v), q),
    lt: (c: string, v: string) => (filters.push((l) => String(l[c]) < v), q),
    is: (c: string, v: unknown) => (filters.push((l) => (l[c] ?? null) === v), q),
    like: (c: string, pattern: string) =>
      (filters.push((l) => typeof l[c] === "string" && (l[c] as string).startsWith(pattern.replace(/%$/, ""))), q),
    order: (column: string, o?: { ascending?: boolean }) => ((order = { coluna: column, asc: o?.ascending !== false }), q),
    limit: (n: number) => ((limit = n), q),
    maybeSingle: async () => {
      const r = run();
      return { data: (r.data as Row[] | null)?.[0] ?? null, error: r.error };
    },
    single: async () => {
      const r = run();
      return { data: (r.data as Row[] | null)?.[0] ?? null, error: r.error };
    },
    then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, ko),
  };
  return q;
}


const rpcs = vi.hoisted(() => ({ chamadas: [] as Array<{ fn: string; args: Record<string, unknown> }> }));
const admin = {
  from: (table: string) => query(table),
  rpc: async (fn: string, args: Record<string, unknown>) => {
    rpcs.chamadas.push({ fn, args });
    if (fn === "fn_mark_conversation_message") {
      const conversation = (database.tabelas.conversations ?? []).find((c) => c.id === args.p_conv);
      if (conversation) {
        conversation.last_message_at = args.p_at;
        conversation.last_inbound_at = args.p_at;
        conversation.unread_count_for_assignee = Number(conversation.unread_count_for_assignee ?? 0) + 1;
      }
    }
    return { data: null, error: null };
  },
};

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => admin }));
vi.mock("@/lib/channels/archived", () => ({
  ARCHIVED_AT: "archived_at",

  queryTolerantToMissingArchived: async (withFile: () => Promise<unknown>) => withFile(),
}));
vi.mock("@/lib/webhooks/secrets", () => ({ decryptWebhookSecret: async () => SECRET }));
const audit = vi.hoisted(() => ({ linhas: [] as Array<Record<string, unknown>> }));
vi.mock("@/lib/audit", () => ({
  audit: async (row: Record<string, unknown>) => {
    audit.linhas.push(row);
  },
}));
vi.mock("@/lib/auth/cron-auth", () => ({ authorizeCron: () => true }));


const followUp = vi.hoisted(() => ({ opcoes: [] as Array<{ semAcordar?: boolean } | undefined> }));
vi.mock("@/lib/followup/reactivity", () => ({
  createSupabaseReactivityClient: () => ({}),
  applyReactivityEvent: async (cLocal: unknown, rLocal: unknown, andLocal: unknown, options?: { semAcordar?: boolean }) => {
    followUp.opcoes.push(options);
    return { matched: false, reacted: 0 };
  },
}));
vi.mock("@/lib/campanhas/resposta", () => ({
  aplicarRespostaNaCampanha: async () => ({ atribuiu: false, optOut: 0 }),
}));

const after = vi.hoisted(() => ({ tarefas: [] as Array<() => Promise<unknown>> }));
vi.mock("next/server", async (orig) => ({
  ...(await orig<typeof NextServer>()),
  after: (task: () => Promise<unknown>) => {
    after.tarefas.push(task);
  },
}));
async function runAfter(): Promise<void> {
  for (const task of after.tarefas.splice(0)) await task();
}


const ingestao = vi.hoisted(() => ({
  chamadas: 0,

  retomadas: [] as Array<boolean | undefined>,
  demoraMs: 0,
  falhasRestantes: 0,

  mensagens: new Set<string>(),
}));
vi.mock("@/lib/channels/zernio/ingest", async (orig) => ({
  ...(await orig<typeof Ingest>()),
  aplicarEdicaoZernio: async () => "aplicado",
  ingestZernioInbound: async (
    _a: unknown,
    input: { organizationId: string; retomada?: boolean; payload: { message: { platformMessageId: string } } },
  ) => {
    ingestao.chamadas += 1;
    ingestao.retomadas.push(input.retomada);
    if (ingestao.demoraMs > 0) await new Promise((r) => setTimeout(r, ingestao.demoraMs));
    if (ingestao.falhasRestantes > 0) {
      ingestao.falhasRestantes -= 1;
      throw new Error("zernio_ingest_insert_failed: canceling statement due to statement timeout");
    }
    const key = `${input.organizationId}:${input.payload.message.platformMessageId}`;
    if (ingestao.mensagens.has(key)) return { status: "duplicate", conversationId: "conv-1" };
    ingestao.mensagens.add(key);
    return { status: "ingested", conversationId: "conv-1", messageId: `msg-${ingestao.mensagens.size}` };
  },
}));

import { POST } from "@/app/api/v1/webhooks/channel/[token]/route";
import { GET as cronWebhookReplay } from "@/app/api/v1/cron/webhook-replay/route";
import {
  ESPERA_DA_ENTRADA_MS,
  JANELA_DA_ENTRADA_MS,
  reprocessarEntradasAceitas,
} from "@/lib/channels/reprocessar-entradas-aceitas";
import { MAX_TENTATIVAS } from "@/lib/channels/reprocessar-arquivo-de-webhook";
import {
  MENSAGEM_DO_NUMERO_OFICIAL_QUE_NAO_ENTROU,
  MENSAGEM_DO_NUMERO_OFICIAL_SEM_ATENDIMENTO,
} from "@/lib/event-log/aviso-de-evento-morto";
import { avisarEventoMorto } from "@/lib/event-log/drain";
import { esquecerRetrato, RECURSOS_DO_CRON, semearRetrato, type RecursoDoCron } from "@/lib/cron/piso-ocioso";

const SECRET = "segredo-da-sessao-longo-o-bastante";
const ACCOUNT = "acc_sintetica_desta_sessao";
const SESSION = {
  id: "sessao-1",
  organization_id: "org-1",
  provider: "zernio",
  display_name: "Número oficial",
  phone_number: "+5511900000002",
  webhook_secret_encrypted: "\\xab",
  webhook_path_token: "token-de-teste",
  archived_at: null,
  zernio_account_id: ACCOUNT,
};

const message = (wamid = "wamid.SINTETICO", text = "oi, vocês entregam?") => ({
  id: "evt_1",
  event: "message.received",
  account: { id: ACCOUNT },
  message: {
    id: "m_1",
    conversationId: "6a76a2dc4b8fe115e5f6c300",
    platform: "whatsapp",
    platformMessageId: wamid,
    direction: "incoming",
    text: text,
    attachments: [],
    sender: { phoneNumber: "+5511900000003", name: "Client" },
    sentAt: "2026-10-27T12:00:00.000Z",
  },
});

function orderLocal(body: unknown) {
  const raw = JSON.stringify(body);
  return new Request("http://x/api/v1/webhooks/channel/token-de-teste", {
    method: "POST",
    body: raw,
    headers: {
      "x-zernio-signature": createHmac("sha256", SECRET).update(raw, "utf8").digest("hex"),
      "content-type": "application/json",
    },
  });
}

const deliver = (body: unknown) =>
  POST(orderLocal(body) as never, { params: Promise.resolve({ token: "token-de-teste" }) } as never);

const file = () => (database.tabelas.webhook_events_log ?? []) as Row[];
const notices = () => (database.tabelas.agent_inbox_items ?? []) as Row[];


function rowAccept(now: Date, ageMs: number, extra: Row = {}): Row {
  const body = JSON.stringify(message(String(extra.wamid ?? "wamid.SINTETICO"), extra.texto as string | undefined));
  const l: Row = {
    id: `arq-${++database.seq}`,
    organization_id: "org-1",
    channel_session_id: "sessao-1",
    provider: "zernio",
    raw_body: body,
    payload_parsed: JSON.parse(body),
    status: "received",
    valid_signature: true,
    attempts: 0,
    error_message: null,
    received_at: new Date(now.getTime() - ageMs).toISOString(),
    processed_at: null,
    ...extra,
  };
  delete l.wamid;
  delete l.texto;
  (database.tabelas.webhook_events_log ??= []).push(l);
  return l;
}

const EXPIRED = JANELA_DA_ENTRADA_MS + 60_000;
const ORDER_OF_SAIR = "parar";
const SENT_IN = message().message.sentAt;

const contact = () => database.tabelas.contacts![0]! as Row;
const conversation = () => database.tabelas.conversations![0]! as Row;
const blocks = () => audit.linhas.filter((l) => l.action === "contact.blocked");
const despachos = () =>
  rpcs.chamadas.filter((c) => c.fn === "emit_event" && c.args.p_event_type === "ai_agent.dispatch_requested");

function seedRecord(extra: Row = {}): void {
  database.tabelas.contacts = [
    { id: "ct-1", organization_id: "org-1", phone_number: "+5511900000003", is_blocked: false, ...extra },
  ];
}

const conversationOfRecord = (): Row => ({
  id: "cv-1",
  organization_id: "org-1",
  channel_session_id: "sessao-1",
  provider_conversation_id: message().message.conversationId,
  contact_id: "ct-1",
  last_message_at: null,
  unread_count_for_assignee: 0,
});


function seedMessageInCrm(options: { marco?: boolean; direction?: string } = {}): void {
  seedRecord();
  database.tabelas.conversations = [conversationOfRecord()];
  database.tabelas.messages = [
    {
      id: "m1",
      organization_id: "org-1",
      external_id: "wamid.SINTETICO",
      conversation_id: "cv-1",
      contact_id: "ct-1",
      direction: options.direction ?? "inbound",
      sent_at: SENT_IN,
    },
  ];
  if (options.marco) {
    database.tabelas.event_log = [
      {
        id: "ev-1",
        organization_id: "org-1",
        entity_kind: "message",
        entity_id: "m1",
        event_type: "ai_agent.dispatch_requested",
      },
    ];
  }
}

beforeEach(() => {


  esquecerRetrato();
  semearRetrato(Object.fromEntries(RECURSOS_DO_CRON.map((r) => [r, true])) as Record<RecursoDoCron, boolean>);
  database.tabelas = { channel_sessions: [{ ...SESSION }] };
  database.seq = 0;
  database.falhaDeEscrita = {};
  database.falhaAoDesistir = false;
  after.tarefas.length = 0;
  ingestao.chamadas = 0;
  ingestao.retomadas.length = 0;
  ingestao.demoraMs = 0;
  ingestao.falhasRestantes = 0;
  ingestao.mensagens.clear();
  audit.linhas.length = 0;
  rpcs.chamadas.length = 0;
  followUp.opcoes.length = 0;
});

describe("the route responds before processing", () => {
  it("with ingestion taking 2 s, the response comes out without waiting for it", async () => {
    ingestao.demoraMs = 2_000;

    const t0 = performance.now();
    const response = await deliver(message());
    const ms = performance.now() - t0;

    expect(response.status).toBe(200);

    expect(ms, `a resposta levou ${ms.toFixed(0)} ms`).toBeLessThan(500);
    expect((await response.json()).data).toEqual({ status: "accepted" });
    expect(ingestao.chamadas, "a resposta esperou a ingestão").toBe(0);

    expect(file()).toHaveLength(1);
    expect(file()[0]).toMatchObject({ status: "received", valid_signature: true, processed_at: null });
  });

  it("ingestion runs after the response, and closes the line as processed", async () => {
    await deliver(message());
    expect(after.tarefas).toHaveLength(1);

    await runAfter();

    expect(ingestao.chamadas).toBe(1);
    expect(ingestao.retomadas, "a entrada ao vivo não pode retomar efeitos").toEqual([false]);
    expect(ingestao.mensagens.size).toBe(1);
    expect(file()[0]).toMatchObject({ status: "processed", valid_signature: true });
    expect(file()[0]!.processed_at).toEqual(expect.any(String));
  });

  it("ingestion that fails after the response leaves the line dangling, with the 1st attempt counted", async () => {
    ingestao.falhasRestantes = 1;
    await deliver(message());
    await runAfter();

    expect(file()[0]).toMatchObject({ status: "received", valid_signature: true, attempts: 1, processed_at: null });
    expect(String(file()[0]!.error_message)).toContain("statement timeout");
  });

  it("the file did not write: 503 with Retry-After, nothing scheduled, nothing ingested", async () => {
    database.falhaDeEscrita = { webhook_events_log: "connection refused" };

    const response = await deliver(message());

    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("5");
    expect(after.tarefas).toHaveLength(0);
    expect(ingestao.chamadas).toBe(0);
  });

  it("the file saved but was not marked as accepted: 503, and the line is not pending", async () => {

    const original = admin.from;
    admin.from = (table: string) => {
      const q = original(table) as Record<string, unknown>;
      if (table !== "webhook_events_log") return q;
      const update = q.update as (p: Row) => unknown;
      q.update = (p: Row) => {
        if (p.valid_signature === true && !("status" in p)) {
          return { eq: () => ({ eq: () => ({ select: async () => ({ data: null, error: { message: "down" } }) }) }) };
        }
        return update(p);
      };
      return q;
    };
    try {
      const response = await deliver(message());
      expect(response.status).toBe(503);
      expect(after.tarefas).toHaveLength(0);
      expect(ingestao.chamadas).toBe(0);
      expect(file()[0]).toMatchObject({ status: "error", error_message: "nao_aceita_reentrega_pedida" });
    } finally {
      admin.from = original;
    }
  });

  it("event that is not new message keeps responding AFTER processing", async () => {

    const status = { ...message(), event: "message.delivered" };
    const response = await deliver(status);
    expect(response.status).toBe(200);
    expect(after.tarefas).toHaveLength(0);
    expect(file()[0]).toMatchObject({ status: "processed" });
  });
});

describe("cron reprocesses the accepted input that was left in the middle", () => {
  it("the container restarted before after(): cron reprocesses ONCE, and the message enters once", async () => {
    const receivedIn = Date.now();
    await deliver(message());
    after.tarefas.length = 0;

    const tenMinAfter = new Date(receivedIn + 10 * 60_000);
    const r1 = await reprocessarEntradasAceitas(admin as never, tenMinAfter);
    expect(r1).toEqual({ lidas: 1, processadas: 1, ainda_falhando: 0, desistidas: 0 });

    const r2 = await reprocessarEntradasAceitas(admin as never, new Date(tenMinAfter.getTime() + 60_000));
    expect(r2.lidas, "a rodada seguinte releu a linha já processada").toBe(0);

    expect(ingestao.chamadas).toBe(1);
    expect(ingestao.retomadas, "o cron não pediu a retomada dos efeitos").toEqual([true]);
    expect(ingestao.mensagens.size).toBe(1);
    expect(file()[0]).toMatchObject({ status: "processed", attempts: 1 });
  });

  it("the message had already arrived (after() died when closing the line): reprocessing does not duplicate", async () => {
    const now = new Date();
    ingestao.mensagens.add("org-1:wamid.SINTETICO");
    rowAccept(now, 10 * 60_000);

    const r = await reprocessarEntradasAceitas(admin as never, now);

    expect(r.processadas).toBe(1);
    expect(ingestao.mensagens.size, "a mensagem foi gravada duas vezes").toBe(1);
    expect(file()[0]).toMatchObject({ status: "processed" });
  });

  it("recent line is not touched: the after() of the request itself may still be running", async () => {
    const now = new Date();
    rowAccept(now, ESPERA_DA_ENTRADA_MS - 60_000);

    const r = await reprocessarEntradasAceitas(admin as never, now);

    expect(r.lidas).toBe(0);
    expect(ingestao.chamadas).toBe(0);
    expect(file()[0]).toMatchObject({ status: "received", attempts: 0 });
  });

  it("does not ring unaccepted line, from another channel or already processed", async () => {
    const now = new Date();
    rowAccept(now, JANELA_DA_ENTRADA_MS + 60_000, { wamid: "w.velha-nao-aceita", valid_signature: null });
    rowAccept(now, 10 * 60_000, { wamid: "w.nao-aceita", valid_signature: null });
    rowAccept(now, 10 * 60_000, { wamid: "w.outro-canal", provider: "waha" });
    rowAccept(now, 10 * 60_000, { wamid: "w.processada", status: "processed" });

    const r = await reprocessarEntradasAceitas(admin as never, now);

    expect(r.lidas).toBe(0);
    expect(ingestao.chamadas).toBe(0);
    expect(file().map((l) => l.attempts)).toEqual([0, 0, 0, 0]);
  });

  it("⭐ passed the window without finishing: do not ingest, become `dead` and open the warning", async () => {
    const now = new Date();
    rowAccept(now, JANELA_DA_ENTRADA_MS + 60_000, { attempts: 2 });

    const r = await reprocessarEntradasAceitas(admin as never, now);

    expect(r).toEqual({ lidas: 1, processadas: 0, ainda_falhando: 0, desistidas: 1 });
    expect(ingestao.chamadas, "responderia uma mensagem velha").toBe(0);
    expect(file()[0]).toMatchObject({ status: "dead", attempts: 2 });
    expect(notices()).toHaveLength(1);
    expect(notices()[0]).toMatchObject({ title: MENSAGEM_DO_NUMERO_OFICIAL_QUE_NAO_ENTROU.titulo });
    expect(String(notices()[0]!.body)).toContain("past the reprocessing window without finishing");
  });

  it("⭐ passed the window with the message already in the CRM (only the closing failed): closes, without false warning", async () => {
    const now = new Date();
    seedMessageInCrm({ marco: true });
    rowAccept(now, JANELA_DA_ENTRADA_MS + 60_000);

    const r = await reprocessarEntradasAceitas(admin as never, now);

    expect(r).toMatchObject({ processadas: 1, desistidas: 0 });
    expect(file()[0]).toMatchObject({ status: "processed", error_message: "vencida_com_a_mensagem_no_crm" });
    expect(notices()).toHaveLength(0);
  });

  it("passed the window and the same message exists in ANOTHER organization: it is still lost here", async () => {
    const now = new Date();
    database.tabelas.messages = [{ id: "m1", organization_id: "org-2", external_id: "wamid.SINTETICO" }];
    rowAccept(now, JANELA_DA_ENTRADA_MS + 60_000);

    await reprocessarEntradasAceitas(admin as never, now);

    expect(file()[0]).toMatchObject({ status: "dead" });
    expect(notices()).toHaveLength(1);
  });

  it("⭐ expired with request to leave and effects not run: blocks, without waking the agent, and warns", async () => {
    const now = new Date();
    seedMessageInCrm();
    rowAccept(now, EXPIRED, { texto: ORDER_OF_SAIR });

    const r = await reprocessarEntradasAceitas(admin as never, now);

    expect(r).toMatchObject({ processadas: 1, desistidas: 0 });
    expect(contact()).toMatchObject({ is_blocked: true, blocked_reason: "stop_keyword" });
    expect(blocks(), "o pedido de sair não foi auditado uma vez").toHaveLength(1);
    expect(ingestao.chamadas, "a ingestão reprocessou uma mensagem velha").toBe(0);
    expect(despachos(), "acordou o agente seis horas depois").toHaveLength(0);
    expect(followUp.opcoes).toEqual([{ semAcordar: true }]);
    expect(conversation()).toMatchObject({ unread_count_for_assignee: 1, last_message_at: SENT_IN });
    expect(file()[0]).toMatchObject({ status: "processed", error_message: "vencida_efeitos_sem_ia" });
    expect(notices()).toHaveLength(1);
    expect(notices()[0]).toMatchObject({ title: MENSAGEM_DO_NUMERO_OFICIAL_SEM_ATENDIMENTO.titulo });
    expect(String(notices()[0]!.body)).toMatch(/A customer wrote to the official number and the message is in the Inbox, but its processing stopped halfway and the deadline to resume it passed\./);
  });

  it("⭐ the line that returns (closing failed) does not repeat audit, read or warn", async () => {
    const now = new Date();
    seedMessageInCrm();
    rowAccept(now, EXPIRED, { texto: ORDER_OF_SAIR });

    await reprocessarEntradasAceitas(admin as never, now);
    Object.assign(file()[0]!, { status: "received", error_message: null });
    await reprocessarEntradasAceitas(admin as never, now);

    expect(blocks()).toHaveLength(1);
    expect(conversation()).toMatchObject({ unread_count_for_assignee: 1 });
    expect(notices()).toHaveLength(1);
    expect(despachos()).toHaveLength(0);
  });

  it("⭐ achieved with the milestone: the effects have already run, and nothing is repeated", async () => {
    const now = new Date();
    seedMessageInCrm({ marco: true });
    rowAccept(now, EXPIRED, { texto: ORDER_OF_SAIR });

    await reprocessarEntradasAceitas(admin as never, now);

    expect(file()[0]).toMatchObject({ status: "processed", error_message: "vencida_com_a_mensagem_no_crm" });
    expect(contact()).toMatchObject({ is_blocked: false });
    expect(audit.linhas).toHaveLength(0);
    expect(rpcs.chamadas).toHaveLength(0);
    expect(followUp.opcoes).toHaveLength(0);
    expect(conversation()).toMatchObject({ unread_count_for_assignee: 0 });
    expect(notices()).toHaveLength(0);
  });

  it("without the marker, but with the conversation already stamped: unread does not add up", async () => {
    const now = new Date();
    seedMessageInCrm();
    Object.assign(conversation(), { last_message_at: SENT_IN, unread_count_for_assignee: 1 });
    rowAccept(now, EXPIRED);

    await reprocessarEntradasAceitas(admin as never, now);

    expect(conversation()).toMatchObject({ unread_count_for_assignee: 1 });
    expect(file()[0]).toMatchObject({ status: "processed", error_message: "vencida_efeitos_sem_ia" });
  });

  it("Those who were already blocked do not receive a second audit", async () => {
    const now = new Date();
    seedMessageInCrm();
    Object.assign(contact(), { is_blocked: true, blocked_reason: "stop_keyword" });
    rowAccept(now, EXPIRED, { texto: ORDER_OF_SAIR });

    await reprocessarEntradasAceitas(admin as never, now);

    expect(blocks()).toHaveLength(0);
    expect(file()[0]).toMatchObject({ status: "processed" });
  });

  it("expired output in CRM is the echo of the sending: closes without effect and without warning", async () => {
    const now = new Date();
    seedMessageInCrm({ direction: "outbound" });
    rowAccept(now, EXPIRED, { texto: ORDER_OF_SAIR });

    await reprocessarEntradasAceitas(admin as never, now);

    expect(file()[0]).toMatchObject({ status: "processed", error_message: "vencida_com_a_mensagem_no_crm" });
    expect(contact()).toMatchObject({ is_blocked: false });
    expect(notices()).toHaveLength(0);
  });

  it("the opt-out did not save: the winning line does not close, and the next round blocks", async () => {
    const now = new Date();
    seedMessageInCrm();
    rowAccept(now, EXPIRED, { texto: ORDER_OF_SAIR });

    database.falhaDeEscrita.contacts = "canceling statement due to statement timeout";
    await reprocessarEntradasAceitas(admin as never, now);
    expect(file()[0]).toMatchObject({ status: "received" });
    expect(notices()).toHaveLength(0);

    delete database.falhaDeEscrita.contacts;
    await reprocessarEntradasAceitas(admin as never, now);
    expect(contact()).toMatchObject({ is_blocked: true });
    expect(file()[0]).toMatchObject({ status: "processed" });
  });

  it("⭐ line `dead` due to expiration date with request to leave: blocks the form found on the phone", async () => {
    const now = new Date();
    seedRecord();
    rowAccept(now, EXPIRED, { texto: ORDER_OF_SAIR });

    await reprocessarEntradasAceitas(admin as never, now);

    expect(file()[0]).toMatchObject({ status: "dead" });
    expect(contact()).toMatchObject({ is_blocked: true, blocked_reason: "stop_keyword" });
    expect(blocks()).toHaveLength(1);
    expect(notices()[0]).toMatchObject({ title: MENSAGEM_DO_NUMERO_OFICIAL_QUE_NAO_ENTROU.titulo });
    expect(despachos()).toHaveLength(0);
  });

  it("⭐ line `dead` on the ceiling with a request to leave: blocks the token found by the thread", async () => {
    const now = new Date();
    seedRecord({ phone_number: null });
    database.tabelas.conversations = [conversationOfRecord()];
    rowAccept(now, 10 * 60_000, { texto: ORDER_OF_SAIR, attempts: MAX_TENTATIVAS - 1 });
    ingestao.falhasRestantes = 99;

    await reprocessarEntradasAceitas(admin as never, now);

    expect(file()[0]).toMatchObject({ status: "dead", attempts: MAX_TENTATIVAS });
    expect(contact()).toMatchObject({ is_blocked: true });
  });

  it("line `dead` without a request to leave, or with a record in ANOTHER organization: no one is blocked", async () => {
    const now = new Date();
    seedRecord();
    rowAccept(now, EXPIRED);
    await reprocessarEntradasAceitas(admin as never, now);
    expect(contact()).toMatchObject({ is_blocked: false });

    contact().organization_id = "org-2";
    file().length = 0;
    rowAccept(now, EXPIRED, { texto: ORDER_OF_SAIR });
    await reprocessarEntradasAceitas(admin as never, now);
    expect(file()[0]).toMatchObject({ status: "dead" });
    expect(contact()).toMatchObject({ is_blocked: false });
  });

  it("OUTPUT line `dead`: the team wrote «stop», and the client is not blocked", async () => {
    const now = new Date();
    seedRecord();
    const base = message("wamid.SINTETICO", ORDER_OF_SAIR);
    const output = {
      ...base,
      event: "message.sent",
      message: { ...base.message, direction: "outgoing" },
      conversation: { participantId: "+5511900000003" },
    };
    rowAccept(now, EXPIRED, { raw_body: JSON.stringify(output), payload_parsed: output });

    await reprocessarEntradasAceitas(admin as never, now);

    expect(file()[0]).toMatchObject({ status: "dead" });
    expect(contact()).toMatchObject({ is_blocked: false });
  });

  it("the block on the line that was going to die failed: it doesn't die, and the next round blocks", async () => {
    const now = new Date();
    seedRecord();
    rowAccept(now, EXPIRED, { texto: ORDER_OF_SAIR });

    database.falhaDeEscrita.contacts = "canceling statement due to statement timeout";
    await reprocessarEntradasAceitas(admin as never, now);
    expect(file()[0]).toMatchObject({ status: "received" });

    delete database.falhaDeEscrita.contacts;
    await reprocessarEntradasAceitas(admin as never, now);
    expect(file()[0]).toMatchObject({ status: "dead" });
    expect(contact()).toMatchObject({ is_blocked: true });
  });

  it("the unanswered message warning does not silence other tasks that stop trying", async () => {
    database.tabelas.agent_inbox_items = [
      {
        id: "a1",
        organization_id: "org-1",
        kind: "event_dead",
        status: "open",
        title: MENSAGEM_DO_NUMERO_OFICIAL_SEM_ATENDIMENTO.titulo,
      },
    ];

    await avisarEventoMorto(
      admin as never,
      { id: "e1", organization_id: "org-1", event_type: "qualquer", attempts: 5 },
      "falhou",
    );

    expect(notices()).toHaveLength(2);
  });

  it("passed the window without a body: there is no way to check, so let us know", async () => {
    const now = new Date();
    rowAccept(now, JANELA_DA_ENTRADA_MS + 60_000, { raw_body: null });

    await reprocessarEntradasAceitas(admin as never, now);

    expect(file()[0]).toMatchObject({ status: "dead" });
    expect(notices()).toHaveLength(1);
  });

  it("the expired line does not take the turn of the recent one, and the next round does not reread it", async () => {
    const now = new Date();
    rowAccept(now, JANELA_DA_ENTRADA_MS + 60_000, { wamid: "w.velha" });
    rowAccept(now, 10 * 60_000, { wamid: "w.recente" });

    const r1 = await reprocessarEntradasAceitas(admin as never, now);
    expect(r1).toEqual({ lidas: 2, processadas: 1, ainda_falhando: 0, desistidas: 1 });
    expect(file().map((l) => l.status)).toEqual(["dead", "processed"]);

    const r2 = await reprocessarEntradasAceitas(admin as never, now);
    expect(r2.lidas).toBe(0);
    expect(notices()).toHaveLength(1);
  });

  it("two overlapping rounds only count one withdrawal from the same won line", async () => {
    const now = new Date();
    rowAccept(now, JANELA_DA_ENTRADA_MS + 60_000);

    const rodadas = await Promise.all([
      reprocessarEntradasAceitas(admin as never, now),
      reprocessarEntradasAceitas(admin as never, now),
    ]);

    expect(rodadas.map((r) => r.lidas)).toEqual([1, 1]);
    expect(rodadas.reduce((total, r) => total + r.desistidas, 0)).toBe(1);
    expect(file()[0]).toMatchObject({ status: "dead" });
    expect(notices()).toHaveLength(1);
  });

  it("dead write fails at ceiling and next round recovers message without loss warning", async () => {
    const now = new Date();
    rowAccept(now, 10 * 60_000, { attempts: MAX_TENTATIVAS - 1 });
    ingestao.falhasRestantes = 1;
    database.falhaAoDesistir = true;

    const r1 = await reprocessarEntradasAceitas(admin as never, now);
    expect(file()[0]).toMatchObject({ status: "received", attempts: MAX_TENTATIVAS });
    expect(r1).toMatchObject({ ainda_falhando: 1, desistidas: 0 });
    expect(notices()).toHaveLength(0);

    database.falhaAoDesistir = false;
    const r2 = await reprocessarEntradasAceitas(admin as never, now);
    expect(r2).toMatchObject({ processadas: 1, desistidas: 0 });
    expect(file()[0]).toMatchObject({ status: "processed" });
    expect(ingestao.mensagens.size).toBe(1);
    expect(notices()).toHaveLength(0);
  });

  it("two overlapping rounds do not process the same line with the same reading", async () => {
    const now = new Date();
    rowAccept(now, 10 * 60_000);
    ingestao.demoraMs = 50;

    const [a, b] = await Promise.all([
      reprocessarEntradasAceitas(admin as never, now),
      reprocessarEntradasAceitas(admin as never, now),
    ]);

    expect(a.processadas + b.processadas).toBe(1);
    expect(ingestao.chamadas).toBe(1);
  });

  it("failure that repeats itself: adds up attempts and, at the ceiling, becomes `dead` with ONE warning at the Central", async () => {
    const now = new Date();
    rowAccept(now, 10 * 60_000, { attempts: MAX_TENTATIVAS - 2 });
    ingestao.falhasRestantes = 99;

    const r1 = await reprocessarEntradasAceitas(admin as never, now);
    expect(r1).toMatchObject({ ainda_falhando: 1, desistidas: 0 });
    expect(file()[0]).toMatchObject({ status: "received", attempts: MAX_TENTATIVAS - 1 });
    expect(notices()).toHaveLength(0);

    const r2 = await reprocessarEntradasAceitas(admin as never, now);
    expect(r2).toMatchObject({ ainda_falhando: 0, desistidas: 1 });
    expect(file()[0]).toMatchObject({ status: "dead", attempts: MAX_TENTATIVAS });
    expect(notices()).toHaveLength(1);
    expect(notices()[0]).toMatchObject({
      kind: "event_dead",
      severity: "critical",
      title: MENSAGEM_DO_NUMERO_OFICIAL_QUE_NAO_ENTROU.titulo,
    });
    expect(String(notices()[0]!.body)).toMatch(/^A customer wrote to the official number, but the message couldn't be saved, even after several attempts\./);

    expect(String(notices()[0]!.body)).toContain("check the conversations from that time in the number's provider dashboard and reply there.");
    expect(String(notices()[0]!.body)).toContain("marque-o como resolvido");
    expect(String(notices()[0]!.body)).toContain(`${MAX_TENTATIVAS} tentativas`);


    rowAccept(now, 10 * 60_000, { wamid: "w.outra", attempts: MAX_TENTATIVAS - 1 });
    await reprocessarEntradasAceitas(admin as never, now);
    expect(notices()).toHaveLength(1);
  });

  it("channel archived after acceptance: withdraw without ingesting and without warning", async () => {
    const now = new Date();
    database.tabelas.channel_sessions![0]!.archived_at = "2026-10-27T00:00:00.000Z";
    rowAccept(now, 10 * 60_000);

    const r = await reprocessarEntradasAceitas(admin as never, now);

    expect(r.desistidas).toBe(1);
    expect(ingestao.chamadas).toBe(0);
    expect(file()[0]).toMatchObject({ status: "dead" });
    expect(notices()).toHaveLength(0);
  });

  it("the cron route runs this half and only audits the round that did something", async () => {

    rowAccept(new Date(), 10 * 60_000);
    const call = () => cronWebhookReplay(new Request("http://x/api/v1/cron/webhook-replay") as never);

    const r1 = await call();
    expect(r1.status).toBe(200);
    expect((await r1.json()).data.entradas_aceitas).toMatchObject({ lidas: 1, processadas: 1 });
    expect(ingestao.chamadas).toBe(1);
    expect(audit.linhas).toHaveLength(1);
    expect(audit.linhas[0]).toMatchObject({
      action: "webhook.replay_run",
      metadata: { entradas_aceitas: { processadas: 1 } },
    });


    const r2 = await call();
    expect((await r2.json()).data.entradas_aceitas).toMatchObject({ lidas: 0 });
    expect(audit.linhas).toHaveLength(1);
  });

  it("the round ends after the deadline, and the line that remains is from the next round", async () => {
    const now = new Date();
    rowAccept(now, 12 * 60_000, { wamid: "w.1" });
    rowAccept(now, 11 * 60_000, { wamid: "w.2" });
    let t = 0;

    const clock = () => (t += 15_000);

    const r = await reprocessarEntradasAceitas(admin as never, now, { relogio: clock });

    expect(r.processadas).toBe(1);
    expect(file().map((l) => l.status)).toEqual(["processed", "received"]);
  });
});
