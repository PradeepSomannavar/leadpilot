/** AVISO DE STATUS DO MODELO no canal OFICIAL DIRETO (fatia 3 do #3635). */
import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

/**
 * O kind deste aviso. Existe separado de `channel_template_review` (o do canal
 * de parceiro) pelo destino e pelo rótulo — ver o cabeçalho.
 */
export const KIND_DO_AVISO_DO_MODELO = "channel_template_review_direct";

export type SeveridadeDoAviso = "info" | "warn" | "critical";

/** O pedaço do evento `template_status` que o aviso consome. */
export interface StatusDoModelo {
  templateName: string;
  templateLanguage: string;
  /** O que a Meta chamou o desfecho: `APPROVED`, `REJECTED`, `PAUSED`… */
  event: string;
  reason: string | null;
}

export interface AvisoDoModelo {
  kind: typeof KIND_DO_AVISO_DO_MODELO;
  severity: SeveridadeDoAviso;
  title: string;
  body: string;
}

interface Desfecho {
  /** Como o operador lê o desfecho. Verbo no particípio: "aprovado". */
  rotulo: string;
  severity: SeveridadeDoAviso;
  /** O que muda para quem trabalha. Nunca repete o rótulo. */
  frase: string;
}

/** Os desfechos que a revisão da Meta produz. */
const DESFECHOS: Record<string, Desfecho> = {
  APPROVED: {
    rotulo: "aprovado",
    severity: "info",
    frase: "Meta approved the template: it can now be chosen in broadcasts.",
  },
  REJECTED: {
    rotulo: "rejeitado",
    severity: "critical",
    frase:
      "Meta rejected the template and it can NOT be sent. Fix the text and send it again for review.",
  },
  PAUSED: {
    rotulo: "pausado",
    severity: "warn",
    frase:
      "Meta paused the template because of the quality of the messages sent. It comes back on its own if quality improves; until then, don't count on it.",
  },
  DISABLED: {
    rotulo: "desativado",
    severity: "critical",
    frase: "Meta deactivated the template: it can no longer be sent.",
  },
  PENDING: {
    rotulo: "under review",
    severity: "info",
    frase: "The template entered Meta's review queue. Nothing to do for now.",
  },
  IN_APPEAL: {
    rotulo: "under appeal",
    severity: "warn",
    frase: "The template is under appeal at Meta. It only becomes valid again when the review ends.",
  },
  PENDING_DELETION: {
    rotulo: "awaiting deletion",
    severity: "warn",
    frase: "Meta is deleting the template: it goes offline soon.",
  },
};

/** Motivo da recusa em português, a partir do que a Meta manda. */
const MOTIVOS: Record<string, string> = {
  ABUSIVE_CONTENT: "The text was considered abusive by Meta.",
  INVALID_FORMAT:
    "The format doesn't follow what Meta accepts — check variables, examples, header and buttons.",
  INVALID_MEDIA: "The header image or file wasn't accepted.",
  INVALID_PARAMETER: "One of the template's fields is invalid.",
  INVALID_PARAMETERS: "One of the template's fields is invalid.",
  PROMOTIONAL:
    "The text looks like a promotion, and the chosen category doesn't allow promotional content.",
  TAG_MISMATCH: "The chosen category doesn't match the text's content.",
  INCORRECT_CATEGORY: "The template's category doesn't match the text's content.",
  SCAM: "The text was classified as a scam by Meta.",
};

const STR = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);

/** Motivo legível; `null` quando a Meta não mandou detalhe ou mandou um que não traduzimos. */
export function motivoLegivel(reason: string | null): string | null {
  const cru = STR(reason);
  if (!cru) return null;
  // `NONE` é como a Meta diz "sem motivo" — repassá-lo seria ruído no lugar onde
  // o operador procura a explicação.
  if (cru.toUpperCase() === "NONE") return null;
  return MOTIVOS[cru.trim().toUpperCase()] ?? null;
}

