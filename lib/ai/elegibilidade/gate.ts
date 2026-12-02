
import {
  AI_GATE_PRE_GO_LIVE,
  lerNumerosDeTeste,
  numeroPodeTestar,
} from "./pre-go-live";
import { ehContatoInterno } from "@/lib/contacts/tags-internas";
import { ehContatoDaEquipe } from "@/lib/contacts/tags-da-equipe";
import { ehOperante } from "@/lib/organizacao/operante";
import { tagsDaEquipeDaOrg, tagsInternasDaOrg } from "@/lib/schemas/settings";

import { donoHumanoVetaIA, lerModoIaComDono } from "./ia-com-dono";


export const AI_GATE_MODES = ["open", "allowlist"] as const;
export type AiGateMode = (typeof AI_GATE_MODES)[number];


export function lerModoDoGate(raw: unknown): AiGateMode {
  return raw === "allowlist" ? "allowlist" : "open";
}

export interface EstadoDeElegibilidade {
  /**
   * `organizations.status` da conversa. Organização não operante (suspensa,
   * redigida, arquivada ou status que ainda não existe) vence todos os vetos …
   */
  orgStatus: string | null;
  /**
   * `channel_sessions.metadata.disabled` — canal desligado pelo operador.
   * Veto que vale SEMPRE (mesmo com o gate aberto): desativado nunca atende.
   */
  canalDesativado: boolean;

  modo: AiGateMode;
  /** `contacts.force_human` — a trava irrevogável pelo agente (regra dura 2). */
  forceHuman: boolean;
  /**
   * `contacts.tags` cruza com `organizations.settings.crm.internal_contact_tags`
   * (#2353):
   */
  contatoInterno: boolean;

  contatoDaEquipe: boolean;

  aiOptOut: boolean;

  botSilencedUntil: Date | number | null;

  assigneeKind: string | null;

  iaComDono: boolean;

  aiAuthorizedAt: Date | null;

  preGoLiveAtivo: boolean;

  numeroDeTesteAutorizado: boolean;

  agora: Date;

  ttlMs: number;
}

export type MotivoDeElegibilidade =
  | "org_nao_operante"
  | "canal_desativado"
  | "gate_aberto"
  | "force_human"
  | "ai_opt_out"
  | "conversa_silenciada"
  | "conversa_de_humano"
  | "contato_interno"
  | "fora_da_lista_de_teste"
  | "numero_de_teste"
  | "sem_autorizacao"
  | "autorizacao_expirada"
  | "autorizado";

export interface DecisaoDeElegibilidade {
  permite: boolean;
  motivo: MotivoDeElegibilidade;

  bloqueioPorAllowlist: boolean;
}


export type DecisaoDaConversa = DecisaoDeElegibilidade & { contatoDaEquipe: boolean };

function silencedNow(until: Date | number | null, now: Date): boolean {
  if (until === null) return false;
  const t = typeof until === "number" ? until : until.getTime();
  return t > now.getTime();
}


