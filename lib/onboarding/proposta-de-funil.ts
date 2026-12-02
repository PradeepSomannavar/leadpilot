
import { LEAD_STAGES, type LeadStage } from "@/lib/agent-engine/agent/lead-state";
import { chaveDeNome } from "@/lib/leads/stage-editing";


export interface EtapaProposta {

  nome: string;

  passo: LeadStage | null;
}

export interface PropostaDeFunil {

  nome: string;
  etapas: EtapaProposta[];
}


export const MIN_ETAPAS = 4;
export const MAX_ETAPAS = 8;

function isStep(v: unknown): v is LeadStage {
  return typeof v === "string" && (LEAD_STAGES as readonly string[]).includes(v);
}

function clear(text: unknown): string {
  return typeof text === "string" ? text.replace(/\s+/g, " ").trim() : "";
}


export function normalizarProposta(raw: {
  nome?: unknown;
  etapas?: unknown;
}): PropostaDeFunil {
  const stagesRaw = Array.isArray(raw.etapas) ? raw.etapas : [];

  const namesUsed = new Set<string>();
  const stepsUsed = new Set<LeadStage>();
  const stages: EtapaProposta[] = [];

  for (const item of stagesRaw) {
    if (stages.length >= MAX_ETAPAS) break;
    const registration = (item ?? {}) as { nome?: unknown; passo?: unknown };

    const name = clear(registration.nome);
    if (!name) continue;


    const key = chaveDeNome(name);
    if (namesUsed.has(key)) continue;
    namesUsed.add(key);



    let step: LeadStage | null = isStep(registration.passo) ? registration.passo : null;
    if (step && stepsUsed.has(step)) step = null;
    if (step) stepsUsed.add(step);

    stages.push({ nome: name, passo: step });
  }

  return { nome: clear(raw.nome), etapas: stages };
}

export type ResultadoDaProposta =
  | { ok: true; proposta: PropostaDeFunil }
  | { ok: false; erros: string[] };


export function validarProposta(p: PropostaDeFunil): ResultadoDaProposta {
  const errors: string[] = [];

  if (!p.nome) errors.push("The board needs a name.");

  if (p.etapas.length < MIN_ETAPAS) {
    errors.push(
      `A board with ${p.etapas.length} ${p.etapas.length === 1 ? "coluna" : "colunas"} doesn't tell the story of a sale — the minimum is ${MIN_ETAPAS}.`,
    );
  }


  // nenhum negócio deste tenant consegue ser fechado.
  if (!p.etapas.some((e) => e.passo === "won")) {
    errors.push("The column where the deal is closed is missing.");
  }


  if (!p.etapas.some((e) => e.passo === "lost")) {
    errors.push("The column for those who didn't close is missing.");
  }

  return errors.length === 0 ? { ok: true, proposta: p } : { ok: false, erros: errors };
}


export interface EtapaParaGravar {
  nome: string;
  slug: string;
  position: number;
  is_won: boolean;
  is_lost: boolean;
  agent_stage_hint: LeadStage | null;
}


export function etapasParaGravar(
  p: PropostaDeFunil,
  slugOfName: (name: string, existing: string[]) => string,
): EtapaParaGravar[] {
  const slugs: string[] = [];
  return p.etapas.map((e, i) => {
    const slug = slugOfName(e.nome, slugs);
    slugs.push(slug);
    return {
      nome: e.nome,
      slug,
      position: (i + 1) * 1000,
      is_won: e.passo === "won",
      is_lost: e.passo === "lost",
      agent_stage_hint: e.passo,
    };
  });
}
