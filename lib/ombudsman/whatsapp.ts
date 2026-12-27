/** OUVIDORIA — O CANAL DO WHATSAPP (#3611, fatia 2). */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import {
  registerReport,
  MAX_TEXT_LENGTH,
  type RegisteredReport,
  type RegistrationResult,
} from "@/lib/ombudsman/record";
import { isOmbudsmanEnabled } from "@/lib/schemas/settings";

export const METADATA_KEY = "ouvidoria";

export const REPLY_MARK = "ouvidoria";

export const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;

export const SUMMARY_CAP = 600;

export const DRAFT_STATES = ["coletando", "confirmando"] as const;

export type DraftState = (typeof DRAFT_STATES)[number];

export interface OmbudsmanDraft {
  estado: DraftState;
  partes: string[];
  resumo: string | null;
  atualizadoEm: string;
  ultimaMensagemId: string | null;
}

// Texto: o que a Ouvidoria diz

export function initialText(): string {
  return (
    "Ombudsman: we received your message. You can write your report in as many messages as you need — when you're finished, reply DONE."
  );
}

export function summaryText(summary: string, messages: number): string {
  const origin = messages > 1 ? ` (${messages} mensagens)` : "";
  return (
    `Summary of your report${origin}:

${summary}

Reply CONFIRM to register it or CANCEL to discard it.`
  );
}

export function confirmationText(protocol: string): string {
  return (
    `Report registered. Reference number ${protocol}. Keep this number to follow its progress.`
  );
}

export function failureText(): string {
  return (
    "We couldn't register your report right now and nothing was saved. Reply CONFIRM to try again."
  );
}

export function cancellationText(): string {
  return "Report discarded. Nothing was registered.";
}

export function limitText(): string {
  return (
    "The report reached the maximum size we can store. Reply DONE to check the summary of what was already noted."
  );
}

// Reconhecimento do que a pessoa escreveu

export function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function withoutScoreFinal(text: string): string {
  return normalize(text).replace(/[.!?]+$/u, "").trim();
}

export function requestsOmbudsman(text: string | null): boolean {
  if (!text || text.trim() === "") return false;
  return /\b(ouvidoria|manifesta\w*|reclama\w*|denuncia\w*)\b/u.test(normalize(text));
}

/** A pessoa terminou de escrever o relato? */
export function isEndOfReport(text: string | null): boolean {
  if (!text) return false;
  return /^(pronto|terminei|acabei|fim|acabou|era isso|e isso|so isso|done|finished|im done|thats it|thats all|end)$/u.test(
    withoutScoreFinal(text),
  );
}

export function isConfirmation(text: string | null): boolean {
  if (!text) return false;
  return /^(confirmo|confirmar|confirma|sim|pode registrar|registra|registrar|confirm|confirmed|yes|register|submit)$/u.test(
    withoutScoreFinal(text),
  );
}

/** A pessoa desistiu? */
export function isCancellation(text: string | null): boolean {
  if (!text) return false;
  return /^(cancelar|cancela|cancelado|nao|nao quero|desisto|desistir|apagar|cancel|canceled|cancelled|no|discard|delete)$/u.test(
    withoutScoreFinal(text),
  );
}

// O relato e o resumo

export function isReportComplete(parts: readonly string[]): string {
  return parts
    .map((part) => part.trim())
    .filter((part) => part !== "")
    .join("\n");
}

export function summarizeReport(parts: readonly string[]): string {
  const integer = parts
    .map((part) => part.replace(/\s+/g, " ").trim())
    .filter((part) => part !== "")
    .join(" ");
  if (integer.length <= SUMMARY_CAP) return integer;

  const cut = integer.slice(0, SUMMARY_CAP);
  const lastSpace = cut.lastIndexOf(" ");
  const base = (lastSpace > 0 ? cut.slice(0, lastSpace) : cut).trimEnd();
  return `${base}…`;
}

// O rascunho: ler, gravar, expirar

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function object(value: unknown): Record<string, unknown> | null {
  return isObject(value) ? value : null;
}

export function readDraft(
  metadata: unknown,
  now: Date = new Date(),
  validityMs: number = DRAFT_TTL_MS,
): OmbudsmanDraft | null {
  const block = object(object(metadata)?.[METADATA_KEY]);
  if (!block) return null;

  const state = block.estado;
  if (state !== "coletando" && state !== "confirmando") return null;

  const parts = Array.isArray(block.partes)
    ? block.partes.filter((p): p is string => typeof p === "string")
    : [];
  const updatedAt = typeof block.atualizadoEm === "string" ? block.atualizadoEm : "";
  const when = Date.parse(updatedAt);
  if (!Number.isFinite(when)) return null;
  if (now.getTime() - when > validityMs) return null;

  return {
    estado: state,
    partes: parts,
    resumo: typeof block.resumo === "string" ? block.resumo : null,
    atualizadoEm: updatedAt,
    ultimaMensagemId:
      typeof block.ultimaMensagemId === "string" ? block.ultimaMensagemId : null,
  };
}

