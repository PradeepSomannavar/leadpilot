import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));
const { moduloLigado: moduleEnabled, moduloLigadoComMemo: moduleEnabledWithMemo } = vi.hoisted(() => ({
  moduloLigado: vi.fn(),
  moduloLigadoComMemo: vi.fn(),
}));
vi.mock("@/lib/installation/modulos", () => ({ isModuleEnabled: moduleEnabled, isModuleEnabledWithMemo: moduleEnabledWithMemo }));
vi.mock("@/lib/leads/encerramento", () => ({
  closeRequest: vi.fn(async () => ({ lead: {}, jaEstava: false })),
}));
vi.mock("@/lib/leads/nascimento-do-lead", () => ({
  ensureConversationLead: vi.fn(async () => ({ criado: true, leadId: "lead-1" })),
}));
vi.mock("@/lib/dev/kick-local-pipeline", () => ({
  acelerarFollowupDoInbound: vi.fn(async () => {}),
  drainInboundEvents: vi.fn(async () => {}),
  accelerateEventPipeline: vi.fn(async () => {}),
  kickLocalPipeline: vi.fn(async () => {}),
}));


const sent: Array<{ conversationId: string; body: string; chave: string }> = [];
vi.mock("@/app/api/v1/messages/_handler", () => ({
  sendMessageHandler: vi.fn(
    async (
      supabaseLocal: unknown,
      ctx: unknown,
      input: { conversation_id: string; body: string; metadata?: { idempotency_key?: string } },
    ) => {
      sent.push({
        conversationId: input.conversation_id,
        body: input.body,
        chave: input.metadata?.idempotency_key ?? "",
      });
    },
  ),
}));

import type { SupabaseClient } from "@supabase/supabase-js";

import { applyPostInboundEffects, type MessageInbound } from "@/lib/channels/pos-entrada";
import {
  METADATA_KEY,
  SUMMARY_CAP,
  handleOmbudsmanOnWhatsApp,
  withDraft,
  isCancellation,
  isConfirmation,
  isEndOfReport,
  readDraft,
  requestsOmbudsman,
  ombudsmanPorts,
  summarizeReport,
  type OmbudsmanInput,
  type OmbudsmanPorts,
  type OmbudsmanDraft,
} from "@/lib/ouvidoria/whatsapp";
import { ensureConversationLead } from "@/lib/leads/nascimento-do-lead";
import { INBOUND_DIVERSIONS } from "@/lib/modulos/desvios-da-entrada";
import { MAX_TEXT_LENGTH } from "@/lib/ouvidoria/registro";
import { ORG_ID, makeDb } from "@/tests/helpers/stages-db-double";

const CONVERSATION = "66666666-6666-4666-8666-666666666666";
const CONTACT = "55555555-5555-4555-8555-555555555555";
const SESSION = "77777777-7777-4777-8777-777777777777";
const ENABLED = { ouvidoria: { ativa: true } };

type Db = ReturnType<typeof makeDb>;


function conversation(over: Record<string, unknown> = {}) {
  return {
    id: CONVERSATION,
    organization_id: ORG_ID,
    channel: "whatsapp",
    metadata: {},
    ...over,
  };
}

function db(over: { ligado?: boolean; metadata?: Record<string, unknown>; channel?: string } = {}) {
  const record = makeDb({
    organizationSettings: over.ligado === false ? null : ENABLED,
    contacts: [{ id: CONTACT, organization_id: ORG_ID }],
    conversas: [conversation({ channel: over.channel ?? "whatsapp", metadata: over.metadata ?? {} })],
  });
  return record;
}

function entry(over: Partial<OmbudsmanInput> = {}): OmbudsmanInput {
  return {
    organizationId: ORG_ID,
    conversationId: CONVERSATION,
    contactId: CONTACT,
    messageId: "msg-1",
    texto: null,
    ...over,
  };
}


function lastTextOf(coletor: Array<{ texto: string; chave: string }>): string {
  return coletor.at(-1)?.texto ?? "";
}


function draftRecorded(record: Db): OmbudsmanDraft | null {
  const row = record.tabelas.conversations[0] as { metadata?: Record<string, unknown> };
  return readDraft(row?.metadata, new Date("2026-10-28T12:00:00.000Z"));
}

