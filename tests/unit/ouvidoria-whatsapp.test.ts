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
vi.mock("@/lib/instalacao/modulos", () => ({ moduloLigado: moduleEnabled, moduloLigadoComMemo: moduleEnabledWithMemo }));
vi.mock("@/lib/leads/encerramento", () => ({
  encerraDemanda: vi.fn(async () => ({ lead: {}, jaEstava: false })),
}));
vi.mock("@/lib/leads/nascimento-do-lead", () => ({
  garantirLeadDaConversa: vi.fn(async () => ({ criado: true, leadId: "lead-1" })),
}));
vi.mock("@/lib/dev/kick-local-pipeline", () => ({
  acelerarFollowupDoInbound: vi.fn(async () => {}),
  drenarEventosDoInbound: vi.fn(async () => {}),
  acelerarPipelineDeEventos: vi.fn(async () => {}),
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

import { aplicarEfeitosPosEntrada, type EntradaDeMensagem } from "@/lib/channels/pos-entrada";
import {
  CHAVE_NO_METADATA,
  TETO_DO_RESUMO,
  atenderOuvidoriaNoWhatsApp,
  comRascunho,
  ehCancelamento,
  ehConfirmacao,
  ehFimDoRelato,
  lerRascunho,
  pedeOuvidoria,
  portasDaOuvidoria,
  resumirRelato,
  type EntradaDaOuvidoria,
  type PortasDaOuvidoria,
  type RascunhoDaOuvidoria,
} from "@/lib/ouvidoria/whatsapp";
import { garantirLeadDaConversa } from "@/lib/leads/nascimento-do-lead";
import { DESVIOS_DA_ENTRADA } from "@/lib/modulos/desvios-da-entrada";
import { TEXTO_MAXIMO } from "@/lib/ouvidoria/registro";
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

function entry(over: Partial<EntradaDaOuvidoria> = {}): EntradaDaOuvidoria {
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


function draftRecorded(record: Db): RascunhoDaOuvidoria | null {
  const row = record.tabelas.conversations[0] as { metadata?: Record<string, unknown> };
  return lerRascunho(row?.metadata, new Date("2026-10-28T12:00:00.000Z"));
}

function portas(record: Db, coletor: Array<{ texto: string; chave: string }>): PortasDaOuvidoria {
  return {
    async responde({ texto: text, chave: key }) {
      coletor.push({ texto: text, chave: key });
    },
    registra(entryDoRecord) {


      return portasDaOuvidoria(record.client as unknown as SupabaseClient, entry()).registra(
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
    expect(pedeOuvidoria("Oi, gostaria de fazer uma reclamação sobre o pedido")).toBe(true);
    expect(pedeOuvidoria("OUVIDORIA")).toBe(true);
    expect(pedeOuvidoria("quero registrar uma manifestação")).toBe(true);
    expect(pedeOuvidoria("vou denunciar o que aconteceu na loja")).toBe(true);
  });

  it("commercial conversation is NOT a request for an ombudsman", () => {
    expect(pedeOuvidoria("qual o valor do plano?")).toBe(false);
    expect(pedeOuvidoria("bom dia, tudo bem?")).toBe(false);
    expect(pedeOuvidoria(null)).toBe(false);
    expect(pedeOuvidoria("   ")).toBe(false);
  });

  it("READY, CONFIRM and CANCEL are valid as words alone, with accent and punctuation", () => {
    expect(ehFimDoRelato("PRONTO")).toBe(true);
    expect(ehFimDoRelato("pronto!")).toBe(true);
    expect(ehFimDoRelato("terminei")).toBe(true);

    expect(ehFimDoRelato("pronto, e outra coisa: o boleto veio errado")).toBe(false);

    expect(ehConfirmacao("confirmo")).toBe(true);
    expect(ehConfirmacao("CONFIRMAR.")).toBe(true);
    expect(ehConfirmacao("sim")).toBe(true);
    expect(ehConfirmacao("confirmo, mas o pedido 123 mudou")).toBe(false);

    expect(ehCancelamento("cancelar")).toBe(true);
    expect(ehCancelamento("não")).toBe(true);
    expect(ehCancelamento("desisto")).toBe(true);
  });
});

describe("draft of the demonstration", () => {
  it("metadata without draft, or with garbage, is common conversation", () => {
    expect(lerRascunho(null)).toBeNull();
    expect(lerRascunho({})).toBeNull();
    expect(lerRascunho({ [CHAVE_NO_METADATA]: "texto" })).toBeNull();
    expect(lerRascunho({ [CHAVE_NO_METADATA]: { estado: "outro" } })).toBeNull();
  });

  it("⭐ draft older than 24 hours EXPIRES: abandoned report does not hijack the conversation", () => {
    const old = {
      estado: "coletando",
      partes: ["reclamação antiga"],
      resumo: null,
      atualizadoEm: "2026-10-26T12:00:00.000Z",
      ultimaMensagemId: "msg-1",
    };
    expect(lerRascunho({ [CHAVE_NO_METADATA]: old }, new Date("2026-10-28T12:00:00.000Z"))).toBeNull();
    expect(lerRascunho({ [CHAVE_NO_METADATA]: old }, new Date("2026-10-26T13:00:00.000Z"))).not.toBeNull();
  });

  it("saving the draft preserves the other metadata keys", () => {
    const metadata = { outra_tela: { a: 1 } };
    const newValue = comRascunho(metadata, {
      estado: "coletando",
      partes: ["x"],
      resumo: null,
      atualizadoEm: "2026-10-28T12:00:00.000Z",
      ultimaMensagemId: "m",
    });
    expect(newValue.outra_tela).toEqual({ a: 1 });
    expect((newValue[CHAVE_NO_METADATA] as RascunhoDaOuvidoria).partes).toEqual(["x"]);
    expect(comRascunho(metadata, null)[CHAVE_NO_METADATA]).toBeNull();
  });

  it("the abstract joins the pieces, collapses spaces and cuts into the ceiling", () => {
    expect(resumirRelato(["  o pedido   não chegou ", "e ninguém respondeu"])).toBe(
      "o pedido não chegou e ninguém respondeu",
    );
    const long = resumirRelato(["a".repeat(TETO_DO_RESUMO + 50)]);
    expect(long.length).toBeLessThanOrEqual(TETO_DO_RESUMO + 1);
    expect(long.endsWith("…")).toBe(true);
  });
});

describe("Ombudsman conversation on WhatsApp", () => {
  it("opens with a welcome and keeps the account of the OWN opening message", async () => {
    const record = db();
    const recordPortas: Array<{ texto: string; chave: string }> = [];
    const report = "Oi, queria fazer uma reclamação: o pedido não chegou.";

    const service = await atenderOuvidoriaNoWhatsApp(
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

    await atenderOuvidoriaNoWhatsApp(
      supabase,
      entry({ texto: "quero fazer uma reclamação", messageId: "m1" }),
      rules,
    );
    const before = recordPortas.length;

    const second = await atenderOuvidoriaNoWhatsApp(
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

    await atenderOuvidoriaNoWhatsApp(
      supabase,
      entry({ texto: "ouvidoria: o pedido atrasou duas semanas", messageId: "m1" }),
      rules,
    );
    const summary = await atenderOuvidoriaNoWhatsApp(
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

    await atenderOuvidoriaNoWhatsApp(
      supabase,
      entry({ texto: "ouvidoria: cobrança indevida na fatura", messageId: "m1" }),
      rules,
    );
    await atenderOuvidoriaNoWhatsApp(
      supabase,
      entry({ texto: "pronto", messageId: "m2" }),
      rules,
    );
    const confirms = await atenderOuvidoriaNoWhatsApp(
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

    await atenderOuvidoriaNoWhatsApp(
      supabase,
      entry({ texto: "ouvidoria: o gerente me tratou mal", messageId: "m1" }),
      rules,
    );
    await atenderOuvidoriaNoWhatsApp(supabase, entry({ texto: "pronto", messageId: "m2" }), rules);

    const confirms = await atenderOuvidoriaNoWhatsApp(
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
    const retry = await atenderOuvidoriaNoWhatsApp(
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

    await atenderOuvidoriaNoWhatsApp(
      supabase,
      entry({ texto: "ouvidoria: quero reclamar", messageId: "m1" }),
      rules,
    );
    await atenderOuvidoriaNoWhatsApp(supabase, entry({ texto: "pronto", messageId: "m2" }), rules);
    const discard = await atenderOuvidoriaNoWhatsApp(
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

    await atenderOuvidoriaNoWhatsApp(
      supabase,
      entry({ texto: "ouvidoria: o pedido veio errado", messageId: "m1" }),
      rules,
    );
    const denovo = await atenderOuvidoriaNoWhatsApp(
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

    await atenderOuvidoriaNoWhatsApp(
      supabase,
      entry({ texto: "ouvidoria: relato longo", messageId: "m1" }),
      rules,
    );
    const estouro = await atenderOuvidoriaNoWhatsApp(
      supabase,
      entry({ texto: "x".repeat(TEXTO_MAXIMO), messageId: "m2" }),
      rules,
    );

    expect(estouro).toEqual({ tratado: true, motivo: "limite" });
    expect(lastTextOf(recordPortas)).toContain("The report reached the maximum size we can store.");
    expect(draftRecorded(record)?.partes).toEqual(["ouvidoria: relato longo"]);
  });

  it("conversation that is not from WhatsApp is left out of the flow of this slice", async () => {
    const record = db({ channel: "instagram" });
    const recordPortas: Array<{ texto: string; chave: string }> = [];

    const service = await atenderOuvidoriaNoWhatsApp(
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

    const service = await atenderOuvidoriaNoWhatsApp(
      record.client as unknown as SupabaseClient,
      entry({ texto: "ouvidoria: quero reclamar" }),
      portas(record, recordPortas),
    );

    expect(service).toEqual({ tratado: false, motivo: "modulo_desligado" });
    expect(recordPortas).toHaveLength(0);
    expect(record.escritas).toHaveLength(0);
  });
});

function entryOfIngestao(over: Partial<EntradaDeMensagem> = {}): EntradaDeMensagem {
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

    await aplicarEfeitosPosEntrada(
      record.client as unknown as Parameters<typeof aplicarEfeitosPosEntrada>[0],
      entryOfIngestao(),
    );


    expect(garantirLeadDaConversa).not.toHaveBeenCalled();
    expect(record.tabelas.crm_leads).toHaveLength(0);

    expect(record.rpcs.filter((r) => r.nome === "emit_event")).toHaveLength(0);

    expect(sent.at(-1)?.body).toContain("Ombudsman");
  });

  it("⭐ Disconnected ombudsman maintains today's behavior (card in the funnel)", async () => {
    const record = db({ ligado: false });

    await aplicarEfeitosPosEntrada(
      record.client as unknown as Parameters<typeof aplicarEfeitosPosEntrada>[0],
      entryOfIngestao(),
    );

    expect(garantirLeadDaConversa).toHaveBeenCalledTimes(1);

    expect(sent).toHaveLength(0);
  });

  it("⭐ module NOT installed: the connected company key does not divert anything (card in the funnel)", async () => {
    moduleEnabledWithMemo.mockResolvedValue(false);
    const record = db();

    await aplicarEfeitosPosEntrada(
      record.client as unknown as Parameters<typeof aplicarEfeitosPosEntrada>[0],
      entryOfIngestao(),
    );

    expect(moduleEnabledWithMemo).toHaveBeenCalledWith(record.client, "ouvidoria");
    expect(garantirLeadDaConversa).toHaveBeenCalledTimes(1);
    expect(sent).toHaveLength(0);

    expect(record.escritas.filter((e) => e.table === "conversations")).toHaveLength(0);
  });

  it("the ingestion core does not name a module: the deviation enters through the list of modules", () => {
    const source = readFileSync(resolve(__dirname, "../../lib/channels/pos-entrada.ts"), "utf8");
    expect(source).not.toMatch(/Ombudsman/i);
    expect(DESVIOS_DA_ENTRADA.map((d) => d.modulo)).toContain("ouvidoria");
  });
});
