import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as NextServer from "next/server";
import type * as EntradaAceita from "@/lib/channels/entrada-aceita";

import type * as Credenciais from "@/lib/channels/zernio/credentials";
import type * as Saude from "@/lib/channels/health";

const SECRET = "segredo-da-sessao-longo-o-bastante";
const ACCOUNT_OF_SESSION = "acc_sintetica_desta_sessao";
const OTHER_ACCOUNT = "acc_sintetica_de_outro_numero";
const NUMBER_OF_SESSION = "+5511900000001";

const ops: { tabela: string; op: string; payload?: unknown }[] = [];

function chain(table: string, op: string, payload?: unknown): Record<string, unknown> {
  const proxy: Record<string, unknown> = new Proxy(
    {},
    {
      get(t, prop) {
        if (prop === "maybeSingle" || prop === "single") {
          if (table === "channel_sessions" && op === "select") {
            return async () => ({
              data: {
                id: "sessao-1",
                organization_id: "org-1",
                provider: "zernio",
                display_name: "Número da loja",
                phone_number: NUMBER_OF_SESSION,
                webhook_secret_encrypted: "\\xab",
                archived_at: null,
                zernio_account_id: ACCOUNT_OF_SESSION,
              },
              error: null,
            });
          }
          if (op === "select") return async () => ({ data: null, error: null });
          return async () => ({ data: { id: `${table}-novo` }, error: null });
        }
        if (prop === "then") return (ok: (v: unknown) => unknown) => ok({ data: [], error: null });
        return () => proxy;
      },
    },
  );
  ops.push({ tabela: table, op, payload });
  return proxy;
}

const admin = {
  rpc: async (name: string, args: unknown) => {
    ops.push({ tabela: "rpc", op: name, payload: args });
    return {
      data: name.includes("contact") ? "contato-novo" : name.includes("conversation") ? "conversa-nova" : null,
      error: null,
    };
  },
  from: (table: string) => ({
    select: () => chain(table, "select"),
    insert: (p: unknown) => chain(table, "insert", p),
    update: (p: unknown) => chain(table, "update", p),
    upsert: (p: unknown) => chain(table, "upsert", p),
    delete: () => chain(table, "delete"),
  }),
};

const health = vi.hoisted(() => ({ chamadas: [] as unknown[] }));

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => admin }));
vi.mock("@/lib/webhooks/secrets", () => ({ decryptWebhookSecret: async () => SECRET }));
vi.mock("@/lib/channels/arquivo-de-webhook", () => ({
  abrirArquivoDoWebhook: async () => "arq",
  fecharArquivoDoWebhook: async (_a: unknown, i: unknown, d: unknown) => {
    ops.push({ tabela: "webhook_events_log", op: "fechar", payload: d });
  },
}));
vi.mock("@/lib/channels/zernio/credentials", async (orig) => ({
  ...(await orig<typeof Credenciais>()),
  resolveZernioCreds: vi.fn(async () => null),
}));
vi.mock("@/lib/channels/health", async (orig) => ({
  ...(await orig<typeof Saude>()),
  sincronizarSaudeDaConexao: vi.fn(async (_a: unknown, session: unknown) => {
    health.chamadas.push(session);
    return "aberto";
  }),
}));
const after = vi.hoisted(() => ({ tarefas: [] as Array<() => Promise<unknown>> }));
vi.mock("next/server", async (orig) => ({
  ...(await orig<typeof NextServer>()),
  after: (task: () => Promise<unknown>) => {
    after.tarefas.push(task);
  },
}));
vi.mock("@/lib/channels/entrada-aceita", async (orig) => ({
  ...(await orig<typeof EntradaAceita>()),
  aceitarEntrada: async () => true,
}));

import { POST } from "@/app/api/v1/webhooks/channel/[token]/route";