export function withDraft(
  metadata: unknown,
  draft: OmbudsmanDraft | null,
): Record<string, unknown> {
  return { ...(object(metadata) ?? {}), [METADATA_KEY]: draft };
}


export type OmbudsmanStep =
  | "iniciar"
  /** Só acrescentou um pedaço; a conversa fica em silêncio de propósito. */
  | "acumular"
  /** Fechou a coleta: o resumo vai para a pessoa. */
  | "resumir"
  /** A pessoa confirmou e há o que gravar. */
  | "registrar"
  /** A pessoa desistiu. */
  | "descartar"
  /** O relato estourou o teto da tabela. */
  | "limite"
  /** Mensagem já contabilizada (reentrega do provedor). */
  | "reentrega";

export interface StepQuestion {
  texto: string | null;
  rascunho: OmbudsmanDraft | null;
  messageId: string | null;
}

export function decideStep(input: StepQuestion): OmbudsmanStep {
  const { texto: text, rascunho: draft } = input;

  // nem segunda resposta. Vale em qualquer estado.
  if (draft && input.messageId && draft.ultimaMensagemId === input.messageId) {
    return "reentrega";
  }

  if (!draft) return requestsOmbudsman(text) ? "iniciar" : "acumular";

  if (draft.estado === "confirmando") {
    if (isCancellation(text)) return "descartar";
    if (isConfirmation(text)) return "registrar";
    return "resumir";
  }

  // `coletando`
  if (isEndOfReport(text)) return "resumir";
  return "acumular";
}

// As portas e o orquestrador

export interface OmbudsmanPorts {
  responde(entry: { texto: string; chave: string }): Promise<void>;
  registra(entry: {
    texto: string;
    canal: "whatsapp";
    contactId: string;
  }): Promise<RegistrationResult>;
  agora?: Date;
}

export interface OmbudsmanInput {
  organizationId: string;
  conversationId: string;
  contactId: string;
  messageId: string | null;
  texto: string | null;
}

export interface CustomerService {
  tratado: boolean;
  motivo:
    | "modulo_desligado"
    | "canal_fora_do_escopo"
    | "nao_e_ouvidoria"
    | "erro_de_leitura"
    | "iniciar"
    | "acumular"
    | "resumir"
    | "registrar"
    | "registro_falhou"
    | "descartar"
    | "limite"
    | "reentrega"
    | "erro_interno";
  manifestacao?: RegisteredReport;
}

interface ConversationOfOmbudsman {
  channel: string | null;
  metadata: unknown;
}

async function readConversation(
  supabase: SupabaseClient,
  organizationId: string,
  conversationId: string,
): Promise<{ conversa: ConversationOfOmbudsman | null; falhou: boolean }> {
  const { data, error } = await supabase
    .from("conversations")
    .select("channel, metadata")
    .eq("organization_id", organizationId)
    .eq("id", conversationId)
    .maybeSingle();

  if (error) {
    logger.warn("[ouvidoria] leitura da conversa falhou no canal do WhatsApp", {
      organization_id: organizationId,
      conversation_id: conversationId,
      error: error.message.slice(0, 160),
    });
    return { conversa: null, falhou: true };
  }
  const row = object(data);
  return {
    conversa: row ? { channel: typeof row.channel === "string" ? row.channel : null, metadata: row.metadata } : null,
    falhou: false,
  };
}

async function storeDraft(
  supabase: SupabaseClient,
  entry: OmbudsmanInput,
  metadata: unknown,
  draft: OmbudsmanDraft | null,
): Promise<boolean> {
  const { error } = await supabase
    .from("conversations")
    .update({ metadata: withDraft(metadata, draft) })
    .eq("organization_id", entry.organizationId)
    .eq("id", entry.conversationId);

  if (error) {
    logger.error("[ouvidoria] rascunho da manifestação NÃO gravado", {
      organization_id: entry.organizationId,
      conversation_id: entry.conversationId,
      error: error.message.slice(0, 160),
    });
    return false;
  }
  return true;
}

