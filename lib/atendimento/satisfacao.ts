import type { SupabaseClient } from "@supabase/supabase-js";

import { adiarAteAJanelaAbrir } from "@/lib/automation/janela-do-canal";
import { traduzir } from "@/lib/i18n/dicionario";
import { idiomaDoTexto } from "@/lib/i18n/idiomas";
import { OrgNaoOperanteError } from "@/lib/organizacao/operante";




export const JANELA_DA_NOTA_HORAS = 24;


export const JANELA_MAXIMA_HORAS = 168;


export const TEXTO_DA_PERGUNTA_PADRAO =
  "From 1 to 5, how would you rate this support? Reply with just the number.";

export interface OpcaoDaSatisfacao {
  ligado: boolean;
  janela_horas: number;
  pergunta: string;
}


export function lerOpcaoDaSatisfacao(settings: unknown): OpcaoDaSatisfacao {
  const root = (settings ?? {}) as Record<string, unknown>;
  const block = (root.satisfacao ?? null) as Record<string, unknown> | null;
  const window = Number(block?.janela_horas);
  const question = typeof block?.pergunta === "string" ? block.pergunta.trim() : "";
  return {
    ligado: block?.ligado === true,
    janela_horas:
      Number.isFinite(window) && window >= 1 && window <= JANELA_MAXIMA_HORAS
        ? Math.round(window)
        : JANELA_DA_NOTA_HORAS,
    pergunta: question || TEXTO_DA_PERGUNTA_PADRAO,
  };
}


