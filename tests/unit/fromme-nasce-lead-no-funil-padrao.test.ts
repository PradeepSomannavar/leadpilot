import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";



const envMock: Record<string, string> = {
  ANTHROPIC_API_KEY: "sk-ant-teste",
  AI_GATEWAY_API_KEY: "",
  AI_GATEWAY_BASE_URL: "",
  OPENROUTER_API_KEY: "",
  OPENROUTER_BASE_URL: "",
  OPENAI_API_KEY: "",
};
vi.mock("@/lib/env", () => ({
  get env() {
    return envMock;
  },
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}), isServiceRoleConfigured: () => false }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/channels/health", () => ({ sincronizarSaudeDaConexao: vi.fn(async () => {}) }));

import { logger } from "@/lib/logger";
import { rotuloDoContato } from "@/lib/contacts/rotulo-do-contato";
import { dispatchWahaEvent } from "@/lib/waha/ingest";

const ORG = "org-1";
const SESSION = { id: "sess-1", organization_id: ORG, is_warmup_complete: true, warmup_started_at: null };

interface Scene {

  funilPadrao: boolean;

  leadAberto: boolean;
  leadFechado?: boolean;

  jaRegistrada: boolean;
  ecoEmVoo?: boolean;
  rpcs: Array<{ nome: string; args: Record<string, unknown> }>;
  inserts: Record<string, Array<Record<string, unknown>>>;
  conversationUpdates: Array<Record<string, unknown>>;
}

function newScene(parcial: Partial<Scene> = {}): Scene {
  return {
    funilPadrao: true,
    leadAberto: false,
    jaRegistrada: false,
    rpcs: [],
    inserts: {},
    conversationUpdates: [],
    ...parcial,
  };
}

const CONTACT_NEW = {
  is_blocked: false,
  is_personal: false,
  display_name: null,
  name: null,
  phone_number: "5511999999999",
  source: null,
  source_metadata: null,
  first_service_at: null,
};

interface Options {

  rpcQueFalha?: string;
}

