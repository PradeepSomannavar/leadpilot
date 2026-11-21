/**
 * ATENDIMENTO MANUAL PELO CANAL — o dono pegou o celular e respondeu o cliente
 * direto no WhatsApp (ou por outra plataforma ligada à mesma conta).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";
import { normalizarInstante } from "@/lib/ai/elegibilidade/gate";
import { PRAZO_MAX_MINUTOS, PRAZO_MIN_MINUTOS } from "@/lib/escalacao/devolucao-automatica";

/** O prazo documentado acima, e o que vale quando a empresa não ajustou nada. */
export const PRAZO_PADRAO_DO_SILENCIO_MINUTOS = 60;

/**
 * O prazo PADRÃO em milissegundos — o que vale para quem nunca abriu a tela.
 * Ver "O prazo, e por que o padrão é 60 minutos" na docstring do módulo.
 */
export const PRAZO_DO_SILENCIO_MS = PRAZO_PADRAO_DO_SILENCIO_MINUTOS * 60 * 1000;

/** Lê `settings.routing.manual_reply_silence_minutes` sem nunca lançar. */
export function lerPrazoDoSilencioManualMinutos(settings: unknown): number {
  const routing = (settings as { routing?: unknown } | null)?.routing;
  const valor = (routing as { manual_reply_silence_minutes?: unknown } | null)
    ?.manual_reply_silence_minutes;
  if (typeof valor !== "number" || !Number.isFinite(valor)) return PRAZO_PADRAO_DO_SILENCIO_MINUTOS;
  if (valor < PRAZO_MIN_MINUTOS || valor > PRAZO_MAX_MINUTOS) return PRAZO_PADRAO_DO_SILENCIO_MINUTOS;
  return Math.floor(valor);
}

/**
 * O prazo da empresa, em ms. Falha ao ler (rede, RLS, organização sumida) é o
 * padrão:
 */
async function prazoDoSilencioDaEmpresaMs(
  admin: SupabaseClient,
  organizationId: string,
): Promise<number> {
  try {
    const { data, error } = await admin
      .from("organizations")
      .select("settings")
      .eq("id", organizationId)
      .maybeSingle();
    if (error) {
      logger.warn("[atendimento-manual] ajuste do prazo ilegível — vale o padrão de 60 min", {
        organization_id: organizationId,
        detail: error.message.slice(0, 160),
      });
      return PRAZO_DO_SILENCIO_MS;
    }
    const settings = (data as { settings?: unknown } | null)?.settings;
    return lerPrazoDoSilencioManualMinutos(settings) * 60 * 1000;
  } catch (err) {
    logger.warn("[atendimento-manual] leitura do ajuste do prazo lançou — vale o padrão de 60 min", {
      organization_id: organizationId,
      detail: err instanceof Error ? err.message.slice(0, 160) : "erro",
    });
    return PRAZO_DO_SILENCIO_MS;
  }
}

/** Motivo gravado quando uma pessoa responde pelo canal, fora do CRM. */
export const MOTIVO_ATENDIMENTO_MANUAL = "Manual support through the channel (reply outside the CRM)";

/**
 * Motivo gravado quando o operador manda `#off` do celular. Separado do motivo
 * acima de propósito:
 */
export const MOTIVO_COMANDO_OFF = "#off command sent from the phone";

export interface PausaPorAtendimentoManualInput {
  organizationId: string;
  conversationId: string;
  /** Rótulo da origem do evento, só para log (o adapter que chamou se identifica). */
  canal?: string;
  /** Texto gravado em `last_handoff_reason`. Default = `MOTIVO_ATENDIMENTO_MANUAL`. */
  motivo?: string;
  /**
   * `true` grava `'infinity'` (só `#on` pelo celular ou "devolver ao automático"
   * na tela religam) em vez do prazo.
   */
  duravel?: boolean;
  /**
   * O instante da fala humana. INJETADO para o teste não depender do relógio
   * real:
   */
  agora?: Date;
  /**
   * O aviso de que a pausa NÃO foi garantida (#534) — chamado só nesse caso,
   * com o motivo nomeado.
   */
  avisar?: (falha: FalhaDaPausa) => void | Promise<void>;
}

