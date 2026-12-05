
import { normalizarTexto } from "@/lib/opt-out/deteccao";
import { recordedRejection } from "@/lib/lgpd/recusa-registrada";


export const NOT_INTERESTED_REASON = "sem_interesse" as const;


export type NotInterestedSource = "ficha" | "conversa_de_prospeccao";


export const UNLABELED_LOSS_REASON = "other" as const;

type Consent = Record<string, unknown>;

function asObject(v: unknown): Consent {
  return v && typeof v === "object" && !Array.isArray(v) ? { ...(v as Consent) } : {};
}


export function conversationProspectingCampaign(metadata: unknown): string | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;
  const id = (metadata as Record<string, unknown>).prospecting_campaign_id;
  return typeof id === "string" && id.trim() !== "" ? id : null;
}


export function isNotInterestedRejection(consent: unknown): boolean {
  if (!recordedRejection(consent, "marketing")) return false;
  const marketing = asObject(asObject(consent).marketing);
  return marketing.motivo === NOT_INTERESTED_REASON;
}


export interface NotInterestedRejection {

  declinedAt: string | null;
  origem: NotInterestedSource;
}


export function readNotInterestedRejection(consent: unknown): NotInterestedRejection | null {
  if (!isNotInterestedRejection(consent)) return null;
  const marketing = asObject(asObject(consent).marketing);
  const data = typeof marketing.declined_at === "string" ? marketing.declined_at : null;
  return {
    declinedAt: data && !Number.isNaN(Date.parse(data)) ? data : null,
    origem: marketing.origem === "conversa_de_prospeccao" ? "conversa_de_prospeccao" : "ficha",
  };
}


export type OfferRejectionStatus = "sem_interesse" | "outra" | null;

export function offerRejectionStatus(consent: unknown): OfferRejectionStatus {
  if (readNotInterestedRejection(consent)) return "sem_interesse";
  return recordedRejection(consent, "marketing") ? "outra" : null;
}


export const NO_CARD_WINDOW_AFTER_REJECTION_MS = 6 * 60 * 60 * 1000;


export function recentNotInterestedRejection(consent: unknown, nowMs: number): boolean {
  const rejection = readNotInterestedRejection(consent);
  if (!rejection?.declinedAt) return false;
  const age = nowMs - Date.parse(rejection.declinedAt);

  return age > -60_000 && age < NO_CARD_WINDOW_AFTER_REJECTION_MS;
}


export function consentWithNotInterested(
  consent: unknown,
  data: { agora: string; origem: NotInterestedSource },
): Consent | null {
  if (recordedRejection(consent, "marketing")) return null;
  const current = asObject(consent);
  const previous = current.marketing && typeof current.marketing === "object" ? current.marketing : null;
  return {
    ...current,
    marketing: {
      granted: false,
      declined_at: data.agora,
      motivo: NOT_INTERESTED_REASON,
      origem: data.origem,
      anterior: previous,
    },
  };
}


export function consentWithoutNotInterested(consent: unknown): Consent | null {
  if (!isNotInterestedRejection(consent)) return null;
  const current = asObject(consent);
  const previous = asObject(current.marketing).anterior;
  const rest = { ...current };
  delete rest.marketing;
  return previous && typeof previous === "object" && !Array.isArray(previous)
    ? { ...rest, marketing: previous }
    : rest;
}


const LABELS_EQUIVALENT = new Set([
  "not interested",
  "nao tem interesse",
  "nao tenho interesse",
  "sem interesse",
  "nao teve interesse",
  "nao ha interesse",
  "desinteresse",
  "desinteressado",
  "nao interessado",
  "nao esta interessado",
]);


export function notInterestedLossReason(settingsOfPipeline: unknown): string {
  const list = asObject(settingsOfPipeline).lost_reasons;
  if (!Array.isArray(list)) return UNLABELED_LOSS_REASON;
  for (const item of list) {
    const label =
      typeof item === "string" ? item : typeof (item as { label?: unknown } | null)?.label === "string"
        ? (item as { label: string }).label
        : null;
    if (!label) continue;
    const key = normalizarTexto(label).replace(/[^a-z ]/gu, "").replace(/\s+/gu, " ").trim();
    if (LABELS_EQUIVALENT.has(key)) return label;
  }
  return UNLABELED_LOSS_REASON;
}