export function lerNotaDaResposta(text: string | null | undefined): number | null {
  if (typeof text !== "string") return null;
  const cleaned = text
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{2705}\u{274C}]/gu, " ")
    .replace(/^(?:nota|minha nota(?: e| é)?)\s*[:\-]?\s*/iu, "")
    .trim();
  const matched = /^([1-5])(?:[.,!;:)\]]|\s*(?:de\s*)?5)?$/.exec(cleaned.replace(/["'”’]/g, "").trim());
  if (!matched) return null;
  return Number(matched[1]);
}


function expired(expiresAt: string | null | undefined, when: Date): boolean {
  if (!expiresAt) return false;
  const limit = new Date(expiresAt).getTime();
  return Number.isFinite(limit) && when.getTime() > limit;
}

export type DesfechoDoPedido =
  | { pedida: true; pedidoId: string }
  | {
      pedida: false;
      motivo:
        | "desligada"
        | "ja_pedida"
        | "falha_ao_enviar"
        | "sem_contato"
        | "contato_bloqueado"
        | "contato_pessoal"
        | "fora_da_janela"
        | "org_parada"
        | "erro";
    };

interface OrganizationRow {
  settings?: unknown;
  locale?: string | null;
}


export async function pedirSatisfacaoAoEncerrar(
  admin: SupabaseClient,
  input: {
    organizationId: string;
    conversationId: string;
    contactId: string | null;

    channelSessionId?: string | null;
    settings?: unknown;
    agora?: Date;
  },
): Promise<DesfechoDoPedido> {
  let requestId: string | undefined;
  try {
    let settings = input.settings;
    let locale: string | null = null;
    if (settings === undefined) {
      const { data } = await admin
        .from("organizations")
        .select("settings, locale")
        .eq("id", input.organizationId)
        .maybeSingle();
      settings = (data as OrganizationRow | null)?.settings;
      locale = (data as OrganizationRow | null)?.locale ?? null;
    }
    const option = lerOpcaoDaSatisfacao(settings);
    if (!option.ligado) return { pedida: false, motivo: "desligada" };
    if (!input.contactId) return { pedida: false, motivo: "sem_contato" };



    const { data: contact } = await admin
      .from("contacts")
      .select("is_blocked, is_personal")
      .eq("organization_id", input.organizationId)
      .eq("id", input.contactId)
      .maybeSingle();
    const contactRow = contact as { is_blocked?: boolean; is_personal?: boolean } | null;
    if (!contactRow) return { pedida: false, motivo: "sem_contato" };
    if (contactRow.is_blocked === true) return { pedida: false, motivo: "contato_bloqueado" };
    if (contactRow.is_personal === true) return { pedida: false, motivo: "contato_pessoal" };

    const now = input.agora ?? new Date();
    if (
      input.channelSessionId &&
      (await adiarAteAJanelaAbrir(admin, input.organizationId, input.channelSessionId, now)) !== null
    ) {
      return { pedida: false, motivo: "fora_da_janela" };
    }
    const expires = new Date(now.getTime() + option.janela_horas * 60 * 60 * 1000);



    const { data: createdValue, error: requestError } = await admin
      .from("satisfacao_do_atendimento")
      .insert({
        organization_id: input.organizationId,
        conversation_id: input.conversationId,
        contact_id: input.contactId,
        status: "aguardando",
        perguntado_em: now.toISOString(),
        expira_em: expires.toISOString(),
      })
      .select("id")
      .maybeSingle();

    if (requestError) {

      if (requestError.code === "23505") return { pedida: false, motivo: "ja_pedida" };
      return { pedida: false, motivo: "erro" };
    }
    requestId = (createdValue as { id?: string } | null)?.id;
    if (!requestId) return { pedida: false, motivo: "erro" };


    const question =
      option.pergunta === TEXTO_DA_PERGUNTA_PADRAO
        ? traduzir(TEXTO_DA_PERGUNTA_PADRAO, idiomaDoTexto(locale))
        : option.pergunta;

    const { sendMessageHandler } = await import("@/app/api/v1/messages/_handler");
    const message = await sendMessageHandler(
      admin,
      {
        organization_id: input.organizationId,
        actor: { type: "ai_agent", id: "pesquisa-de-satisfacao", role: "agent" },
        requestId: `satisfacao-${input.conversationId}`,
      },
      {
        conversation_id: input.conversationId,
        type: "text",
        body: question,
        metadata: { pesquisa_de_satisfacao: true, pedido_id: requestId },
      },
    );



    if (message.status !== "sent" && message.status !== "queued") {
      await closeWithoutScore(admin, input.organizationId, requestId);
      return { pedida: false, motivo: "falha_ao_enviar" };
    }
    return { pedida: true, pedidoId: requestId };
  } catch (error) {


    if (requestId) {
      try {
        await closeWithoutScore(admin, input.organizationId, requestId);
      } catch {
        // O banco caiu entre o envio e o fechamento: o desfecho continua "não
        // perguntei", e a varredura de vencidos fecha o pedido no fim da janela.
      }
    }
    if (error instanceof OrgNaoOperanteError) return { pedida: false, motivo: "org_parada" };
    return { pedida: false, motivo: "erro" };
  }
}

async function closeWithoutScore(admin: SupabaseClient, organizationId: string, requestId: string): Promise<void> {
  await admin
    .from("satisfacao_do_atendimento")
    .update({ status: "sem_nota" })
    .eq("id", requestId)
    .eq("organization_id", organizationId)
    .eq("status", "aguardando");
}


export async function capturarRespostaDeSatisfacao(
  admin: SupabaseClient,
  input: {
    organizationId: string;
    conversationId: string;
    texto: string | null | undefined;
    messageId?: string | null;
    enviadaEm?: Date;
  },
): Promise<{
  capturada: boolean;
  nota?: number;
  pedidoId?: string;
  motivo?: "sem_pedido" | "nao_e_nota" | "vencida" | "conversa_seguiu";
}> {
  const score = lerNotaDaResposta(input.texto);
  if (score === null) return { capturada: false, motivo: "nao_e_nota" };

  try {
    const { data: request } = await admin
      .from("satisfacao_do_atendimento")
      .select("id, expira_em, perguntado_em")
      .eq("organization_id", input.organizationId)
      .eq("conversation_id", input.conversationId)
      .eq("status", "aguardando")
      .maybeSingle();
    const row = request as { id?: string; expira_em?: string; perguntado_em?: string } | null;
    if (!row?.id) return { capturada: false, motivo: "sem_pedido" };

    const when = input.enviadaEm ?? new Date();
    if (expired(row.expira_em, when)) {
      await admin
        .from("satisfacao_do_atendimento")
        .update({ status: "sem_nota" })
        .eq("id", row.id)
        .eq("status", "aguardando");
      return { capturada: false, motivo: "vencida" };
    }



    const { data: sentAfter, error: sentMessagesError } = await admin
      .from("messages")
      .select("id, metadata")
      .eq("organization_id", input.organizationId)
      .eq("conversation_id", input.conversationId)
      .eq("direction", "outbound")
      .gt("sent_at", row.perguntado_em ?? "1970-01-01T00:00:00.000Z")
      .limit(5);


    if (sentMessagesError) return { capturada: false, motivo: "sem_pedido" };
    const otherItems = ((sentAfter ?? []) as Array<{ metadata?: Record<string, unknown> | null }>).filter(
      (m) => m.metadata?.pesquisa_de_satisfacao !== true,
    );
    if (otherItems.length > 0) {
      await closeWithoutScore(admin, input.organizationId, row.id);
      return { capturada: false, motivo: "conversa_seguiu" };
    }



    const { data: recorded } = await admin
      .from("satisfacao_do_atendimento")
      .update({
        status: "respondida",
        nota: score,
        respondido_em: when.toISOString(),
        mensagem_da_resposta_id: input.messageId ?? null,
      })
      .eq("id", row.id)
      .eq("status", "aguardando")
      .select("id")
      .maybeSingle();
    if (!recorded) return { capturada: false, motivo: "sem_pedido" };
    return { capturada: true, nota: score, pedidoId: row.id };
  } catch {
    return { capturada: false, motivo: "nao_e_nota" };
  }
}


export async function fecharPedidosVencidos(
  admin: SupabaseClient,
  organizationId: string,
): Promise<number> {
  const { data, error } = await admin.rpc("fn_satisfacao_fechar_vencidas", {
    p_org: organizationId,
  });
  if (error) return 0;
  const total = Number(data);
  return Number.isFinite(total) ? total : 0;
}

export interface ResumoDaSatisfacao {
  media: number | null;
  respostas: number;
  pedidos: number;
  sem_nota: number;
  aguardando: number;
  notas: Record<string, number>;
}

/**
 * Média e contagem do período — SÓ para quem gerencia. O piso é conferido na
 * rota (`requireRole("manager")`) e de novo na policy de leitura da tabela:
 */
export async function resumoDaSatisfacao(
  admin: SupabaseClient,
  input: { organizationId: string; de?: string | null; ate?: string | null },
): Promise<ResumoDaSatisfacao> {
  const { data, error } = await admin.rpc("fn_satisfacao_resumo", {
    p_org: input.organizationId,
    p_de: input.de ?? null,
    p_ate: input.ate ?? null,
  });
  if (error) throw new Error(error.message);
  const raw = (data ?? {}) as Record<string, unknown>;
  const number = (key: string): number => {
    const value = Number(raw[key]);
    return Number.isFinite(value) ? value : 0;
  };
  const media = raw.media === null || raw.media === undefined ? null : Number(raw.media);
  return {


    media: media !== null && Number.isFinite(media) ? media : null,
    respostas: number("respostas"),
    pedidos: number("pedidos"),
    sem_nota: number("sem_nota"),
    aguardando: number("aguardando"),
    notas: (raw.notas ?? {}) as Record<string, number>,
  };
}
