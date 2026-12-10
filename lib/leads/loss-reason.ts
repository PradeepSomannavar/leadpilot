import { IDIOMA_PADRAO, type Idioma } from "@/lib/i18n/idiomas";
import { translate } from "@/lib/i18n/dicionario";
import { CANONICAL_LOST_REASONS } from "@/lib/schemas/leads";




export const TRANSFER_REASON = "moved_to_another_pipeline";


export const DEFAULT_CHANGE_REASON = TRANSFER_REASON;


export function sourceLossReason(provided?: string | null): string {
  const clean = provided?.trim();
  return clean && clean.length > 0 ? clean : DEFAULT_CHANGE_REASON;
}



export const LOSS_REASON_REQUIRED =
  "Provide the reason for the loss: use “Mark as lost” in the card menu, which asks for the reason.";


export const LOSS_REASON_OUTSIDE_VOCABULARY =
  "That loss reason isn't on this pipeline's list — choose one of the configured reasons.";


export interface DestinationStage {
  id?: string;
  name?: string | null;
  is_lost?: boolean | null;
}


export type LossReasonPatch = { lost_reason?: string };

export type LossReasonVerdict =
  | { ok: true; patch: LossReasonPatch }
  | {
      ok: false;

      codigo: "lost_reason_required";
      mensagem: string;
    };


export function timelineLossReason(reason: string): string {
  return `Perdido — ${reason}`;
}


export function lostStage(stage: DestinationStage | null | undefined): boolean {
  return stage?.is_lost === true;
}


export function decideLossReason(input: {
  etapaDeDestino: DestinationStage | null | undefined;

  motivo?: string | null;

  motivoAtual?: string | null;
  idioma?: Idioma | null;
}): LossReasonVerdict {
  if (!lostStage(input.etapaDeDestino)) return { ok: true, patch: {} };

  const reason = (input.motivo ?? "").trim();
  if (reason.length > 0) return { ok: true, patch: { lost_reason: reason } };

  const current = (input.motivoAtual ?? "").trim();
  if (current.length > 0) return { ok: true, patch: {} };

  return {
    ok: false,
    codigo: "lost_reason_required",
    mensagem: translate(LOSS_REASON_REQUIRED, input.idioma ?? IDIOMA_PADRAO),
  };
}


export function lossReasonRejection(language?: Idioma | null): {
  codigo: "lost_reason_required";
  mensagem: string;
} {
  return {
    codigo: "lost_reason_required",
    mensagem: translate(LOSS_REASON_REQUIRED, language ?? IDIOMA_PADRAO),
  };
}


export function databaseLossReasonRejection(
  error: { code?: string | null; message?: string | null } | null | undefined,
  language?: Idioma | null,
): { codigo: "lost_reason_required" | "lost_reason_invalid"; mensagem: string } | null {
  const code = error?.code ?? "";
  const text = error?.message ?? "";

  if (code === "23514" && text.includes("crm_leads_lost_reason_required")) {
    return lossReasonRejection(language);
  }
  if (code === "22023" && text.includes("lost_reason_required")) {
    return lossReasonRejection(language);
  }
  if (code === "22023" && text.includes("lost_reason_invalid")) {
    return {
      codigo: "lost_reason_invalid",
      mensagem: translate(LOSS_REASON_OUTSIDE_VOCABULARY, language ?? IDIOMA_PADRAO),
    };
  }
  return null;
}


export function recusaDeMotivoForaDoVocabulario(input: {
  motivo?: string | null;
  settingsDoFunil: unknown;
  idioma?: Idioma | null;
}): { codigo: "lost_reason_invalid"; mensagem: string } | null {
  const reason = (input.motivo ?? "").trim();
  if (reason.length === 0) return null;

  const extras = (input.settingsDoFunil as { lost_reasons?: unknown } | null | undefined)
    ?.lost_reasons;
  const accepted = new Set<string>([
    ...CANONICAL_LOST_REASONS,


    ...(Array.isArray(extras)
      ? extras
          .map((v) => (typeof v === "string" ? v : (v as { label?: unknown } | null)?.label))
          .filter((v): v is string => typeof v === "string" && v.length > 0)
      : []),
  ]);
  if (accepted.has(reason)) return null;

  return {
    codigo: "lost_reason_invalid",
    mensagem: translate(LOSS_REASON_OUTSIDE_VOCABULARY, input.idioma ?? IDIOMA_PADRAO),
  };
}