/** O aviso deste evento — ou `null` quando não há o que avisar. */
export function avisoDoStatusDoModelo(status: StatusDoModelo): AvisoDoModelo | null {
  const desfecho = DESFECHOS[status.event?.toUpperCase() ?? ""];
  if (!desfecho) return null;

  const nome = STR(status.templateName);
  const idioma = STR(status.templateLanguage);
  if (!nome || !idioma) return null;

  const motivo = status.event.toUpperCase() === "REJECTED" ? motivoLegivel(status.reason) : null;
  const corpo = [
    desfecho.frase,
    motivo ?? (status.event.toUpperCase() === "REJECTED" ? "Meta didn't detail the reason." : null),
    `Template "${nome}", language ${idioma}. Check it in Connections › Templates.`,
  ]
    .filter((linha): linha is string => !!linha)
    .join(" ");

  return {
    kind: KIND_DO_AVISO_DO_MODELO,
    severity: desfecho.severity,
    // Título curto com o que identifica o assunto na lista: nome + idioma +
    // desfecho.
    title: `Modelo "${nome}" (${idioma}): ${desfecho.rotulo}`,
    body: corpo,
  };
}

export type DesfechoDoAviso = "aviso" | "aviso_repetido" | "sem_aviso" | "aviso_falhou";

/** Como o aviso aparece em `outcomes` da resposta do webhook. */
export function desfechoDoAviso(desfecho: DesfechoDoAviso): string {
  return desfecho === "sem_aviso" ? "modelo" : `modelo:${desfecho}`;
}

export interface AlvoDoAviso {
  organizationId: string;
  /** A conexão do canal — o aviso não vaza para outra conexão da mesma empresa. */
  channelSessionId: string;
}

/** Grava o aviso na Central. NUNCA lança. */
export async function avisarStatusDoModelo(
  admin: SupabaseClient,
  alvo: AlvoDoAviso,
  status: StatusDoModelo,
): Promise<DesfechoDoAviso> {
  const aviso = avisoDoStatusDoModelo(status);
  if (!aviso) return "sem_aviso";

  try {
    // `ref_kind`+`ref_id` são o escopo: o dedup do canal de parceiro é por
    // título, e título igual em duas conexões da mesma empresa é o caso normal …
    const { data: jaAberto, error: erroDaConsulta } = await admin
      .from("agent_inbox_items")
      .select("id")
      .eq("organization_id", alvo.organizationId)
      .eq("kind", aviso.kind)
      .eq("ref_kind", "channel_session")
      .eq("ref_id", alvo.channelSessionId)
      .eq("title", aviso.title)
      .eq("status", "open")
      .limit(1)
      .maybeSingle();

    if (erroDaConsulta) {
      // Consulta que falha não é "já existe": seguir para o insert é escolher
      // aviso repetido em vez de aviso nenhum — a Central ruidosa se conserta …
      logger.error("[aviso-do-modelo] dedup não consultado", {
        organization_id: alvo.organizationId,
        channel_session_id: alvo.channelSessionId,
        erro: erroDaConsulta.message,
      });
    }
    if (jaAberto) return "aviso_repetido";

    const { error } = await admin.from("agent_inbox_items").insert({
      organization_id: alvo.organizationId,
      kind: aviso.kind,
      severity: aviso.severity,
      title: aviso.title,
      body: aviso.body,
      ref_kind: "channel_session",
      ref_id: alvo.channelSessionId,
    });

    if (error) {
      logger.error("[aviso-do-modelo] aviso não gravado", {
        organization_id: alvo.organizationId,
        channel_session_id: alvo.channelSessionId,
        model: status.templateName,
        event: status.event,
        erro: error.message,
      });
      return "aviso_falhou";
    }

    return "aviso";
  } catch (erro) {
    logger.error("[aviso-do-modelo] aviso não gravado", {
      organization_id: alvo.organizationId,
      channel_session_id: alvo.channelSessionId,
      model: status.templateName,
      event: status.event,
      erro: erro instanceof Error ? erro.message : String(erro),
    });
    return "aviso_falhou";
  }
}