/**
 * POR QUE a pausa não foi garantida. Nomeado porque os dois motivos de zero
 * linhas pedem tratamentos opostos (#534) e porque `false` anônimo é …
 */
export type MotivoDaPausaNaoGravada =
  /** A conversa não existe nesta organização — repetir nunca resolve. */
  | "conversa_inexistente"
  /** A linha existe, mas a escrita não é visível — nem depois da repetição. */
  | "corrida_persistente"
  /** A LEITURA falhou: não há como dizer se a conversa existe. */
  | "leitura_falhou"
  /** A ESCRITA devolveu erro (rede, RLS, constraint). */
  | "escrita_falhou"
  /** Exceção inesperada no caminho. */
  | "erro_inesperado";

/** O que aconteceu de verdade. */
export type ResultadoDaPausa =
  | { pausada: true; gravada: boolean }
  | { pausada: false; motivo: MotivoDaPausaNaoGravada; detalhe?: string };

type LeituraDaConversa =
  | { estado: "ok"; botSilencedUntil: string | null }
  | { estado: "ausente" }
  | { estado: "erro"; detalhe: string };

/** Uma leitura da conversa, sem lançar. */
async function lerConversa(
  admin: SupabaseClient,
  organizationId: string,
  conversationId: string,
): Promise<LeituraDaConversa> {
  try {
    const { data, error } = await admin
      .from("conversations")
      .select("bot_silenced_until")
      .eq("organization_id", organizationId)
      .eq("id", conversationId)
      .maybeSingle();
    if (error) return { estado: "erro", detalhe: error.message.slice(0, 160) };
    if (data == null) return { estado: "ausente" };
    return {
      estado: "ok",
      botSilencedUntil: (data as { bot_silenced_until: string | null }).bot_silenced_until,
    };
  } catch (err) {
    return {
      estado: "erro",
      detalhe: err instanceof Error ? err.message.slice(0, 160) : "erro",
    };
  }
}

type EscritaDaPausa =
  | { estado: "ok"; linhas: number }
  | { estado: "erro"; detalhe: string };

/** UMA escrita da pausa. `linhas` é o que torna a pausa observável. */
async function escreverPausa(
  admin: SupabaseClient,
  input: PausaPorAtendimentoManualInput,
  gravado: string,
  motivo: string,
  agora: Date,
): Promise<EscritaDaPausa> {
  try {
    const { data, error } = await admin
      .from("conversations")
      .update({
        bot_silenced_until: gravado,
        last_handoff_at: agora.toISOString(),
        last_handoff_reason: motivo,
      })
      .eq("organization_id", input.organizationId)
      .eq("id", input.conversationId)
      .select("id");
    if (error) return { estado: "erro", detalhe: error.message.slice(0, 160) };
    return { estado: "ok", linhas: data?.length ?? 0 };
  } catch (err) {
    return { estado: "erro", detalhe: err instanceof Error ? err.message.slice(0, 160) : "erro" };
  }
}

/** O instante do silêncio em vigor, em ms (`-Infinity` = sem silêncio). */
function instanteDoSilencio(valor: string | null): number {
  // Instante ilegível é tratado como "sem silêncio". A leitura conservadora
  // seria não pausar, e ela deixaria a IA falando por cima do humano — o …
  const normalizado = normalizarInstante(valor);
  if (normalizado === null) return Number.NEGATIVE_INFINITY;
  return normalizado instanceof Date ? normalizado.getTime() : normalizado;
}

/**
 * Pausa a IA numa conversa porque uma pessoa respondeu por fora do CRM, pelo
 * prazo da empresa (padrão de 60 min) a contar de `agora` — com MOTIVO quando …
 */
