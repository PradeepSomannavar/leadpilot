import type { RiskBucket } from "@/lib/leads/risk-radar";
import { resolveBand, type ScoreBand } from "@/lib/kanban/score-band";

/** O score é FÓRMULA, não chamada de modelo — e a diferença não é de custo. */

/** O que a fórmula lê. Nada aqui é inventado: tudo já existe no sistema. */
export interface SinaisDoLead {
  /** `lead_checkpoints.commitments` do checkpoint mais recente. */
  commitments: string[];
  /** `lead_checkpoints.objections` do mesmo checkpoint. */
  objections: string[];
  /** Id do checkpoint que sustenta os dois acima — o lastro citável. */
  checkpointId: string | null;
  /** `lead_state.qualification` (BANT): só as chaves preenchidas contam. */
  qualification: Record<string, unknown>;
  /** Recência, VINDA do classificador único (`classifyRisk`). */
  risco: RiskBucket;
  /**
   * `crm_leads.status`. Negócio FECHADO não tem probabilidade de fechar —
   * um lead ganho exibindo "72%" para sempre é o dado que não muda decisão …
   */
  status: "open" | "won" | "lost";
  /** Faixa anterior, para a histerese. `null` na primeira vez. */
  bandAnterior: ScoreBand | null;
}

/** Uma parcela do cálculo, ESTRUTURADA — não só dentro da frase. */
export interface FatorDoScore {
  /** Com sinal: o sinal É o número. Campo separado poderia divergir dele. */
  pontos: number;
  frase: string;
  /** Para onde o clique leva, quando existe um ponto no tempo. */
  ancora?: { kind: "checkpoint" | "message"; id: string };
}

/** Versão da fórmula. Sem ela, score de v1 e de v2 são maçã com pera. */
export const FORMULA_V = 1;

export interface ScoreCalculado {
  /** `null` = sinal insuficiente. NUNCA zero — zero é uma afirmação. */
  score: number | null;
  reason: string;
  /** FONTE ÚNICA (migration 0077): só `factors`, cada um com a sua âncora. */
  evidence: {
    formula_v?: number;
    factors?: FatorDoScore[];
  };
  band: ScoreBand | null;
  /** Por que não deu score, quando não deu — para o log, não para a tela. */
  semSinal?: "sem_lastro_citavel" | "sem_conteudo" | "negocio_fechado";
}

/** Uma parcela do cálculo: o quanto mexeu e como isso se lê em português. */
interface Parcela {
  pontos: number;
  frase: string;
}

const BASE = 30;
const POR_COMPROMISSO = 12;
const POR_OBJECAO = -8;
const POR_CAMPO_BANT = 5;
const TETO_COMPROMISSOS = 3;
const TETO_OBJECOES = 3;
const TETO_BANT = 4;
/** Abaixo disto não há score: um sinal só é magro demais para virar porcentagem. */
const MINIMO_DE_SINAIS = 2;
/** O contrato promete três evidências na tela; a frase acompanha. */
const MAX_PARCELAS_NA_FRASE = 3;

/** Recência entra como AJUSTE, com os buckets do classificador único. */
const PESO_RISCO: Record<RiskBucket, number> = {
  em_dia: 10,
  em_voo: 0,
  em_risco: -10,
  critico: -20,
};

const FRASE_RISCO: Record<RiskBucket, string> = {
  em_dia: "conversation up to date",
  em_voo: "AI reply on the way",
  em_risco: "no reply for longer than expected",
  critico: "no reply for a long time",
};

function plural(n: number, singular: string, plural_: string): string {
  return `${n} ${n === 1 ? singular : plural_}`;
}

