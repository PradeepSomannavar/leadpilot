import { LEAD_STAGES, type LeadStage } from "@/lib/agent-engine/agent/lead-state";




export interface MappingStage {
  id: string;
  name: string;
  is_won: boolean;
  is_lost: boolean;
  agent_stage_hint: string | null;
}


export type MappingInput = Record<string, string | null | undefined>;

export type ValidationResult = { ok: true } | { ok: false; erros: string[] };


export const STEP_LABEL: Readonly<Record<LeadStage, string>> = {
  new: "New lead",
  contacted: "First contact",
  qualifying: "Qualifying",
  qualified: "Qualified",
  negotiating: "In negotiation",
  won: "Won",
  lost: "Lost",
};


export const STEP_EXPLANATION: Readonly<Record<LeadStage, string>> = {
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


export function stepExplanation(step: string): string | null {
  return isStep(step) ? STEP_EXPLANATION[step] : null;
}


export function stepLabel(step: string): string {
  return isStep(step) ? STEP_LABEL[step] : step;
}


function stepsMentioned(entry: MappingInput): Set<string> {
  return new Set(
    Object.entries(entry)
      .filter(([, stageId]) => stageId !== undefined)
      .map(([step]) => step),
  );
}


export function validateMapping(
  entry: MappingInput,
  stages: MappingStage[],
): ValidationResult {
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
    const label = STEP_LABEL[step];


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
        `The stage «${stage.name}» already represents «${STEP_LABEL[ownerPrevious]}» and can't represent «${label}» too. Each stage counts for one step only.`,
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
        `The stage «${stage.name}» is this pipeline's won stage, so it can only represent «${STEP_LABEL.won}».`,
      );
    } else if (stage.is_lost && step !== "lost") {
      errors.push(
        `The stage «${stage.name}» is this pipeline's loss stage, so it can only represent «${STEP_LABEL.lost}».`,
      );
    }


    const hintCurrent = stage.agent_stage_hint;
    if (errors.length === errorsBefore && hintCurrent && hintCurrent !== step && !mentioned.has(hintCurrent)) {
      errors.push(
        `The stage «${stage.name}» already represents «${stepLabel(hintCurrent)}». Free it up before using it for «${label}».`,
      );
    }
  }

  return errors.length === 0 ? { ok: true } : { ok: false, erros: errors };
}

export interface StageUpdate {
  stageId: string;
  hint: LeadStage | null;
}


export function diffToUpdates(
  current: MappingStage[],
  desired: MappingInput,
): StageUpdate[] {
  const stepsInPlay = stepsMentioned(desired);

  const clear: StageUpdate[] = [];
  const occupy: StageUpdate[] = [];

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




export const STEPS_REQUIRING_STAGE = [
  "new",
  "contacted",
  "qualifying",
  "qualified",
  "negotiating",
] as const;

export interface PipelineCoverage {

  traduzidos: number;

  total: number;

  mudo: boolean;

  faltando: string[];
}


export function pipelineCoverage(stages: readonly MappingStage[]): PipelineCoverage {
  const referenced = new Set(
    stages
      .filter((e) => e.agent_stage_hint !== null && e.agent_stage_hint !== "")
      .map((e) => e.agent_stage_hint as string),
  );
  const missing = STEPS_REQUIRING_STAGE.filter((p) => !referenced.has(p));
  const translated = STEPS_REQUIRING_STAGE.length - missing.length;
  return {
    traduzidos: translated,
    total: STEPS_REQUIRING_STAGE.length,


    mudo: translated === 0,
    faltando: missing.map((p) => stepLabel(p)),
  };
}