export async function pausarIaPorAtendimentoManualDetalhado(
  admin: SupabaseClient,
  input: PausaPorAtendimentoManualInput,
): Promise<ResultadoDaPausa> {
  const agora = input.agora ?? new Date();
  const motivo = input.motivo ?? MOTIVO_ATENDIMENTO_MANUAL;

  try {
    // Dentro do `try`: um instante inválido não pode derrubar a ingestão.
    const propostoMs = input.duravel
      ? Number.POSITIVE_INFINITY
      : agora.getTime() + (await prazoDoSilencioDaEmpresaMs(admin, input.organizationId));
    const gravado = input.duravel ? "infinity" : new Date(propostoMs).toISOString();

    let leitura = await lerConversa(admin, input.organizationId, input.conversationId);

    // "Não achei a conversa" ainda não é veredito: a linha pode ter acabado de
    // nascer (ou a leitura pegou uma réplica atrasada).
    if (leitura.estado === "ausente") {
      leitura = await lerConversa(admin, input.organizationId, input.conversationId);
    }

    if (leitura.estado === "erro") {
      logger.warn("[atendimento-manual] leitura da conversa falhou — IA não pausada", {
        organization_id: input.organizationId,
        conversation_id: input.conversationId,
        detail: leitura.detalhe,
      });
      return { pausada: false, motivo: "leitura_falhou", detalhe: leitura.detalhe };
    }
    if (leitura.estado === "ausente") {
      // Segunda leitura, mesma resposta: repetir a escrita não mudaria nada.
      logger.error("[atendimento-manual] pausa impossível — conversa inexistente nesta organização", {
        organization_id: input.organizationId,
        conversation_id: input.conversationId,
        motivo: "conversa_inexistente",
      });
      return { pausada: false, motivo: "conversa_inexistente" };
    }

    // NUNCA encurta um silêncio maior já em vigor. `Infinity` (handoff formal)
    // vence qualquer prazo finito; uma janela mais longa que a nossa também.
    if (instanteDoSilencio(leitura.botSilencedUntil) >= propostoMs) {
      return { pausada: true, gravada: false };
    }

    const primeira = await escreverPausa(admin, input, gravado, motivo, agora);
    if (primeira.estado === "erro") {
      logger.warn("[atendimento-manual] pausa da IA não gravada", {
        organization_id: input.organizationId,
        conversation_id: input.conversationId,
        detail: primeira.detalhe,
      });
      return { pausada: false, motivo: "escrita_falhou", detalhe: primeira.detalhe };
    }
    if (primeira.linhas > 0) {
      logger.info("[atendimento-manual] IA pausada — pessoa respondeu pelo canal", {
        organization_id: input.organizationId,
        conversation_id: input.conversationId,
        canal: input.canal ?? "desconhecido",
        silenciada_ate: gravado,
        motivo,
      });
      return { pausada: true, gravada: true };
    }

    // Zero linhas é o mesmo que erro: o `error` do supabase-js fica `null` e só
    // a contagem denuncia.
    logger.warn(
      "[atendimento-manual] pausa da IA não gravada — nenhuma linha afetada; relendo para separar corrida de conversa inexistente",
      {
        organization_id: input.organizationId,
        conversation_id: input.conversationId,
        rows: 0,
      },
    );

    const relida = await lerConversa(admin, input.organizationId, input.conversationId);
    if (relida.estado === "erro") {
      logger.error("[atendimento-manual] releitura falhou depois de zero linhas — pausa NÃO garantida", {
        organization_id: input.organizationId,
        conversation_id: input.conversationId,
        detail: relida.detalhe,
      });
      return { pausada: false, motivo: "leitura_falhou", detalhe: relida.detalhe };
    }
    if (relida.estado === "ausente") {
      // A linha sumiu entre a leitura e a escrita (DELETE concorrente) — ou
      // nunca existiu. Repetir a escrita não muda esse veredito.
      logger.error("[atendimento-manual] conversa desapareceu entre a leitura e a escrita — pausa impossível", {
        organization_id: input.organizationId,
        conversation_id: input.conversationId,
        motivo: "conversa_inexistente",
      });
      return { pausada: false, motivo: "conversa_inexistente" };
    }

    // Corrida confirmada: a linha ESTÁ lá. UMA repetição — nunca um laço.
    const segunda = await escreverPausa(admin, input, gravado, motivo, agora);
    if (segunda.estado === "erro") {
      logger.error("[atendimento-manual] repetição da pausa falhou — IA não pausada", {
        organization_id: input.organizationId,
        conversation_id: input.conversationId,
        detail: segunda.detalhe,
      });
      return { pausada: false, motivo: "escrita_falhou", detalhe: segunda.detalhe };
    }
    if (segunda.linhas > 0) {
      logger.info("[atendimento-manual] IA pausada na repetição — corrida resolvida", {
        organization_id: input.organizationId,
        conversation_id: input.conversationId,
        canal: input.canal ?? "desconhecido",
        silenciada_ate: gravado,
        motivo,
      });
      return { pausada: true, gravada: true };
    }

    logger.error("[atendimento-manual] pausa NÃO garantida — duas escritas sem linha afetada", {
      organization_id: input.organizationId,
      conversation_id: input.conversationId,
      tentativas: 2,
      motivo: "corrida_persistente",
    });
    return { pausada: false, motivo: "corrida_persistente" };
  } catch (err) {
    const detalhe = err instanceof Error ? err.message.slice(0, 160) : "erro";
    logger.warn("[atendimento-manual] pausa da IA lançou", {
      organization_id: input.organizationId,
      conversation_id: input.conversationId,
      detail: detalhe,
    });
    return { pausada: false, motivo: "erro_inesperado", detalhe };
  }
}

