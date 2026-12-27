import { nameKey, slugFromName } from "@/lib/leads/stage-editing";




export interface EditablePipeline {
  id: string;
  name: string;
  slug: string;
  position: number;
  is_default: boolean;

  is_client_pipeline?: boolean;
  is_archived: boolean;

  description?: string | null;
}


export interface PipelineDependencies {

  negocios: number;

  fontesDeWebhook: string[];

  regrasAtivas: string[];
}

export type Result = { ok: true } | { ok: false; erro: string };


function active(pipelines: EditablePipeline[]): EditablePipeline[] {
  return pipelines.filter((f) => !f.is_archived);
}

function list(names: string[]): string {
  return names.map((n) => `«${n}»`).join(", ");
}


export function pipelineSlug(name: string, slugsExisting: string[] = []): string {
  return slugFromName(name, slugsExisting, "funil");
}


export function validatePipelineName(
  name: string,
  pipelines: EditablePipeline[],
  pipelineIdLocal: string | null,
): Result {
  if (!name.trim()) {
    return { ok: false, erro: "Give the pipeline a name — it's what appears in the list and at the top of the board." };
  }

  const key = nameKey(name);


  const collision = active(pipelines).find((f) => f.id !== pipelineIdLocal && nameKey(f.name) === key);
  if (collision) {
    return { ok: false, erro: `A pipeline named «${collision.name}» already exists. Choose another name.` };
  }

  return { ok: true };
}


export function nameTakenByActivePipeline(pipelines: EditablePipeline[], pipelineIdLocal: string): string | null {
  const pipeline = pipelines.find((f) => f.id === pipelineIdLocal);
  if (!pipeline) return null;
  const key = nameKey(pipeline.name);
  const collision = active(pipelines).find((f) => f.id !== pipelineIdLocal && nameKey(f.name) === key);
  return collision?.name ?? null;
}


export function validateArchiving(
  pipelines: EditablePipeline[],
  pipelineIdLocal: string,
  deps: PipelineDependencies,
): Result {
  const pipeline = pipelines.find((f) => f.id === pipelineIdLocal);
  if (!pipeline) {
    return { ok: false, erro: "That pipeline is no longer in your list. Reload the page and try again." };
  }

  if (active(pipelines).filter((f) => f.id !== pipelineIdLocal).length === 0) {
    return {
      ok: false,
      erro:
        `«${pipeline.name}» is the only active pipeline. Without any pipeline there's no board to open and nowhere to send new deals — create another pipeline before archiving this one.`,
    };
  }

  if (pipeline.is_default) {
    return {
      ok: false,
      erro:
        `«${pipeline.name}» is the default pipeline: it's where a deal created without a chosen pipeline goes. Mark ANOTHER pipeline as default before archiving this one.`,
    };
  }


  if (pipeline.is_client_pipeline && !pipelines.some((f) => f.id !== pipelineIdLocal && f.is_client_pipeline)) {
    return {
      ok: false,
      erro:
        "«{nome}» is the client pipeline: it's where the lead of someone who is already a client goes. Mark ANOTHER pipeline as the client pipeline before archiving this one.",
    };
  }

  if (deps.fontesDeWebhook.length > 0) {
    const plural = deps.fontesDeWebhook.length > 1;


    return {
      ok: false,
      erro:
        `«${pipeline.name}» is the destination ${plural ? "of the forms" : "of the form"} ${list(deps.fontesDeWebhook)}. Point ${plural ? "the forms" : "the form"} to another pipeline before archiving this one — otherwise the lead arriving through ${plural ? "eles" : "ele"} has no board.`,
    };
  }

  if (deps.regrasAtivas.length > 0) {
    const plural = deps.regrasAtivas.length > 1;
    return {
      ok: false,
      erro:
        `${plural ? "The automations" : "The automation"} ${list(deps.regrasAtivas)} ${plural ? "mandam" : "manda"} card to «${pipeline.name}». Adjust ${plural ? "those automations" : "that automation"} before archiving the pipeline.`,
    };
  }



  return { ok: true };
}


export function canDeletePermanently(
  pipelines: EditablePipeline[],
  pipelineIdLocal: string,
  deps: PipelineDependencies,
): Result {
  const before = validateArchiving(pipelines, pipelineIdLocal, deps);
  if (!before.ok) return before;

  if (deps.negocios > 0) {
    const pipeline = pipelines.find((f) => f.id === pipelineIdLocal)!;
    const n = deps.negocios;
    const one = n === 1;
    const deal = one ? "negócio" : "negócios";
    const history = one ? "dele" : "deles";

    const advice = pipeline.is_archived
      ? `It's already archived, so archiving again doesn't solve it: unarchive it and resolve ${one ? "the deal" : "the deals"} before deleting.`
      : `Archive instead of deleting — the pipeline leaves the list and nothing is lost.`;

    return {
      ok: false,
      erro:
        `«${pipeline.name}» has ${n} ${deal}, and the history ${history} points to this pipeline. ${advice}`,
    };
  }

  return { ok: true };
}

/** As marcas exclusivas que um funil pode carregar — uma por organização, cada uma. */
export type ExclusiveFlag = "is_default" | "is_client_pipeline";

export interface DefaultUpdate {
  pipelineId: string;
  patch: Partial<Record<ExclusiveFlag, boolean>>;
}


export function exclusiveFlagUpdates(
  pipelines: EditablePipeline[],
  newId: string,
  brand: ExclusiveFlag,
): DefaultUpdate[] {
  const newValue = pipelines.find((f) => f.id === newId);
  if (!newValue || newValue[brand]) return [];

  const updates: DefaultUpdate[] = [];
  const previous = pipelines.find((f) => f.id !== newId && f[brand]);
  if (previous) updates.push({ pipelineId: previous.id, patch: { [brand]: false } });

  updates.push({ pipelineId: newId, patch: { [brand]: true } });
  return updates;
}


export function defaultUpdates(pipelines: EditablePipeline[], newId: string): DefaultUpdate[] {
  return exclusiveFlagUpdates(pipelines, newId, "is_default");
}


export interface AutomationRule {
  name: string;
  is_active: boolean;
  actions: unknown;
}


export function rulesPointingTo(rules: AutomationRule[], pipelineId: string): string[] {
  const names: string[] = [];
  for (const rule of rules) {
    if (!rule.is_active || !Array.isArray(rule.actions)) continue;
    const quotes = rule.actions.some((action) => {
      const config = (action as { config?: unknown } | null)?.config;
      if (!config || typeof config !== "object") return false;
      return (config as { pipeline_id?: unknown }).pipeline_id === pipelineId;
    });
    if (quotes) names.push(rule.name);
  }
  return names;
}


export const INITIAL_STAGES: ReadonlyArray<{
  name: string;
  slug: string;
  is_won: boolean;
  is_lost: boolean;
}> = [
  { name: "New", slug: "novo", is_won: false, is_lost: false },
  { name: "In progress", slug: "em_andamento", is_won: false, is_lost: false },
  { name: "Won", slug: "ganho", is_won: true, is_lost: false },
  { name: "Lost", slug: "perdido", is_won: false, is_lost: true },
];


export { midpoint as posicaoEntre } from "@/lib/kanban/fractional-indexing";