function makeAdmin(c: Scene, options: Options = {}) {
  const table = (name: string) => {
    let selectCols = "";
    const filters: Record<string, unknown> = {};
    let mode: "select" | "insert" | "update" = "select";

    let decisionOfEcho = false;

    const answer = (): { data: unknown; error: null } => {
      if (name === "messages" && mode === "select") {

        return { data: c.jaRegistrada ? { id: "eco" } : null, error: null };
      }
      if (name === "messages" && mode === "insert") return { data: { id: "msg-nova" }, error: null };
      if (name === "conversations" && selectCols.includes("bot_silenced_until")) {
        return { data: { bot_silenced_until: null }, error: null };
      }
      if (name === "contacts" && mode === "select") return { data: CONTACT_NEW, error: null };
      if (name === "crm_pipelines") return { data: c.funilPadrao ? { id: "funil-padrao" } : null, error: null };
      if (name === "crm_stages") return { data: c.funilPadrao ? { id: "etapa-1" } : null, error: null };
      if (name === "crm_leads" && mode === "select") {


        const found = filters.status === "open" ? c.leadAberto : c.leadAberto || c.leadFechado;
        return { data: found ? { id: "lead-do-contato" } : null, error: null };
      }
      return { data: null, error: null };
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const chain: any = {
      select: (cols?: string) => {
        selectCols = cols ?? "";
        return chain;
      },
      insert: (p?: Record<string, unknown>) => {
        mode = "insert";
        if (p) (c.inserts[name] ??= []).push(p);
        return chain;
      },
      update: (p: Record<string, unknown>) => {
        mode = "update";
        if (name === "conversations") c.conversationUpdates.push(p);
        return chain;
      },
      eq: (col: string, val: unknown) => {
        filters[col] = val;
        return chain;
      },
      in: (col?: string) => {
        if (col === "sent_via") decisionOfEcho = true;
        return chain;
      },
      limit: () => chain,
      is: () => chain,
      neq: () => chain,
      gte: () => chain,
      order: () => chain,
      maybeSingle: () => Promise.resolve(answer()),
      then: (r: (v: unknown) => unknown) =>
        Promise.resolve(
          name === "messages" && mode === "select" && decisionOfEcho && c.ecoEmVoo
            ? {
                data: [
                  {
                    id: "nossa-em-voo",
                    body: envelopeFromMe.payload.body,
                    type: envelopeFromMe.payload.type,
                    external_id: null,
                    status: "queued",
                  },
                ],
                error: null,
              }
            : { data: null, error: null },
        ).then(r),
    };
    return chain;
  };

  return {
    from: (n: string) => table(n),
    rpc: async (fn: string, args?: Record<string, unknown>) => {
      c.rpcs.push({ nome: fn, args: args ?? {} });
      if (options.rpcQueFalha === fn) throw new Error("banco fora");
      if (fn === "fn_upsert_wa_contact") return { data: "contact-1", error: null };
      if (fn === "fn_upsert_wa_conversation") return { data: "conv-1", error: null };


      if (fn === "fn_nascer_lead_da_conversa") return { data: c.leadAberto ? null : "lead-novo", error: null };
      return { data: null, error: null };
    },
  } as never;
}

const envelopeFromMe = {
  event: "message.any",
  payload: {
    id: "true_5511999999999@c.us_ABCD",
    fromMe: true,
    to: "5511999999999@c.us",
    body: "Oi! Já te respondo com os detalhes.",


    pushName: "Loja da Silva",
    type: "text",
    timestamp: Math.floor(Date.now() / 1000),
  },
};

function nascimentos(c: Scene) {
  return c.rpcs.filter((r) => r.nome === "fn_nascer_lead_da_conversa");
}

async function send(c: Scene, options: Options = {}) {
  await dispatchWahaEvent(makeAdmin(c, options), SESSION, envelopeFromMe, "req-1");
}

beforeEach(() => vi.clearAllMocks());

describe("#2448 · the conversation that starts on the cell phone is born in the standard funnel", () => {
  it("genuine fromMe with default funnel → ONE call, in the funnel and in the first step, with the origin of the operator", async () => {
    const c = newScene();
    await send(c);

    const calls = nascimentos(c);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.args).toMatchObject({
      p_org: ORG,
      p_contact: "contact-1",
      p_pipeline: "funil-padrao",
      p_stage: "etapa-1",
      p_source: "whatsapp_operador",
      p_title: rotuloDoContato(CONTACT_NEW),
      p_tags: [],
    });
    expect(calls[0]!.args.p_title).not.toBe("Loja da Silva");



    const activities = c.inserts["crm_lead_activities"] ?? [];
    expect(activities).toHaveLength(1);
    expect(activities[0]).toMatchObject({
      organization_id: ORG,
      lead_id: "lead-novo",
      type: "lead_created",
      reason: "first message sent from the phone",
    });
    expect(logger.info).toHaveBeenCalledWith(
      "waha.ingest: lead criado a partir do celular",
      expect.objectContaining({ lead_id: "lead-novo", pipeline_id: "funil-padrao" }),
    );
  });

  it("conversation that ALREADY had an open lead → no new calls: nothing duplicated", async () => {
    const c = newScene({ leadAberto: true });
    await send(c);

    expect(nascimentos(c)).toHaveLength(0);


    expect(logger.info).toHaveBeenCalledWith(
      "waha.ingest: lead nao criado a partir do celular",
      expect.objectContaining({ motivo: "contato_ja_tem_lead" }),
    );
  });

  it("contact with WON/LOST lead → the operator speaking on the cell phone does not open a new card", async () => {
    const c = newScene({ leadFechado: true });
    await send(c);

    expect(c.inserts["messages"]).toHaveLength(1);
    expect(nascimentos(c)).toHaveLength(0);
    expect(c.inserts["crm_lead_activities"]).toBeUndefined();
    expect(logger.info).toHaveBeenCalledWith(
      "waha.ingest: lead nao criado a partir do celular",
      expect.objectContaining({ motivo: "contato_ja_tem_lead" }),
    );
  });

  it("echo of sending OWN CRM → no lead is born (this conversation did not start on the cell phone)", async () => {
    const c = newScene({ jaRegistrada: true });
    await send(c);

    expect(nascimentos(c)).toHaveLength(0);
    expect(c.inserts["crm_lead_activities"]).toBeUndefined();
  });

  it("echo STILL IN FLIGHT (the dedup doesn't come home) → the message comes in, but no lead is born", async () => {
    const c = newScene({ ecoEmVoo: true });
    await send(c);

    expect(c.inserts["messages"]).toHaveLength(1);
    expect(nascimentos(c)).toHaveLength(0);
    expect(c.inserts["crm_lead_activities"]).toBeUndefined();
  });

  it("organization WITHOUT a standard funnel → there is no card, and the reason for configuration is visible", async () => {
    const c = newScene({ funilPadrao: false });
    await send(c);

    expect(nascimentos(c)).toHaveLength(0);
    expect(logger.info).toHaveBeenCalledWith(
      "waha.ingest: lead nao criado a partir do celular",
      expect.objectContaining({ motivo: "sem_funil_de_entrada" }),
    );
  });

  it("write failure does not interrupt ingestion: the message enters and the error becomes a log", async () => {
    const c = newScene();
    await send(c, { rpcQueFalha: "fn_nascer_lead_da_conversa" });



    expect(logger.error).toHaveBeenCalledWith(
      "waha.ingest: nascimento do lead pelo celular falhou (a mensagem entra assim mesmo)",
      expect.objectContaining({ conversation_id: "conv-1" }),
    );

    expect(c.inserts["messages"]).toHaveLength(1);

    const { audit } = await import("@/lib/audit");
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({ action: "message.sent" }),
    );
  });
});

describe("#2448 · RECEIVED path does not change", () => {
  it("handleInbound did not receive any calls when the lead was created", () => {
    const source = readFileSync(resolve(__dirname, "../../lib/waha/ingest.ts"), "utf-8");
    const start = source.indexOf("async function handleInbound");
    const end = source.indexOf("async function revogarComando");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const bodyReceived = source.slice(start, end);
    expect(bodyReceived).not.toContain("garantirLeadDaConversa");
    expect(bodyReceived).not.toContain("nascerLeadDaConversaPeloCelular");
  });

  it("the birth of inbound continues to emerge from post-inbound, as before", () => {
    const postEntry = readFileSync(resolve(__dirname, "../../lib/channels/pos-entrada.ts"), "utf-8");
    expect(postEntry).toContain("await garantirLeadDaConversa(admin, {");


    expect(postEntry).toContain("abrirDemanda");
  });
});