export function decidirElegibilidade(e: EstadoDeElegibilidade): DecisaoDeElegibilidade {
  if (!ehOperante(e.orgStatus)) {
    return { permite: false, motivo: "org_nao_operante", bloqueioPorAllowlist: false };
  }
  if (e.canalDesativado) {
    return { permite: false, motivo: "canal_desativado", bloqueioPorAllowlist: false };
  }
  if (e.forceHuman) {
    return { permite: false, motivo: "force_human", bloqueioPorAllowlist: false };
  }


  if (e.aiOptOut) {
    return { permite: false, motivo: "ai_opt_out", bloqueioPorAllowlist: false };
  }
  if (silencedNow(e.botSilencedUntil, e.agora)) {
    return { permite: false, motivo: "conversa_silenciada", bloqueioPorAllowlist: false };
  }
  if (donoHumanoVetaIA(e)) {
    return { permite: false, motivo: "conversa_de_humano", bloqueioPorAllowlist: false };
  }


  if (e.contatoInterno) {
    return { permite: false, motivo: "contato_interno", bloqueioPorAllowlist: false };
  }

  if (e.modo === "open") {
    return { permite: true, motivo: "gate_aberto", bloqueioPorAllowlist: false };
  }

  // No pré-go-live, a lista do canal é a ÚNICA autorização positiva.
  if (e.preGoLiveAtivo) {
    return e.numeroDeTesteAutorizado
      ? { permite: true, motivo: "numero_de_teste", bloqueioPorAllowlist: false }
      : { permite: false, motivo: "fora_da_lista_de_teste", bloqueioPorAllowlist: true };
  }

  // modo 'allowlist': exige condição positiva.
  if (e.aiAuthorizedAt === null) {
    return { permite: false, motivo: "sem_autorizacao", bloqueioPorAllowlist: true };
  }
  const ageMs = e.agora.getTime() - e.aiAuthorizedAt.getTime();
  if (ageMs > e.ttlMs) {
    return { permite: false, motivo: "autorizacao_expirada", bloqueioPorAllowlist: true };
  }
  return { permite: true, motivo: "autorizado", bloqueioPorAllowlist: false };
}


export const AI_ALLOWLIST_TTL_DAYS_DEFAULT = 21;


export function ttlDaAutorizacaoMs(env: Record<string, string | undefined>): number {
  const raw = env.AI_ALLOWLIST_TTL_DAYS;
  const days = raw !== undefined && raw !== "" ? Number(raw) : NaN;
  const effective = Number.isFinite(days) && days > 0 ? days : AI_ALLOWLIST_TTL_DAYS_DEFAULT;
  return effective * 24 * 60 * 60 * 1000;
}


export function normalizarInstante(v: Date | string | number | null | undefined): Date | number | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v;
  if (typeof v === "number") return v;
  if (v === "infinity") return Number.POSITIVE_INFINITY;
  if (v === "-infinity") return Number.NEGATIVE_INFINITY;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}


export function montarEstadoDeElegibilidade(raw: {
  aiGate: unknown;

  orgStatus: string | null | undefined;

  canalDesativado?: unknown;
  aiGateMode?: unknown;
  aiTestPhoneNumbers?: unknown;
  contactPhoneNumber?: string | null;
  forceHuman: unknown;

  contactTags?: readonly string[] | null | undefined;

  orgSettings?: unknown;

  aiOptOut: unknown;
  assigneeKind: string | null;

  metadataDaConversa: unknown;
  botSilencedUntil: Date | string | number | null | undefined;
  aiAuthorizedAt: Date | string | null | undefined;
  agora: Date;
  ttlMs: number;
}): EstadoDeElegibilidade {
  const authorizedAt = normalizarInstante(raw.aiAuthorizedAt);
  const mode = lerModoDoGate(raw.aiGate);
  const preGoLive = mode === "allowlist" && raw.aiGateMode === AI_GATE_PRE_GO_LIVE;
  const testNumbers = lerNumerosDeTeste({ ai_test_phone_numbers: raw.aiTestPhoneNumbers });
  return {
    orgStatus: raw.orgStatus ?? null,
    canalDesativado: raw.canalDesativado === true,
    modo: mode,
    forceHuman: raw.forceHuman === true,
    contatoInterno: ehContatoInterno(raw.contactTags, tagsInternasDaOrg(raw.orgSettings)),
    contatoDaEquipe: ehContatoDaEquipe(raw.contactTags, tagsDaEquipeDaOrg(raw.orgSettings)),
    aiOptOut: raw.aiOptOut === true,
    botSilencedUntil: normalizarInstante(raw.botSilencedUntil),
    assigneeKind: raw.assigneeKind,
    iaComDono: lerModoIaComDono(raw.metadataDaConversa),
    aiAuthorizedAt: authorizedAt instanceof Date ? authorizedAt : null,
    preGoLiveAtivo: preGoLive,
    numeroDeTesteAutorizado:
      preGoLive && numeroPodeTestar(raw.contactPhoneNumber, testNumbers),
    agora: raw.agora,
    ttlMs: raw.ttlMs,
  };
}