function portas(record: Db, coletor: Array<{ texto: string; chave: string }>): OmbudsmanPorts {
  return {
    async responde({ texto: text, chave: key }) {
      coletor.push({ texto: text, chave: key });
    },
    registra(entryDoRecord) {


      return ombudsmanPorts(record.client as unknown as SupabaseClient, entry()).registra(
        entryDoRecord,
      );
    },
    agora: new Date("2026-10-28T12:00:00.000Z"),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  sent.length = 0;
  moduleEnabled.mockResolvedValue(true);
  moduleEnabledWithMemo.mockResolvedValue(true);
});

describe("order recognition", () => {
  it("the word from the ombudsman and the verbs of complaining open the flow", () => {
    expect(requestsOmbudsman("Oi, gostaria de fazer uma reclamação sobre o pedido")).toBe(true);
    expect(requestsOmbudsman("OUVIDORIA")).toBe(true);
    expect(requestsOmbudsman("quero registrar uma manifestação")).toBe(true);
    expect(requestsOmbudsman("vou denunciar o que aconteceu na loja")).toBe(true);
  });

  it("commercial conversation is NOT a request for an ombudsman", () => {
    expect(requestsOmbudsman("qual o valor do plano?")).toBe(false);
    expect(requestsOmbudsman("bom dia, tudo bem?")).toBe(false);
    expect(requestsOmbudsman(null)).toBe(false);
    expect(requestsOmbudsman("   ")).toBe(false);
  });

  it("READY, CONFIRM and CANCEL are valid as words alone, with accent and punctuation", () => {
    expect(isEndOfReport("PRONTO")).toBe(true);
    expect(isEndOfReport("pronto!")).toBe(true);
    expect(isEndOfReport("terminei")).toBe(true);

    expect(isEndOfReport("pronto, e outra coisa: o boleto veio errado")).toBe(false);

    expect(isConfirmation("confirmo")).toBe(true);
    expect(isConfirmation("CONFIRMAR.")).toBe(true);
    expect(isConfirmation("sim")).toBe(true);
    expect(isConfirmation("confirmo, mas o pedido 123 mudou")).toBe(false);

    expect(isCancellation("cancelar")).toBe(true);
    expect(isCancellation("não")).toBe(true);
    expect(isCancellation("desisto")).toBe(true);
  });
});

describe("draft of the demonstration", () => {
  it("metadata without draft, or with garbage, is common conversation", () => {
    expect(readDraft(null)).toBeNull();
    expect(readDraft({})).toBeNull();
    expect(readDraft({ [METADATA_KEY]: "texto" })).toBeNull();
    expect(readDraft({ [METADATA_KEY]: { estado: "outro" } })).toBeNull();
  });

  it("⭐ draft older than 24 hours EXPIRES: abandoned report does not hijack the conversation", () => {
    const old = {
      estado: "coletando",
      partes: ["reclamação antiga"],
      resumo: null,
      atualizadoEm: "2026-10-26T12:00:00.000Z",
      ultimaMensagemId: "msg-1",
    };
    expect(readDraft({ [METADATA_KEY]: old }, new Date("2026-10-28T12:00:00.000Z"))).toBeNull();
    expect(readDraft({ [METADATA_KEY]: old }, new Date("2026-10-26T13:00:00.000Z"))).not.toBeNull();
  });

  it("saving the draft preserves the other metadata keys", () => {
    const metadata = { outra_tela: { a: 1 } };
    const newValue = withDraft(metadata, {
      estado: "coletando",
      partes: ["x"],
      resumo: null,
      atualizadoEm: "2026-10-28T12:00:00.000Z",
      ultimaMensagemId: "m",
    });
    expect(newValue.outra_tela).toEqual({ a: 1 });
    expect((newValue[METADATA_KEY] as OmbudsmanDraft).partes).toEqual(["x"]);
    expect(withDraft(metadata, null)[METADATA_KEY]).toBeNull();
  });

  it("the abstract joins the pieces, collapses spaces and cuts into the ceiling", () => {
    expect(summarizeReport(["  o pedido   não chegou ", "e ninguém respondeu"])).toBe(
      "o pedido não chegou e ninguém respondeu",
    );
    const long = summarizeReport(["a".repeat(SUMMARY_CAP + 50)]);
    expect(long.length).toBeLessThanOrEqual(SUMMARY_CAP + 1);
    expect(long.endsWith("…")).toBe(true);
  });
});

