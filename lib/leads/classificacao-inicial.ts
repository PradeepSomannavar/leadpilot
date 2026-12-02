
import { CONFIG_CLASSIFICACAO_INICIAL } from "@/lib/leads/config-classificacao-inicial";

export type ClasseInicial = "A" | "B" | "C" | "D" | "nao_avaliado";
export type ResultadoClassificacaoInicial =
  | { status: "desqualificado"; motivo: MotivoDesqualificacao }
  | { status: "revisao_humana"; motivo: MotivoRevisaoHumana }
  | { status: "classificado"; classe: ClasseInicial; percentual: number | null };

export type MotivoDesqualificacao = "contato_invalido" | "sem_consentimento";
export type MotivoRevisaoHumana = "conflito_de_identidade" | "spam_suspeito" | "incoerencia_investimento";

export interface EntradaClassificacaoInicial {
  customFields: Record<string, unknown>;

  phoneNormalizado: string | null;
  consentGranted: boolean;

  consentPerguntado: boolean;

  contatoExistente: { name: string | null } | null;

  nomeDoEnvio: string | null;
}


const PHRASES_WITHOUT_CAPABILITY = new Set(["i can't invest yet", "ainda não posso investir"]);

function normalizeText(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim().toLowerCase() : null;
}


export function avaliarDesqualificacao(input: EntradaClassificacaoInicial): MotivoDesqualificacao | null {
  if (!input.phoneNormalizado) return "contato_invalido";

  if (input.consentPerguntado && !input.consentGranted) return "sem_consentimento";
  return null;
}

const ASSERTIONS_URL = /https?:\/\/|www\./i;
const SEQUENCE_OF_DIGITS_LONG = /\d{8,}/;
const CHARACTER_REPEATED = /(.)\1{4,}/;
const MARKERS_OF_TEST = new Set(["teste", "test", "asdf", "spam", "xxx", "aaaa", "qwerty", "n/a", "-"]);


function nameAppearsSpam(name: string | null): boolean {
  if (!name) return false;
  const n = name.trim();
  if (!n) return false;
  const nLower = n.toLowerCase();
  if (MARKERS_OF_TEST.has(nLower)) return true;
  if (/^\d+$/.test(n)) return true;
  if (n.includes("@") || ASSERTIONS_URL.test(n)) return true;
  if (CHARACTER_REPEATED.test(n)) return true;
  return false;
}


function textFreeAppearsSpam(text: unknown): boolean {
  if (typeof text !== "string" || !text.trim()) return false;
  return ASSERTIONS_URL.test(text) || SEQUENCE_OF_DIGITS_LONG.test(text);
}


function extractValueMaximumBRL(text: unknown): number | null {
  if (typeof text !== "string") return null;
  const matches = [...text.matchAll(/(\d+(?:[.,]\d+)?)\s*mil/gi)];
  if (!matches.length) return null;
  const values = matches.map((m) => Number(m[1]!.replace(",", ".")) * 1000);
  return Math.max(...values);
}


export function avaliarRevisaoHumana(input: EntradaClassificacaoInicial): MotivoRevisaoHumana | null {
  const nameExisting = normalizeText(input.contatoExistente?.name);
  const nameNew = normalizeText(input.nomeDoEnvio);
  if (input.contatoExistente && nameExisting && nameNew && nameExisting !== nameNew) {
    return "conflito_de_identidade";
  }

  if (
    nameAppearsSpam(input.nomeDoEnvio) ||
    textFreeAppearsSpam(input.customFields.company_name) ||
    textFreeAppearsSpam(input.customFields.commercial_challenge)
  ) {
    return "spam_suspeito";
  }

  const investsToday = extractValueMaximumBRL(input.customFields.current_marketing_investment);
  const viableBand = extractValueMaximumBRL(input.customFields.viable_investment_range);
  if (investsToday !== null && viableBand !== null && investsToday > viableBand) {
    return "incoerencia_investimento";
  }

  return null;
}

function bandOfPercentage(percentage: number): "A" | "B" | "C" {
  const { bandas: bands } = CONFIG_CLASSIFICACAO_INICIAL;
  if (percentage >= bands.A.min) return "A";
  if (percentage >= bands.B.min) return "B";
  return "C";
}

export function classificarLeadInicial(input: EntradaClassificacaoInicial): ResultadoClassificacaoInicial {
  const reasonDisqualification = avaliarDesqualificacao(input);
  if (reasonDisqualification) return { status: "desqualificado", motivo: reasonDisqualification };

  const reasonRevision = avaliarRevisaoHumana(input);
  if (reasonRevision) return { status: "revisao_humana", motivo: reasonRevision };

  const rawLocal = Number(input.customFields.respondi_score);
  if (!Number.isFinite(rawLocal)) {

    return { status: "classificado", classe: "nao_avaliado", percentual: null };
  }


  const raw = Math.max(0, Math.min(100, (rawLocal / CONFIG_CLASSIFICACAO_INICIAL.maxScoreConhecido) * 100));
  const percentage = Math.round(raw * 100) / 100;


  const viableBand = normalizeText(input.customFields.viable_investment_range);
  if (viableBand && PHRASES_WITHOUT_CAPABILITY.has(viableBand)) {
    return { status: "classificado", classe: "D", percentual: percentage };
  }



  if (percentage === 0) {
    return { status: "classificado", classe: "D", percentual: percentage };
  }

  return { status: "classificado", classe: bandOfPercentage(percentage), percentual: percentage };
}