/** Calcula o score, ou recusa a calcular. */
export function calculaScore(sinais: SinaisDoLead): ScoreCalculado {
  // DELTA 1 — negócio fechado não tem probabilidade de fechar. Vem antes de
  // tudo: não importa quanto sinal exista, a pergunta já foi respondida.
  if (sinais.status !== "open") {
    return { score: null, reason: "", evidence: {}, band: null, semSinal: "negocio_fechado" };
  }

  const compromissos = sinais.commitments.filter((c) => c.trim() !== "");
  const objecoes = sinais.objections.filter((o) => o.trim() !== "");
  const camposBant = Object.entries(sinais.qualification).filter(
    ([, v]) => typeof v === "string" && v.trim() !== "",
  ).length;

  // DELTA 4 — DOIS sinais substantivos, não um. Score construído sobre um
  // único campo preenchido é magro demais para virar porcentagem na tela, e …
  const substantivos = compromissos.length + objecoes.length + camposBant;
  if (substantivos < MINIMO_DE_SINAIS) {
    return { score: null, reason: "", evidence: {}, band: null, semSinal: "sem_conteudo" };
  }
  if (sinais.checkpointId === null) {
    return { score: null, reason: "", evidence: {}, band: null, semSinal: "sem_lastro_citavel" };
  }

  const ancora = { kind: "checkpoint" as const, id: sinais.checkpointId };
  const fatores: FatorDoScore[] = [];
  const nComp = Math.min(compromissos.length, TETO_COMPROMISSOS);
  if (nComp > 0) {
    fatores.push({
      pontos: nComp * POR_COMPROMISSO,
      frase: plural(nComp, "customer commitment", "customer commitments"),
      ancora,
    });
  }
  const nObj = Math.min(objecoes.length, TETO_OBJECOES);
  if (nObj > 0) {
    fatores.push({
      pontos: nObj * POR_OBJECAO,
      frase: plural(nObj, "open objection", "open objections"),
      ancora,
    });
  }
  const nBant = Math.min(camposBant, TETO_BANT);
  if (nBant > 0) {
    // QUALIFICAÇÃO NÃO GANHA ÂNCORA, e a ausência é DECIDIDA — não esquecimento.
    fatores.push({
      pontos: nBant * POR_CAMPO_BANT,
      frase: plural(nBant, "qualification item", "qualification items"),
    });
  }
  // Recência não ganha âncora: ela não é um ponto no tempo da conversa, é a
  // AUSÊNCIA de pontos. Dar-lhe âncora seria apontar para o que não aconteceu.
  fatores.push({ pontos: PESO_RISCO[sinais.risco], frase: FRASE_RISCO[sinais.risco] });

  const bruto = fatores.reduce((soma, f) => soma + f.pontos, BASE);
  const score = Math.max(0, Math.min(100, bruto));

  const relevantes = fatores
    .filter((f) => f.pontos !== 0)
    .sort((a, b) => Math.abs(b.pontos) - Math.abs(a.pontos));

  /** LASTRO CITÁVEL É SOBRE O FATOR, NÃO SOBRE O CHECKPOINT EXISTIR. */
  if (!relevantes.some((f) => f.ancora)) {
    return { score: null, reason: "", evidence: {}, band: null, semSinal: "sem_lastro_citavel" };
  }

  // DELTA 4 (segunda metade) — no máximo TRÊS parcelas nomeadas, que é o que o
  // contrato promete. O resto vira UMA linha agregada em vez de sumir:
  const nomeadas = relevantes.slice(0, MAX_PARCELAS_NA_FRASE);
  const resto = relevantes.slice(MAX_PARCELAS_NA_FRASE);
  const pontosDoResto = resto.reduce((soma, f) => soma + f.pontos, 0);
  const partes = nomeadas.map(escreveParcela);
  if (resto.length > 0 && pontosDoResto !== 0) {
    partes.push(
      `${pontosDoResto > 0 ? "+" : "−"}${Math.abs(pontosDoResto)} ` +
        plural(resto.length, "another factor", "outros fatores"),
    );
  }

  // O CLAMP PRECISA APARECER. É o único caso em que a soma das parcelas não dá o
  // número exibido — e uma razão que não fecha com o próprio score é …
  if (score !== bruto) {
    partes.push(`limitado a ${score}`);
  }

  return {
    score,
    reason: partes.length > 0 ? partes.join(", ") : "no relevant parts beyond the base",
    evidence: { formula_v: FORMULA_V, factors: relevantes },
    band: resolveBand(score, sinais.bandAnterior),
  };
}

function escreveParcela(f: FatorDoScore): string {
  return `${f.pontos > 0 ? "+" : "−"}${Math.abs(f.pontos)} ${f.frase}`;
}