describe("Ombudsman conversation on WhatsApp", () => {
  it("opens with a welcome and keeps the account of the OWN opening message", async () => {
    const record = db();
    const recordPortas: Array<{ texto: string; chave: string }> = [];
    const report = "Oi, queria fazer uma reclamação: o pedido não chegou.";

    const service = await handleOmbudsmanOnWhatsApp(
      record.client as unknown as SupabaseClient,
      entry({ texto: report }),
      portas(record, recordPortas),
    );

    expect(service).toEqual({ tratado: true, motivo: "iniciar" });
    expect(recordPortas).toHaveLength(1);
    expect(recordPortas[0]!.texto).toContain("You can write your report in as many messages as you need — when you're finished, reply DONE.");

    expect(draftRecorded(record)?.partes).toEqual([report]);

    expect(record.tabelas.ouvidoria_manifestacoes).toHaveLength(0);
  });

  it("accumulates the following messages in SILENCE (does not waste the number each time)", async () => {
    const record = db();
    const recordPortas: Array<{ texto: string; chave: string }> = [];
    const supabase = record.client as unknown as SupabaseClient;
    const rules = portas(record, recordPortas);

    await handleOmbudsmanOnWhatsApp(
      supabase,
      entry({ texto: "quero fazer uma reclamação", messageId: "m1" }),
      rules,
    );
    const before = recordPortas.length;

    const second = await handleOmbudsmanOnWhatsApp(
      supabase,
      entry({ texto: "o pedido atrasou duas semanas", messageId: "m2" }),
      rules,
    );

    expect(second).toEqual({ tratado: true, motivo: "acumular" });
    expect(recordPortas).toHaveLength(before);
    expect(draftRecorded(record)?.partes).toEqual([
      "quero fazer uma reclamação",
      "o pedido atrasou duas semanas",
    ]);
  });

  it("PRONTO presents the summary and waits for confirmation", async () => {
    const record = db();
    const recordPortas: Array<{ texto: string; chave: string }> = [];
    const supabase = record.client as unknown as SupabaseClient;
    const rules = portas(record, recordPortas);

    await handleOmbudsmanOnWhatsApp(
      supabase,
      entry({ texto: "ouvidoria: o pedido atrasou duas semanas", messageId: "m1" }),
      rules,
    );
    const summary = await handleOmbudsmanOnWhatsApp(
      supabase,
      entry({ texto: "pronto", messageId: "m2" }),
      rules,
    );

    expect(summary).toEqual({ tratado: true, motivo: "resumir" });
    expect(lastTextOf(recordPortas)).toContain("o pedido atrasou duas semanas");
    expect(lastTextOf(recordPortas)).toContain("Reply CONFIRM");
    expect(draftRecorded(record)?.estado).toBe("confirmando");
    expect(record.tabelas.ouvidoria_manifestacoes).toHaveLength(0);
  });

  it("⭐ CONFIRM records the manifestation and returns the recorded LINE protocol", async () => {
    const record = db();
    const recordPortas: Array<{ texto: string; chave: string }> = [];
    const supabase = record.client as unknown as SupabaseClient;
    const rules = portas(record, recordPortas);

    await handleOmbudsmanOnWhatsApp(
      supabase,
      entry({ texto: "ouvidoria: cobrança indevida na fatura", messageId: "m1" }),
      rules,
    );
    await handleOmbudsmanOnWhatsApp(
      supabase,
      entry({ texto: "pronto", messageId: "m2" }),
      rules,
    );
    const confirms = await handleOmbudsmanOnWhatsApp(
      supabase,
      entry({ texto: "confirmo", messageId: "m3" }),
      rules,
    );

    expect(confirms.tratado).toBe(true);
    expect(confirms.motivo).toBe("registrar");


    expect(record.tabelas.ouvidoria_manifestacoes).toHaveLength(1);
    const row = record.tabelas.ouvidoria_manifestacoes[0] as Record<string, unknown>;
    expect(row.texto).toBe("ouvidoria: cobrança indevida na fatura");
    expect(row.canal).toBe("whatsapp");
    expect(row.contact_id).toBe(CONTACT);
    expect(row.organization_id).toBe(ORG_ID);


    expect(lastTextOf(recordPortas)).toContain(`Reference number ${String(row.protocolo)}`);
    expect(lastTextOf(recordPortas)).toMatch(/Reference number OUV-\d{8}-[0-9A-F]{8}/);
    expect(confirms.manifestacao?.protocolo).toBe(String(row.protocolo));


    expect(draftRecorded(record)).toBeNull();
  });

  it("⭐⭐ recording that FAILS does not confirm: no protocol reaches the client", async () => {
    let fail = true;
    const record = makeDb({
      organizationSettings: ENABLED,
      contacts: [{ id: CONTACT, organization_id: ORG_ID }],
      conversas: [conversation()],

      writeError: (n, table) => (table === "ouvidoria_manifestacoes" && fail ? { code: "XX000", message: "boom" } : null),
    });
    const recordPortas: Array<{ texto: string; chave: string }> = [];
    const supabase = record.client as unknown as SupabaseClient;
    const rules = portas(record, recordPortas);

    await handleOmbudsmanOnWhatsApp(
      supabase,
      entry({ texto: "ouvidoria: o gerente me tratou mal", messageId: "m1" }),
      rules,
    );
    await handleOmbudsmanOnWhatsApp(supabase, entry({ texto: "pronto", messageId: "m2" }), rules);

    const confirms = await handleOmbudsmanOnWhatsApp(
      supabase,
      entry({ texto: "confirmar", messageId: "m3" }),
      rules,
    );

    expect(confirms).toEqual({ tratado: true, motivo: "registro_falhou" });

    expect(record.tabelas.ouvidoria_manifestacoes).toHaveLength(0);

    const everything = recordPortas.map((r) => r.texto).join("\n");
    expect(everything).not.toMatch(/OUV-\d{8}-/);
    expect(everything).not.toContain("Protocol");
    expect(lastTextOf(recordPortas)).toContain("We couldn't register your report right now and nothing was saved.");


    expect(draftRecorded(record)?.estado).toBe("confirmando");


    fail = false;
    const retry = await handleOmbudsmanOnWhatsApp(
      supabase,
      entry({ texto: "confirmo", messageId: "m4" }),
      rules,
    );
    expect(retry.motivo).toBe("registrar");
    expect(record.tabelas.ouvidoria_manifestacoes).toHaveLength(1);
    const row = record.tabelas.ouvidoria_manifestacoes[0] as Record<string, unknown>;
    expect(lastTextOf(recordPortas)).toContain(`Reference number ${String(row.protocolo)}`);
  });

  it("CANCEL discards without saving and clears the draft", async () => {
    const record = db();
    const recordPortas: Array<{ texto: string; chave: string }> = [];
    const supabase = record.client as unknown as SupabaseClient;
    const rules = portas(record, recordPortas);

    await handleOmbudsmanOnWhatsApp(
      supabase,
      entry({ texto: "ouvidoria: quero reclamar", messageId: "m1" }),
      rules,
    );
    await handleOmbudsmanOnWhatsApp(supabase, entry({ texto: "pronto", messageId: "m2" }), rules);
    const discard = await handleOmbudsmanOnWhatsApp(
      supabase,
      entry({ texto: "cancelar", messageId: "m3" }),
      rules,
    );

    expect(discard).toEqual({ tratado: true, motivo: "descartar" });
    expect(lastTextOf(recordPortas)).toContain("Nothing was registered.");
    expect(draftRecorded(record)).toBeNull();
    expect(record.tabelas.ouvidoria_manifestacoes).toHaveLength(0);
  });

  it("redelivery from the provider does not become a second piece or a second response", async () => {
    const record = db();
    const recordPortas: Array<{ texto: string; chave: string }> = [];
    const supabase = record.client as unknown as SupabaseClient;
    const rules = portas(record, recordPortas);

    await handleOmbudsmanOnWhatsApp(
      supabase,
      entry({ texto: "ouvidoria: o pedido veio errado", messageId: "m1" }),
      rules,
    );
    const denovo = await handleOmbudsmanOnWhatsApp(
      supabase,
      entry({ texto: "ouvidoria: o pedido veio errado", messageId: "m1" }),
      rules,
    );

    expect(denovo).toEqual({ tratado: true, motivo: "reentrega" });
    expect(recordPortas).toHaveLength(1);
    expect(draftRecorded(record)?.partes).toHaveLength(1);
  });

  it("report above the ceiling of the table asks to close, without recording the part that burst", async () => {
    const record = db();
    const recordPortas: Array<{ texto: string; chave: string }> = [];
    const supabase = record.client as unknown as SupabaseClient;
    const rules = portas(record, recordPortas);

    await handleOmbudsmanOnWhatsApp(
      supabase,
      entry({ texto: "ouvidoria: relato longo", messageId: "m1" }),
      rules,
    );
    const estouro = await handleOmbudsmanOnWhatsApp(
      supabase,
      entry({ texto: "x".repeat(MAX_TEXT_LENGTH), messageId: "m2" }),
      rules,
    );

    expect(estouro).toEqual({ tratado: true, motivo: "limite" });
    expect(lastTextOf(recordPortas)).toContain("The report reached the maximum size we can store.");
    expect(draftRecorded(record)?.partes).toEqual(["ouvidoria: relato longo"]);
  });

  it("conversation that is not from WhatsApp is left out of the flow of this slice", async () => {
    const record = db({ channel: "instagram" });
    const recordPortas: Array<{ texto: string; chave: string }> = [];

    const service = await handleOmbudsmanOnWhatsApp(
      record.client as unknown as SupabaseClient,
      entry({ texto: "ouvidoria: quero reclamar" }),
      portas(record, recordPortas),
    );

    expect(service).toEqual({ tratado: false, motivo: "canal_fora_do_escopo" });
    expect(recordPortas).toHaveLength(0);
  });

  it("⭐ module OFF: false treaty, nothing is answered and nothing is recorded", async () => {
    const record = db({ ligado: false });
    const recordPortas: Array<{ texto: string; chave: string }> = [];

    const service = await handleOmbudsmanOnWhatsApp(
      record.client as unknown as SupabaseClient,
      entry({ texto: "ouvidoria: quero reclamar" }),
      portas(record, recordPortas),
    );

    expect(service).toEqual({ tratado: false, motivo: "modulo_desligado" });
    expect(recordPortas).toHaveLength(0);
    expect(record.escritas).toHaveLength(0);
  });
});

