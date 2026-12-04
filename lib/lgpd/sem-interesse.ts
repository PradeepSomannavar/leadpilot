
import { normalizarTexto } from "@/lib/opt-out/deteccao";
import { recusaRegistrada } from "@/lib/lgpd/recusa-registrada";


export const MOTIVO_SEM_INTERESSE = "sem_interesse" as const;


export type OrigemDoSemInteresse = "ficha" | "conversa_de_prospeccao";


export const MOTIVO_DE_PERDA_SEM_ROTULO = "other" as const;

type Consent = Record<string, unknown>;

function asObject(v: unknown): Consent {
  return v && typeof v === "object" && !Array.isArray(v) ? { ...(v as Consent) } : {};
}


export function campanhaDeProspeccaoDaConversa(metadata: unknown): string | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;
  const id = (metadata as Record<string, unknown>).prospecting_campaign_id;
  return typeof id === "string" && id.trim() !== "" ? id : null;
}


export function ehRecusaSemInteresse(consent: unknown): boolean {
  if (!recusaRegistrada(consent, "marketing")) return false;
  const marketing = asObject(asObject(consent).marketing);
  return marketing.motivo === MOTIVO_SEM_INTERESSE;
}


export interface RecusaSemInteresse {

  declinedAt: string | null;
  origem: OrigemDoSemInteresse;
}


export function lerRecusaSemInteresse(consent: unknown): RecusaSemInteresse | null {
  if (!ehRecusaSemInteresse(consent)) return null;
  const marketing = asObject(asObject(consent).marketing);
  const data = typeof marketing.declined_at === "string" ? marketing.declined_at : null;
  return {
    declinedAt: data && !Number.isNaN(Date.parse(data)) ? data : null,
    origem: marketing.origem === "conversa_de_prospeccao" ? "conversa_de_prospeccao" : "ficha",
  };
}


export type SituacaoDaRecusaDeOfertas = "sem_interesse" | "outra" | null;

export function situacaoDaRecusaDeOfertas(consent: unknown): SituacaoDaRecusaDeOfertas {
  if (lerRecusaSemInteresse(consent)) return "sem_interesse";
  return recusaRegistrada(consent, "marketing") ? "outra" : null;
}


export const JANELA_SEM_CARD_DEPOIS_DA_RECUSA_MS = 6 * 60 * 60 * 1000;


export function recusaSemInteresseRecente(consent: unknown, nowMs: number): boolean {
  const rejection = lerRecusaSemInteresse(consent);
  if (!rejection?.declinedAt) return false;
  const age = nowMs - Date.parse(rejection.declinedAt);

  return age > -60_000 && age < JANELA_SEM_CARD_DEPOIS_DA_RECUSA_MS;
}


export function consentComSemInteresse(
  consent: unknown,
  data: { agora: string; origem: OrigemDoSemInteresse },
): Consent | null {
  if (recusaRegistrada(consent, "marketing")) return null;
  const current = asObject(consent);
  const previous = current.marketing && typeof current.marketing === "object" ? current.marketing : null;
  return {
    ...current,
    marketing: {
      granted: false,
      declined_at: data.agora,
      motivo: MOTIVO_SEM_INTERESSE,
      origem: data.origem,
      anterior: previous,
    },
  };
}


export function consentSemASemInteresse(consent: unknown): Consent | null {
  if (!ehRecusaSemInteresse(consent)) return null;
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


export function motivoDePerdaSemInteresse(settingsOfPipeline: unknown): string {
  const list = asObject(settingsOfPipeline).lost_reasons;
  if (!Array.isArray(list)) return MOTIVO_DE_PERDA_SEM_ROTULO;
  for (const item of list) {
    const label =
      typeof item === "string" ? item : typeof (item as { label?: unknown } | null)?.label === "string"
        ? (item as { label: string }).label
        : null;
    if (!label) continue;
    const key = normalizarTexto(label).replace(/[^a-z ]/gu, "").replace(/\s+/gu, " ").trim();
    if (LABELS_EQUIVALENT.has(key)) return label;
  }
  return MOTIVO_DE_PERDA_SEM_ROTULO;
}
