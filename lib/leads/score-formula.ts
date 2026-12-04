import type { RiskBucket } from "@/lib/leads/risk-radar";
import { resolveBand, type ScoreBand } from "@/lib/kanban/score-band";




export interface SinaisDoLead {
  commitments: string[];
  objections: string[];

  checkpointId: string | null;

  qualification: Record<string, unknown>;

  risco: RiskBucket;

  status: "open" | "won" | "lost";

  bandAnterior: ScoreBand | null;
}


export interface FatorDoScore {

  pontos: number;
  frase: string;

  ancora?: { kind: "checkpoint" | "message"; id: string };
}


export const FORMULA_V = 1;

export interface ScoreCalculado {

  score: number | null;
  reason: string;

  evidence: {
    formula_v?: number;
    factors?: FatorDoScore[];
  };
  band: ScoreBand | null;

  semSinal?: "sem_lastro_citavel" | "sem_conteudo" | "negocio_fechado";
}


interface Installment {
  pontos: number;
  frase: string;
}

const BASE = 30;
const BY_COMMITMENT = 12;
const BY_OBJECTION = -8;
const BY_FIELD_BANT = 5;
const LIMIT_COMMITMENTS = 3;
const LIMIT_OBJECTIONS = 3;
const LIMIT_BANT = 4;

const MINIMUM_OF_SIGNALS = 2;

const MAX_INSTALLMENTS_IN_PHRASE = 3;


const WEIGHT_RISK: Record<RiskBucket, number> = {
  em_dia: 10,
  em_voo: 0,
  em_risco: -10,
  critico: -20,
};

const PHRASE_RISK: Record<RiskBucket, string> = {
  em_dia: "conversation up to date",
  em_voo: "AI reply on the way",
  em_risco: "no reply for longer than expected",
  critico: "no reply for a long time",
};

function plural(n: number, singular: string, plural_: string): string {
  return `${n} ${n === 1 ? singular : plural_}`;
}


export function calculaScore(signals: SinaisDoLead): ScoreCalculado {


  if (signals.status !== "open") {
    return { score: null, reason: "", evidence: {}, band: null, semSinal: "negocio_fechado" };
  }

  const commitments = signals.commitments.filter((c) => c.trim() !== "");
  const objections = signals.objections.filter((o) => o.trim() !== "");
  const fieldsBant = Object.entries(signals.qualification).filter(
    ([, v]) => typeof v === "string" && v.trim() !== "",
  ).length;



  const nouns = commitments.length + objections.length + fieldsBant;
  if (nouns < MINIMUM_OF_SIGNALS) {
    return { score: null, reason: "", evidence: {}, band: null, semSinal: "sem_conteudo" };
  }
  if (signals.checkpointId === null) {
    return { score: null, reason: "", evidence: {}, band: null, semSinal: "sem_lastro_citavel" };
  }

  const anchor = { kind: "checkpoint" as const, id: signals.checkpointId };
  const factors: FatorDoScore[] = [];
  const nComp = Math.min(commitments.length, LIMIT_COMMITMENTS);
  if (nComp > 0) {
    factors.push({
      pontos: nComp * BY_COMMITMENT,
      frase: plural(nComp, "customer commitment", "customer commitments"),
      ancora: anchor,
    });
  }
  const nObj = Math.min(objections.length, LIMIT_OBJECTIONS);
  if (nObj > 0) {
    factors.push({
      pontos: nObj * BY_OBJECTION,
      frase: plural(nObj, "open objection", "open objections"),
      ancora: anchor,
    });
  }
  const nBant = Math.min(fieldsBant, LIMIT_BANT);
  if (nBant > 0) {

    factors.push({
      pontos: nBant * BY_FIELD_BANT,
      frase: plural(nBant, "qualification item", "qualification items"),
    });
  }


  factors.push({ pontos: WEIGHT_RISK[signals.risco], frase: PHRASE_RISK[signals.risco] });

  const raw = factors.reduce((sum, f) => sum + f.pontos, BASE);
  const score = Math.max(0, Math.min(100, raw));

  const relevant = factors
    .filter((f) => f.pontos !== 0)
    .sort((a, b) => Math.abs(b.pontos) - Math.abs(a.pontos));


  if (!relevant.some((f) => f.ancora)) {
    return { score: null, reason: "", evidence: {}, band: null, semSinal: "sem_lastro_citavel" };
  }



  const named = relevant.slice(0, MAX_INSTALLMENTS_IN_PHRASE);
  const rest = relevant.slice(MAX_INSTALLMENTS_IN_PHRASE);
  const pointsOfRest = rest.reduce((sum, f) => sum + f.pontos, 0);
  const parts = named.map(writeInstallment);
  if (rest.length > 0 && pointsOfRest !== 0) {
    parts.push(
      `${pointsOfRest > 0 ? "+" : "−"}${Math.abs(pointsOfRest)} ` +
        plural(rest.length, "another factor", "outros fatores"),
    );
  }



  if (score !== raw) {
    parts.push(`limitado a ${score}`);
  }

  return {
    score,
    reason: parts.length > 0 ? parts.join(", ") : "no relevant parts beyond the base",
    evidence: { formula_v: FORMULA_V, factors: relevant },
    band: resolveBand(score, signals.bandAnterior),
  };
}

function writeInstallment(f: FatorDoScore): string {
  return `${f.pontos > 0 ? "+" : "−"}${Math.abs(f.pontos)} ${f.frase}`;
}