function order(body: unknown) {
  const raw = JSON.stringify(body);
  const signature = createHmac("sha256", SECRET).update(raw, "utf8").digest("hex");
  return new Request("http://x/api/v1/webhooks/channel/token-de-teste", {
    method: "POST",
    body: raw,
    headers: { "x-zernio-signature": signature, "content-type": "application/json" },
  });
}

const message = (extra: Record<string, unknown>) => ({
  id: "evt_1",
  event: "message.received",
  ...extra,
  message: {
    id: "m_1",
    conversationId: "6a76a2dc4b8fe115e5f6c300",
    platform: "whatsapp",
    platformMessageId: "wamid.SINTETICO",
    direction: "incoming",
    text: "olá",
    attachments: [],
    sender: { phoneNumber: "+5521988887777", name: "Client" },
    sentAt: "2026-09-27T12:00:00.000Z",
  },
});

const eventOfNumber = (number: Record<string, unknown>) => ({
  id: "evt_n",
  event: "whatsapp.number.suspended",
  number: { id: "num_1", ...number, reason: "payment_failed" },
});

async function deliver(body: unknown) {
  const res = await POST(order(body) as never, { params: Promise.resolve({ token: "token-de-teste" }) } as never);
  for (const task of after.tarefas.splice(0)) await task();
  const closed = ops.find((o) => o.tabela === "webhook_events_log")?.payload as { erro?: string | null; status?: string };
  return {
    status: res.status,
    fechado: closed,
    ingeriu: ops.some((o) => o.tabela === "rpc" || (o.tabela === "messages" && o.op !== "select")),
    mexeuNoCanal:
      health.chamadas.length > 0 ||
      ops.some((o) => o.tabela === "agent_inbox_items" && o.op === "insert") ||
      ops.some((o) => o.tabela === "channel_sessions" && o.op === "update"),
  };
}

beforeEach(() => {
  ops.length = 0;
  health.chamadas.length = 0;
});

describe("message: only log in with the account for this session", () => {
  it("control: message with session account Is ingested", async () => {
    const r = await deliver(message({ account: { id: ACCOUNT_OF_SESSION } }));
    expect(r.status).toBe(200);
    expect(r.ingeriu).toBe(true);
  });

  it("message with ANOTHER number's account is not ingested", async () => {
    const r = await deliver(message({ account: { id: OTHER_ACCOUNT } }));
    expect(r.status).toBe(200);
    expect(r.ingeriu).toBe(false);
    expect(r.fechado?.erro).toBe("evento_de_outra_conta");
  });

  it("message WITHOUT an account is not ingested — and is recorded in the file", async () => {
    const r = await deliver(message({}));
    expect(r.status).toBe(200);
    expect(r.ingeriu).toBe(false);
    expect(r.fechado?.erro).toBe("evento_de_outra_conta");
  });
});

describe("number event: only changes the channel when the number is that of this session", () => {
  it("OWN number changes the channel as always", async () => {
    const r = await deliver(eventOfNumber({ phoneNumber: NUMBER_OF_SESSION }));
    expect(r.status).toBe(200);
    expect(health.chamadas).toHaveLength(1);
    expect(health.chamadas[0]).toMatchObject({ id: "sessao-1", status: "FAILED" });
  });

  it("the number itself in another spelling (without `+`) is also the number itself", async () => {
    const r = await deliver(eventOfNumber({ phoneNumber: "5511900000001" }));
    expect(r.mexeuNoCanal).toBe(true);
  });

  it("ANOTHER number does not change the channel or display a warning", async () => {
    const r = await deliver(eventOfNumber({ phoneNumber: "+5521977776666" }));
    expect(r.status).toBe(200);
    expect(r.mexeuNoCanal).toBe(false);
    expect(r.fechado?.erro).toBe("evento_de_outro_numero");
  });

  it("without number to compare: registers, without changing status or opening notice", async () => {
    const r = await deliver(eventOfNumber({}));
    expect(r.status).toBe(200);
    expect(r.mexeuNoCanal).toBe(false);
    expect(r.fechado).toMatchObject({ status: "processed", erro: "numero_sem_comparacao" });
  });
});