function entryOfIngestao(over: Partial<MessageInbound> = {}): MessageInbound {
  return {
    organizationId: ORG_ID,
    contactId: CONTACT,
    conversationId: CONVERSATION,
    messageId: "msg-1",
    channelSessionId: SESSION,
    texto: "ouvidoria: o pedido não chegou e ninguém respondeu",
    nomeDoContato: "Quem reclamou",
    origem: "teste",
    canal: "whatsapp",
    ...over,
  };
}

describe("intake deviation (#3611, slice 2)", () => {
  it("⭐ Ombudsman conversation DOES NOT create business in the funnel or wake up the agent", async () => {
    const record = db();

    await applyPostInboundEffects(
      record.client as unknown as Parameters<typeof applyPostInboundEffects>[0],
      entryOfIngestao(),
    );


    expect(ensureConversationLead).not.toHaveBeenCalled();
    expect(record.tabelas.crm_leads).toHaveLength(0);

    expect(record.rpcs.filter((r) => r.nome === "emit_event")).toHaveLength(0);

    expect(sent.at(-1)?.body).toContain("Ombudsman");
  });

  it("⭐ Disconnected ombudsman maintains today's behavior (card in the funnel)", async () => {
    const record = db({ ligado: false });

    await applyPostInboundEffects(
      record.client as unknown as Parameters<typeof applyPostInboundEffects>[0],
      entryOfIngestao(),
    );

    expect(ensureConversationLead).toHaveBeenCalledTimes(1);

    expect(sent).toHaveLength(0);
  });

  it("⭐ module NOT installed: the connected company key does not divert anything (card in the funnel)", async () => {
    moduleEnabledWithMemo.mockResolvedValue(false);
    const record = db();

    await applyPostInboundEffects(
      record.client as unknown as Parameters<typeof applyPostInboundEffects>[0],
      entryOfIngestao(),
    );

    expect(moduleEnabledWithMemo).toHaveBeenCalledWith(record.client, "ouvidoria");
    expect(ensureConversationLead).toHaveBeenCalledTimes(1);
    expect(sent).toHaveLength(0);

    expect(record.escritas.filter((e) => e.table === "conversations")).toHaveLength(0);
  });

  it("the ingestion core does not name a module: the deviation enters through the list of modules", () => {
    const source = readFileSync(resolve(__dirname, "../../lib/channels/pos-entrada.ts"), "utf8");
    expect(source).not.toMatch(/Ombudsman/i);
    expect(INBOUND_DIVERSIONS.map((d) => d.modulo)).toContain("ouvidoria");
  });
});
