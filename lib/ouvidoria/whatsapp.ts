/** OUVIDORIA — O CANAL DO WHATSAPP (#3611, fatia 2). */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import {
  registrarManifestacao,
  TEXTO_MAXIMO,
  type ManifestacaoRegistrada,
  type ResultadoDoRegistro,
} from "@/lib/ouvidoria/registro";
import { ouvidoriaLigada } from "@/lib/schemas/settings";

/** A chave do rascunho dentro de `conversations.metadata`. */
export const CHAVE_NO_METADATA = "ouvidoria";

/** A marca das mensagens que ESTE módulo enviou. */
export const MARCA_DA_RESPOSTA = "ouvidoria";

/** Quanto tempo um rascunho abandonado ainda vale. */
export const VALIDADE_DO_RASCUNHO_MS = 24 * 60 * 60 * 1000;

/** Quantos caracteres do relato o resumo mostra antes de cortar. */
export const TETO_DO_RESUMO = 600;

/** Os dois estados do rascunho — não há terceiro: ou se coleta, ou se confirma. */
export const ESTADOS_DO_RASCUNHO = ["coletando", "confirmando"] as const;

export type EstadoDoRascunho = (typeof ESTADOS_DO_RASCUNHO)[number];

export interface RascunhoDaOuvidoria {
  estado: EstadoDoRascunho;
  /** Os pedaços do relato, na ordem em que chegaram (uma mensagem = um pedaço). */
  partes: string[];
  /** O resumo apresentado; só existe em `confirmando`. */
  resumo: string | null;
  /** ISO do último toque — é o relógio da validade. */
  atualizadoEm: string;
  /** A última mensagem já contabilizada; é a guarda de reentrega. */
  ultimaMensagemId: string | null;
}

// Texto: o que a Ouvidoria diz

/** As frases do fluxo, escritas UMA vez. */
export function textoInicial(): string {
  return (
    "Ombudsman: we received your message. You can write your report in as many messages as you need — when you're finished, reply DONE."
  );
}

export function textoDoResumo(summary: string, messages: number): string {
  const origin = messages > 1 ? ` (${messages} mensagens)` : "";
  return (
    `Summary of your report${origin}:

${summary}

Reply CONFIRM to register it or CANCEL to discard it.`
  );
}

/** A ÚNICA frase que pode carregar protocolo — e só com a linha já gravada. */
export function textoDaConfirmacao(protocol: string): string {
  return (
    `Report registered. Reference number ${protocol}. Keep this number to follow its progress.`
  );
}

/**
 * A frase da falha. Sem protocolo, sem "registrado", e dizendo o que de fato
 * aconteceu: NADA foi gravado.
 */
export function textoDaFalha(): string {
  return (
    "We couldn't register your report right now and nothing was saved. Reply CONFIRM to try again."
  );
}

export function textoDoCancelamento(): string {
  return "Report discarded. Nothing was registered.";
}

export function textoDoLimite(): string {
  return (
    "The report reached the maximum size we can store. Reply DONE to check the summary of what was already noted."
  );
}

// Reconhecimento do que a pessoa escreveu