export async function handleOmbudsmanOnWhatsApp(
  supabase: SupabaseClient,
  entry: OmbudsmanInput,
  ports: OmbudsmanPorts,
): Promise<CustomerService> {
  const now = ports.agora ?? new Date();

  let enabled = false;
  try {
    const { data, error } = await supabase
      .from("organizations")
      .select("settings")
      .eq("id", entry.organizationId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    enabled = isOmbudsmanEnabled(object(data)?.settings);
  } catch (err) {
    logger.warn("[ouvidoria] leitura da ativação falhou — ingestão segue o fluxo de hoje", {
      organization_id: entry.organizationId,
      detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
    });
    return { tratado: false, motivo: "erro_de_leitura" };
  }
  if (!enabled) return { tratado: false, motivo: "modulo_desligado" };

  const { conversa: conversation, falhou: failed } = await readConversation(
    supabase,
    entry.organizationId,
    entry.conversationId,
  );
  if (failed || !conversation) return { tratado: false, motivo: "erro_de_leitura" };
  if (conversation.channel !== "whatsapp") return { tratado: false, motivo: "canal_fora_do_escopo" };

  const draft = readDraft(conversation.metadata, now);
  const step = decideStep({ texto: entry.texto, rascunho: draft, messageId: entry.messageId });

  const ofOmbudsman = draft !== null || step === "iniciar";
  const key = (suffix: string): string =>
    `ouvidoria:${entry.conversationId}:${entry.messageId ?? "sem-mensagem"}:${suffix}`;

  const respond = async (text: string, suffix: string): Promise<boolean> => {
    try {
      await ports.responde({ texto: text, chave: key(suffix) });
      return true;
    } catch (err) {
      logger.warn("[ouvidoria] resposta da Ouvidoria NÃO enviada", {
        organization_id: entry.organizationId,
        conversation_id: entry.conversationId,
        passo: suffix,
        detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
      });
      return false;
    }
  };

  const store = (newValue: OmbudsmanDraft | null) =>
    storeDraft(supabase, entry, conversation.metadata, newValue);

  try {
    if (step === "reentrega") return { tratado: ofOmbudsman, motivo: "reentrega" };

    if (step === "iniciar") {
      const parts = entry.texto && entry.texto.trim() !== "" ? [entry.texto] : [];
      await store({
        estado: "coletando",
        partes: parts,
        resumo: null,
        atualizadoEm: now.toISOString(),
        ultimaMensagemId: entry.messageId,
      });
      await respond(initialText(), "boas-vindas");
      return { tratado: true, motivo: "iniciar" };
    }

    if (draft === null) return { tratado: false, motivo: "nao_e_ouvidoria" };
    const current = draft;

    // ── DESCARTAR
    if (step === "descartar") {
      await store(null);
      await respond(cancellationText(), "cancelamento");
      return { tratado: true, motivo: "descartar" };
    }

    if (step === "registrar") {
      const text = isReportComplete(current.partes);
      const result = await ports.registra({
        texto: text,
        canal: "whatsapp",
        contactId: entry.contactId,
      });

      if (!result.ok) {
        // reentrega de contar duas vezes):
        await respond(failureText(), "falha");
        logger.error("[ouvidoria] manifestação NÃO registrada — o cliente não recebe protocolo", {
          organization_id: entry.organizationId,
          conversation_id: entry.conversationId,
          motivo: result.erro,
        });
        return { tratado: true, motivo: "registro_falhou" };
      }

      await store(null);
      await respond(
        confirmationText(result.manifestacao.protocolo),
        `confirmacao:${result.manifestacao.protocolo}`,
      );
      logger.info("[ouvidoria] manifestação registrada pelo WhatsApp", {
        organization_id: entry.organizationId,
        conversation_id: entry.conversationId,
        manifestacao_id: result.manifestacao.id,
        protocolo: result.manifestacao.protocolo,
      });
      return { tratado: true, motivo: "registrar", manifestacao: result.manifestacao };
    }

    // ── ACUMULAR / RESUMIR: o texto novo entra no relato (ou estoura o teto).
    const newValue = (entry.texto ?? "").trim();
    const parts = newValue === "" ? current.partes : [...current.partes, newValue];
    const integer = isReportComplete(parts);

    if (integer.length > MAX_TEXT_LENGTH) {
      await respond(limitText(), "limite");
      return { tratado: true, motivo: "limite" };
    }

    if (step === "acumular") {
      await store({
        estado: "coletando",
        partes: parts,
        resumo: null,
        atualizadoEm: now.toISOString(),
        ultimaMensagemId: entry.messageId,
      });
      return { tratado: true, motivo: "acumular" };
    }

    const partsOfSummary = isEndOfReport(entry.texto) ? current.partes : parts;
    const summary = summarizeReport(partsOfSummary);
    await store({
      estado: "confirmando",
      partes: partsOfSummary,
      resumo: summary,
      atualizadoEm: now.toISOString(),
      ultimaMensagemId: entry.messageId,
    });
    await respond(summaryText(summary, partsOfSummary.length), "resumo");
    return { tratado: true, motivo: "resumir" };
  } catch (err) {
    logger.error("[ouvidoria] fluxo do WhatsApp falhou (a mensagem não vira card)", {
      organization_id: entry.organizationId,
      conversation_id: entry.conversationId,
      detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
    });
    return { tratado: ofOmbudsman, motivo: "erro_interno" };
  }
}

export function ombudsmanPorts(
  supabase: SupabaseClient,
  entry: OmbudsmanInput,
): OmbudsmanPorts {
  return {
    async responde({ texto: text, chave: key }) {
      const { sendMessageHandler } = await import("@/app/api/v1/messages/_handler");
      await sendMessageHandler(
        supabase,
        {
          organization_id: entry.organizationId,
          actor: { type: "webhook_source", id: "ouvidoria" },
          requestId: key,
        },
        {
          conversation_id: entry.conversationId,
          type: "text",
          body: text,
          metadata: { idempotency_key: key, [REPLY_MARK]: true },
        },
      );
    },

    async registra({ texto: text, canal: channel, contactId }) {
      return registerReport(
        { supabase, organizationId: entry.organizationId },
        { texto: text, canal: channel, contactId },
      );
    },
  };
}
