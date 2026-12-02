import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

export const KIND_DO_AVISO_DO_MODELO = "channel_template_review_direct";

export type SeveridadeDoAviso = "info" | "warn" | "critical";

export interface StatusDoModelo {
  templateName: string;
  templateLanguage: string;
  event: string;
  reason: string | null;
}

export interface AvisoDoModelo {
  kind: typeof KIND_DO_AVISO_DO_MODELO;
  severity: SeveridadeDoAviso;
  title: string;
  body: string;
}

interface Outcome {
  rotulo: string;
  severity: SeveridadeDoAviso;
  frase: string;
}

const OUTCOMES: Record<string, Outcome> = {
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

const REASONS: Record<string, string> = {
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

export function motivoLegivel(reason: string | null): string | null {
  const raw = STR(reason);
  if (!raw) return null;
  if (raw.toUpperCase() === "NONE") return null;
  return REASONS[raw.trim().toUpperCase()] ?? null;
}

export function avisoDoStatusDoModelo(status: StatusDoModelo): AvisoDoModelo | null {
  const outcome = OUTCOMES[status.event?.toUpperCase() ?? ""];
  if (!outcome) return null;

  const name = STR(status.templateName);
  const language = STR(status.templateLanguage);
  if (!name || !language) return null;

  const reasonLocal = status.event.toUpperCase() === "REJECTED" ? motivoLegivel(status.reason) : null;
  const bodyLocal = [
    outcome.frase,
    reasonLocal ?? (status.event.toUpperCase() === "REJECTED" ? "Meta didn't detail the reason." : null),
    `Template "${name}", language ${language}. Check it in Connections › Templates.`,
  ]
    .filter((row): row is string => !!row)
    .join(" ");

  return {
    kind: KIND_DO_AVISO_DO_MODELO,
    severity: outcome.severity,
    title: `Modelo "${name}" (${language}): ${outcome.rotulo}`,
    body: bodyLocal,
  };
}

export type DesfechoDoAviso = "aviso" | "aviso_repetido" | "sem_aviso" | "aviso_falhou";

export function desfechoDoAviso(outcomeLocal: DesfechoDoAviso): string {
  return outcomeLocal === "sem_aviso" ? "modelo" : `modelo:${outcomeLocal}`;
}

export interface AlvoDoAviso {
  organizationId: string;
  channelSessionId: string;
}

export async function avisarStatusDoModelo(
  admin: SupabaseClient,
  target: AlvoDoAviso,
  status: StatusDoModelo,
): Promise<DesfechoDoAviso> {
  const notice = avisoDoStatusDoModelo(status);
  if (!notice) return "sem_aviso";

  try {
    const { data: alreadyOpen, error: errorOfQuery } = await admin
      .from("agent_inbox_items")
      .select("id")
      .eq("organization_id", target.organizationId)
      .eq("kind", notice.kind)
      .eq("ref_kind", "channel_session")
      .eq("ref_id", target.channelSessionId)
      .eq("title", notice.title)
      .eq("status", "open")
      .limit(1)
      .maybeSingle();

    if (errorOfQuery) {
      logger.error("[aviso-do-modelo] dedup não consultado", {
        organization_id: target.organizationId,
        channel_session_id: target.channelSessionId,
        erro: errorOfQuery.message,
      });
    }
    if (alreadyOpen) return "aviso_repetido";

    const { error } = await admin.from("agent_inbox_items").insert({
      organization_id: target.organizationId,
      kind: notice.kind,
      severity: notice.severity,
      title: notice.title,
      body: notice.body,
      ref_kind: "channel_session",
      ref_id: target.channelSessionId,
    });

    if (error) {
      logger.error("[aviso-do-modelo] aviso não gravado", {
        organization_id: target.organizationId,
        channel_session_id: target.channelSessionId,
        model: status.templateName,
        event: status.event,
        erro: error.message,
      });
      return "aviso_falhou";
    }

    return "aviso";
  } catch (errorLocal) {
    logger.error("[aviso-do-modelo] aviso não gravado", {
      organization_id: target.organizationId,
      channel_session_id: target.channelSessionId,
      model: status.templateName,
      event: status.event,
      erro: errorLocal instanceof Error ? errorLocal.message : String(errorLocal),
    });
    return "aviso_falhou";
  }
}