/** Minúsculas, sem acento e com os espaços colapsados. */
export function normalizar(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Sem o ponto/exclamação final, que é ruído para as três perguntas abaixo. */
function withoutScoreFinal(text: string): string {
  return normalizar(text).replace(/[.!?]+$/u, "").trim();
}

/** A mensagem PEDE a Ouvidoria? */
export function pedeOuvidoria(text: string | null): boolean {
  if (!text || text.trim() === "") return false;
  return /\b(ouvidoria|manifesta\w*|reclama\w*|denuncia\w*)\b/u.test(normalizar(text));
}

/** A pessoa terminou de escrever o relato? */
export function ehFimDoRelato(text: string | null): boolean {
  if (!text) return false;
  return /^(pronto|terminei|acabei|fim|acabou|era isso|e isso|so isso|done|finished|im done|thats it|thats all|end)$/u.test(
    withoutScoreFinal(text),
  );
}

/** A pessoa confirmou o registro? Idem: palavra sozinha, não frase. */
export function ehConfirmacao(text: string | null): boolean {
  if (!text) return false;
  return /^(confirmo|confirmar|confirma|sim|pode registrar|registra|registrar|confirm|confirmed|yes|register|submit)$/u.test(
    withoutScoreFinal(text),
  );
}

/** A pessoa desistiu? */
export function ehCancelamento(text: string | null): boolean {
  if (!text) return false;
  return /^(cancelar|cancela|cancelado|nao|nao quero|desisto|desistir|apagar|cancel|canceled|cancelled|no|discard|delete)$/u.test(
    withoutScoreFinal(text),
  );
}

// O relato e o resumo

/** O relato completo, do jeito que vai para a tabela: um pedaço por linha. */
export function relatoCompleto(parts: readonly string[]): string {
  return parts
    .map((part) => part.trim())
    .filter((part) => part !== "")
    .join("\n");
}

/** O RESUMO apresentado antes da confirmação. */
export function resumirRelato(parts: readonly string[]): string {
  const integer = parts
    .map((part) => part.replace(/\s+/g, " ").trim())
    .filter((part) => part !== "")
    .join(" ");
  if (integer.length <= TETO_DO_RESUMO) return integer;

  const cut = integer.slice(0, TETO_DO_RESUMO);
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

/** Lê o rascunho do `metadata` da conversa — ou `null`. */
export function lerRascunho(
  metadata: unknown,
  now: Date = new Date(),
  validityMs: number = VALIDADE_DO_RASCUNHO_MS,
): RascunhoDaOuvidoria | null {
  const block = object(object(metadata)?.[CHAVE_NO_METADATA]);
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

/**
 * O `metadata` novo com o rascunho posto — ou limpo (`null`), quando o fluxo
 * acabou.
 */
export function comRascunho(
  metadata: unknown,
  draft: RascunhoDaOuvidoria | null,
): Record<string, unknown> {
  return { ...(object(metadata) ?? {}), [CHAVE_NO_METADATA]: draft };
}

// A decisão pura

export type PassoDaOuvidoria =
  /** Abriu a conversa: boas-vindas e primeiro pedaço do relato. */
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

export interface PerguntaDoPasso {
  texto: string | null;
  rascunho: RascunhoDaOuvidoria | null;
  /** Só para a guarda de reentrega. */
  messageId: string | null;
}

/** O que fazer com ESTA mensagem, dado o rascunho da conversa. */
export function decidirPasso(input: PerguntaDoPasso): PassoDaOuvidoria {
  const { texto: text, rascunho: draft } = input;

  // Reentrega do provedor: a MESMA mensagem não vira segundo pedaço do relato
  // nem segunda resposta. Vale em qualquer estado.
  if (draft && input.messageId && draft.ultimaMensagemId === input.messageId) {
    return "reentrega";
  }

  if (!draft) return pedeOuvidoria(text) ? "iniciar" : "acumular";

  if (draft.estado === "confirmando") {
    if (ehCancelamento(text)) return "descartar";
    if (ehConfirmacao(text)) return "registrar";
    // Texto novo depois do resumo: entra no relato e o resumo é refeito.
    return "resumir";
  }

  // `coletando`
  if (ehFimDoRelato(text)) return "resumir";
  // Confirmar/descartar antes de terminar o relato não faz sentido — a palavra
  // entra no relato como qualquer outra, e o resumo só sai no PRONTO.
  return "acumular";
}

// As portas e o orquestrador

export interface PortasDaOuvidoria {
  /** Manda o texto para a conversa. A chave é a idempotência do envio. */
  responde(entry: { texto: string; chave: string }): Promise<void>;
  /** A gravação da fatia 1. Injetável para o teste poder falhar de propósito. */
  registra(entry: {
    texto: string;
    canal: "whatsapp";
    contactId: string;
  }): Promise<ResultadoDoRegistro>;
  /** O relógio; injetável porque a validade do rascunho é medida nele. */
  agora?: Date;
}

export interface EntradaDaOuvidoria {
  organizationId: string;
  conversationId: string;
  contactId: string;
  messageId: string | null;
  texto: string | null;
}

export interface Atendimento {
  /**
   * `true` = esta mensagem é da Ouvidoria e a ingestão deve PARAR aqui: nada de
   * funil, nada de agente, nada de campanha.
   */
  tratado: boolean;
  /** Por que — vira log e é o que o teste lê sem adivinhar. */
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
  /** Só quando a linha foi gravada — e é o protocolo DELA. */
  manifestacao?: ManifestacaoRegistrada;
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
  entry: EntradaDaOuvidoria,
  metadata: unknown,
  draft: RascunhoDaOuvidoria | null,
): Promise<boolean> {
  const { error } = await supabase
    .from("conversations")
    .update({ metadata: comRascunho(metadata, draft) })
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

/** Recebe uma mensagem de ENTRADA e conduz a conversa da Ouvidoria. */
export async function atenderOuvidoriaNoWhatsApp(
  supabase: SupabaseClient,
  entry: EntradaDaOuvidoria,
  ports: PortasDaOuvidoria,
): Promise<Atendimento> {
  const now = ports.agora ?? new Date();

  // 1) A porta de entrada do módulo. Falha de leitura aqui NÃO desvia: sem saber
  //    se o módulo está ligado, o comportamento tem de ser o de hoje.
  let enabled = false;
  try {
    const { data, error } = await supabase
      .from("organizations")
      .select("settings")
      .eq("id", entry.organizationId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    enabled = ouvidoriaLigada(object(data)?.settings);
  } catch (err) {
    logger.warn("[ouvidoria] leitura da ativação falhou — ingestão segue o fluxo de hoje", {
      organization_id: entry.organizationId,
      detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
    });
    return { tratado: false, motivo: "erro_de_leitura" };
  }
  if (!enabled) return { tratado: false, motivo: "modulo_desligado" };

  // 2) A conversa. Canal e rascunho saem da MESMA linha — duas leituras da mesma
  //    conversa divergiriam na primeira mensagem que chegasse no meio.
  const { conversa: conversation, falhou: failed } = await readConversation(
    supabase,
    entry.organizationId,
    entry.conversationId,
  );
  if (failed || !conversation) return { tratado: false, motivo: "erro_de_leitura" };
  // O fluxo é do WhatsApp (fatia 2). Instagram e Facebook seguem o de hoje até
  // a fatia que os trouxer — e o desvio não pode valer para eles.
  if (conversation.channel !== "whatsapp") return { tratado: false, motivo: "canal_fora_do_escopo" };

  const draft = lerRascunho(conversation.metadata, now);
  const step = decidirPasso({ texto: entry.texto, rascunho: draft, messageId: entry.messageId });

  // A partir daqui a conversa É da Ouvidoria quando: já havia rascunho, ou a
  // mensagem pediu a Ouvidoria. Qualquer erro abaixo continua sem tocar no funil.
  const ofOmbudsman = draft !== null || step === "iniciar";
  const key = (suffix: string): string =>
    `ouvidoria:${entry.conversationId}:${entry.messageId ?? "sem-mensagem"}:${suffix}`;

  /** Envia, e transforma falha de envio em log — o fluxo de dados continua. */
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

  const store = (newValue: RascunhoDaOuvidoria | null) =>
    storeDraft(supabase, entry, conversation.metadata, newValue);

  try {
    if (step === "reentrega") return { tratado: ofOmbudsman, motivo: "reentrega" };

    // escreve "gostaria de fazer uma reclamação: o pedido não chegou" não
    // pode ter a reclamação descartada em nome da cortesia.
    if (step === "iniciar") {
      const parts = entry.texto && entry.texto.trim() !== "" ? [entry.texto] : [];
      await store({
        estado: "coletando",
        partes: parts,
        resumo: null,
        atualizadoEm: now.toISOString(),
        ultimaMensagemId: entry.messageId,
      });
      await respond(textoInicial(), "boas-vindas");
      return { tratado: true, motivo: "iniciar" };
    }

    // ── Nada de rascunho e nada de Ouvidoria nesta mensagem: comportamento de
    //    hoje, sem tocar em nada.
    if (draft === null) return { tratado: false, motivo: "nao_e_ouvidoria" };
    const current = draft;

    // ── DESCARTAR
    if (step === "descartar") {
      await store(null);
      await respond(textoDoCancelamento(), "cancelamento");
      return { tratado: true, motivo: "descartar" };
    }

    // garantia central da issue, e a ordem não é estilo: um `await` invertido
    // aqui manda para o cliente um protocolo que não existe.
    if (step === "registrar") {
      const text = relatoCompleto(current.partes);
      const result = await ports.registra({
        texto: text,
        canal: "whatsapp",
        contactId: entry.contactId,
      });

      if (!result.ok) {
        // O rascunho fica DE PÉ (inclusive o `ultimaMensagemId`, que impede a
        // reentrega de contar duas vezes):
        await respond(textoDaFalha(), "falha");
        logger.error("[ouvidoria] manifestação NÃO registrada — o cliente não recebe protocolo", {
          organization_id: entry.organizationId,
          conversation_id: entry.conversationId,
          motivo: result.erro,
        });
        return { tratado: true, motivo: "registro_falhou" };
      }

      // Registrada: agora sim a confirmação, com o protocolo DA LINHA gravada
      // (o que `registrarManifestacao` leu de volta no INSERT).
      await store(null);
      await respond(
        textoDaConfirmacao(result.manifestacao.protocolo),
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
    const integer = relatoCompleto(parts);

    if (integer.length > TEXTO_MAXIMO) {
      // Não grava a parte que estourou nem limpa o rascunho: o relato já
      // coletado continua inteiro, e a pessoa é convidada a fechar.
      await respond(textoDoLimite(), "limite");
      return { tratado: true, motivo: "limite" };
    }

    // Em `coletando`, acumular é SILÊNCIO: responder cada mensagem de um relato
    // que chega em cinco partes gasta o número cinco vezes e atropela a pessoa.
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

    // confirmação. Nada é gravado na tabela da fatia 1 aqui.
    const partsOfSummary = ehFimDoRelato(entry.texto) ? current.partes : parts;
    const summary = resumirRelato(partsOfSummary);
    await store({
      estado: "confirmando",
      partes: partsOfSummary,
      resumo: summary,
      atualizadoEm: now.toISOString(),
      ultimaMensagemId: entry.messageId,
    });
    await respond(textoDoResumo(summary, partsOfSummary.length), "resumo");
    return { tratado: true, motivo: "resumir" };
  } catch (err) {
    // Erro nosso em conversa que JÁ identificamos como da Ouvidoria: `tratado`
    // continua verdadeiro para a ingestão não abrir card nenhum.
    logger.error("[ouvidoria] fluxo do WhatsApp falhou (a mensagem não vira card)", {
      organization_id: entry.organizationId,
      conversation_id: entry.conversationId,
      detail: err instanceof Error ? err.message.slice(0, 160) : "desconhecido",
    });
    return { tratado: ofOmbudsman, motivo: "erro_interno" };
  }
}

/** As portas de PRODUÇÃO, no molde de `aviso-fora-do-horario.ts`: */
export function portasDaOuvidoria(
  supabase: SupabaseClient,
  entry: EntradaDaOuvidoria,
): PortasDaOuvidoria {
  return {
    async responde({ texto: text, chave: key }) {
      const { sendMessageHandler } = await import("@/app/api/v1/messages/_handler");
      await sendMessageHandler(
        supabase,
        {
          organization_id: entry.organizationId,
          // Autoria AUTOMAÇÃO: quem escreveu foi uma regra do módulo, não a IA
          // nem uma pessoa — é o vocabulário de `messages.sent_via`.
          actor: { type: "webhook_source", id: "ouvidoria" },
          requestId: key,
        },
        {
          conversation_id: entry.conversationId,
          type: "text",
          body: text,
          metadata: { idempotency_key: key, [MARCA_DA_RESPOSTA]: true },
        },
      );
    },

    async registra({ texto: text, canal: channel, contactId }) {
      return registrarManifestacao(
        { supabase, organizationId: entry.organizationId },
        { texto: text, canal: channel, contactId },
      );
    },
  };
}