/**
 * Pausa a IA numa conversa porque uma pessoa respondeu por fora do CRM, pelo
 * prazo da empresa (`lerPrazoDoSilencioManualMinutos`;
 */
export async function pausarIaPorAtendimentoManual(
  admin: SupabaseClient,
  input: PausaPorAtendimentoManualInput,
): Promise<boolean> {
  const resultado = await pausarIaPorAtendimentoManualDetalhado(admin, input);
  if (resultado.pausada) return resultado.gravada;

  logger.error(
    "[atendimento-manual] PAUSA NÃO GARANTIDA — o chamador não pode seguir como se a IA estivesse pausada",
    {
      organization_id: input.organizationId,
      conversation_id: input.conversationId,
      canal: input.canal ?? "desconhecido",
      motivo: resultado.motivo,
      detalhe: resultado.detalhe,
    },
  );

  const avisar = input.avisar;
  if (avisar) {
    try {
      await avisar({
        organizationId: input.organizationId,
        conversationId: input.conversationId,
        canal: input.canal,
        motivo: resultado.motivo,
        detalhe: resultado.detalhe,
      });
    } catch (err) {
      // O aviso é a SEGUNDA rede. Se ele falhar, a falha original continua
      // visível no erro acima e no retorno — não vira sucesso.
      logger.warn("[atendimento-manual] aviso da pausa não gravada lançou", {
        organization_id: input.organizationId,
        conversation_id: input.conversationId,
        motivo: resultado.motivo,
        detail: err instanceof Error ? err.message.slice(0, 160) : "erro",
      });
    }
  }
  return false;
}

/** O que o chamador precisa saber para avisar alguém da falha. */
export interface FalhaDaPausa {
  organizationId: string;
  conversationId: string;
  canal?: string;
  motivo: MotivoDaPausaNaoGravada;
  detalhe?: string;
}

/** O motivo a carregar no resultado do chamador — `null` quando a IA está pausada. */
export function motivoDaPausaNaoGravada(
  resultado: ResultadoDaPausa,
): MotivoDaPausaNaoGravada | null {
  return resultado.pausada ? null : resultado.motivo;
}

/**
 * Pausa DURÁVEL (`'infinity'`) — o `#off` do celular, e a resposta manual de quem
 * ligou "Comandos pelo celular". A regra é a mesma de cima; só o prazo muda.
 */
export async function pausarIaDuravelmenteDetalhado(
  admin: SupabaseClient,
  input: Omit<PausaPorAtendimentoManualInput, "duravel">,
): Promise<ResultadoDaPausa> {
  return pausarIaPorAtendimentoManualDetalhado(admin, { ...input, duravel: true });
}

/** Atalho booleano da pausa durável — `true` só quando GRAVOU; avisa na falha. */
export async function pausarIaDuravelmente(
  admin: SupabaseClient,
  input: Omit<PausaPorAtendimentoManualInput, "duravel">,
): Promise<boolean> {
  return pausarIaPorAtendimentoManual(admin, { ...input, duravel: true });
}
