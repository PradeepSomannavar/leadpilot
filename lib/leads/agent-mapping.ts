import { LEAD_STAGES, type LeadStage } from "@/lib/agent-engine/agent/lead-state";




export interface EtapaDoMapa {
  id: string;
  name: string;
  is_won: boolean;
  is_lost: boolean;
  agent_stage_hint: string | null;
}


export type EntradaDeMapeamento = Record<string, string | null | undefined>;

export type ResultadoValidacao = { ok: true } | { ok: false; erros: string[] };


export const ROTULO_DO_PASSO: Readonly<Record<LeadStage, string>> = {
  new: "New lead",
  contacted: "First contact",
  qualifying: "Qualifying",
  qualified: "Qualified",
  negotiating: "In negotiation",
  won: "Won",
  lost: "Lost",
};


export const EXPLICACAO_DO_PASSO: Readonly<Record<LeadStage, string>> = {
  new: "just reached out and no one has responded yet",
  contacted: "already responded to",
  qualifying: "it's figuring out what the person needs",
  qualified: "it's already clear what to offer",
  negotiating: "is settling on price, time, or terms",
  won: "closed the deal",
  lost: "didn't close",
};

function isStep(value: string): value is LeadStage {
  return (LEAD_STAGES as readonly string[]).includes(value);
}


export function explicacaoDoPasso(step: string): string | null {
  return isStep(step) ? EXPLICACAO_DO_PASSO[step] : null;
}


export function rotuloDoPasso(step: string): string {
  return isStep(step) ? ROTULO_DO_PASSO[step] : step;
}


function stepsMentioned(entry: EntradaDeMapeamento): Set<string> {
  return new Set(
    Object.entries(entry)
      .filter(([, stageId]) => stageId !== undefined)
      .map(([step]) => step),
  );
}


export function validarMapeamento(
  entry: EntradaDeMapeamento,
  stages: EtapaDoMapa[],
): ResultadoValidacao {
  const errors: string[] = [];
  const stageAlreadyUsedBy = new Map<string, LeadStage>();
  const mentioned = stepsMentioned(entry);

  for (const [step, stageId] of Object.entries(entry)) {
    const errorsBefore = errors.length;

    if (stageId === undefined) continue;

    if (!isStep(step)) {
      errors.push(`«${step}» isn't a step in the assistant's conversation.`);
      continue;
    }
    const label = ROTULO_DO_PASSO[step];


    if (stageId === null) continue;

    const stage = stages.find((e) => e.id === stageId);
    if (!stage) {
      errors.push(
        `The stage chosen for «${label}» isn't part of this pipeline. Reload the page and choose again.`,
      );
      continue;
    }


    const ownerPrevious = stageAlreadyUsedBy.get(stage.id);
    if (ownerPrevious) {
      errors.push(
        `The stage «${stage.name}» already represents «${ROTULO_DO_PASSO[ownerPrevious]}» and can't represent «${label}» too. Each stage counts for one step only.`,
      );
      continue;
    }
    stageAlreadyUsedBy.set(stage.id, step);


    if (step === "won" && !stage.is_won) {
      errors.push(
        `The stage «${stage.name}» isn't this pipeline's closing (won) stage, so it can't represent «${label}».`,
      );
    } else if (step === "lost" && !stage.is_lost) {
      errors.push(
        `The stage «${stage.name}» isn't this pipeline's loss stage, so it can't represent «${label}».`,
      );
    } else if (stage.is_won && step !== "won") {
      errors.push(
        `The stage «${stage.name}» is this pipeline's won stage, so it can only represent «${ROTULO_DO_PASSO.won}».`,
      );
    } else if (stage.is_lost && step !== "lost") {
      errors.push(
        `The stage «${stage.name}» is this pipeline's loss stage, so it can only represent «${ROTULO_DO_PASSO.lost}».`,
      );
    }


    const hintCurrent = stage.agent_stage_hint;
    if (errors.length === errorsBefore && hintCurrent && hintCurrent !== step && !mentioned.has(hintCurrent)) {
      errors.push(
        `The stage «${stage.name}» already represents «${rotuloDoPasso(hintCurrent)}». Free it up before using it for «${label}».`,
      );
    }
  }

  return errors.length === 0 ? { ok: true } : { ok: false, erros: errors };
}

export interface UpdateDeEtapa {
  stageId: string;
  hint: LeadStage | null;
}


export function diffParaUpdates(
  current: EtapaDoMapa[],
  desired: EntradaDeMapeamento,
): UpdateDeEtapa[] {
  const stepsInPlay = stepsMentioned(desired);

  const clear: UpdateDeEtapa[] = [];
  const occupy: UpdateDeEtapa[] = [];

  for (const stage of current) {
    const targetOfStage = Object.entries(desired).find(
      ([, stageId]) => stageId === stage.id,
    )?.[0];



    if (targetOfStage !== undefined) {
      if (stage.agent_stage_hint !== targetOfStage && isStep(targetOfStage)) {


        if (stage.agent_stage_hint) clear.push({ stageId: stage.id, hint: null });
        occupy.push({ stageId: stage.id, hint: targetOfStage });
      }
      continue;
    }


    if (stage.agent_stage_hint && stepsInPlay.has(stage.agent_stage_hint)) {
      clear.push({ stageId: stage.id, hint: null });
    }
  }

  return [...clear, ...occupy];
}




export const PASSOS_QUE_PRECISAM_DE_ETAPA = [
  "new",
  "contacted",
  "qualifying",
  "qualified",
  "negotiating",
] as const;

export interface CoberturaDoFunil {

  traduzidos: number;

  total: number;

  mudo: boolean;

  faltando: string[];
}


export function coberturaDoFunil(stages: readonly EtapaDoMapa[]): CoberturaDoFunil {
  const referenced = new Set(
    stages
      .filter((e) => e.agent_stage_hint !== null && e.agent_stage_hint !== "")
      .map((e) => e.agent_stage_hint as string),
  );
  const missing = PASSOS_QUE_PRECISAM_DE_ETAPA.filter((p) => !referenced.has(p));
  const translated = PASSOS_QUE_PRECISAM_DE_ETAPA.length - missing.length;
  return {
    traduzidos: translated,
    total: PASSOS_QUE_PRECISAM_DE_ETAPA.length,


    mudo: translated === 0,
    faltando: missing.map((p) => rotuloDoPasso(p)),
  };
}
