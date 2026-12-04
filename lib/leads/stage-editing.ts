import { rotuloDoPasso, type EtapaDoMapa } from "@/lib/leads/agent-mapping";




export interface EtapaEditavel extends EtapaDoMapa {

  win_probability?: number | null;

  expected_duration_hours?: number | null;
  slug: string;
  position: number;
  is_archived: boolean;
}

export type Resultado = { ok: true } | { ok: false; erro: string };


export type ResultadoDeArquivamento =
  | { ok: true }
  | { ok: false; erro: string; precisaDestino?: true };


function activeItems(stages: EtapaEditavel[]): EtapaEditavel[] {
  return stages.filter((e) => !e.is_archived);
}


export function chaveDeNome(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}


export function validarNomeDeEtapa(
  name: string,
  stages: EtapaEditavel[],
  stageId: string | null,
): Resultado {
  if (!name.trim()) {
    return { ok: false, erro: "Give the stage a name — it's what appears at the top of the column." };
  }

  const key = chaveDeNome(name);


  const collision = activeItems(stages).find((e) => e.id !== stageId && chaveDeNome(e.name) === key);
  if (collision) {
    return {
      ok: false,
      erro: `A stage named «${collision.name}» already exists in this pipeline. Choose another name.`,
    };
  }

  return { ok: true };
}


export const JANELA_MIN_H = 1;
export const JANELA_MAX_H = 8760;


export function validarJanelaDeEsfriamento(hours: number): Resultado {
  if (!Number.isInteger(hours) || hours < JANELA_MIN_H || hours > JANELA_MAX_H) {
    return {
      ok: false,
      erro: `The cooling window goes from ${JANELA_MIN_H} to ${JANELA_MAX_H} hours (one hour to one year).`,
    };
  }
  return { ok: true };
}


const SLUG_MIN = 2;
const SLUG_MAX = 40;


export function slugDeNome(
  name: string,
  slugsExisting: string[] = [],
  rootDefault = "etapa",
): string {
  const base = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, SLUG_MAX)
    .replace(/^-+|-+$/g, "");



  const root = base.length >= SLUG_MIN ? base : rootDefault;

  const occupied = new Set(slugsExisting);
  if (!occupied.has(root)) return root;

  for (let n = 2; ; n++) {
    const suffix = `-${n}`;
    const candidate = root.slice(0, SLUG_MAX - suffix.length) + suffix;
    if (!occupied.has(candidate)) return candidate;
  }
}


export interface Marcacao {
  is_won?: boolean;
  is_lost?: boolean;
}

const FIELD_OF_STEP = { won: "is_won", lost: "is_lost" } as const;
type OutcomeStep = keyof typeof FIELD_OF_STEP;


export function validarMarcacao(
  stages: EtapaEditavel[],
  stageId: string,
  marking: Marcacao,
): Resultado {
  const stage = stages.find((e) => e.id === stageId);
  if (!stage) {
    return { ok: false, erro: "That stage isn't part of this pipeline. Reload the page and try again." };
  }

  const desired: Record<OutcomeStep, boolean> = {
    won: marking.is_won ?? stage.is_won,
    lost: marking.is_lost ?? stage.is_lost,
  };

  if (desired.won && desired.lost) {
    return {
      ok: false,
      erro: `The stage «${stage.name}» can't be both won and lost at the same time — choose one.`,
    };
  }

  for (const step of ["won", "lost"] as const) {
    const field = FIELD_OF_STEP[step];
    const outcome = step;

    if (!desired[step] && stage[field]) {
      return {
        ok: false,
        erro:
          `The stage «${stage.name}» is this pipeline's ${outcome} stage and the pipeline needs one. Mark ANOTHER stage as ${outcome} — the mark moves, it isn't deleted.`,
      };
    }

    if (desired[step] && stage.agent_stage_hint && stage.agent_stage_hint !== step) {
      return {
        ok: false,
        erro:
          `The stage «${stage.name}» represents «${rotuloDoPasso(stage.agent_stage_hint)}» in the assistant's conversation, so it can't be the ${outcome} stage. Change the assistant's mapping first.`,
      };
    }
  }

  return { ok: true };
}

export interface PatchDeMarcacao {
  is_won?: boolean;
  is_lost?: boolean;
  agent_stage_hint?: string | null;
}

export interface UpdateDeMarcacao {
  stageId: string;
  patch: PatchDeMarcacao;
}


export function updatesDeMarcacao(
  stages: EtapaEditavel[],
  stageId: string,
  marking: Marcacao,
): UpdateDeMarcacao[] {
  const target = stages.find((e) => e.id === stageId);
  if (!target) return [];

  const releases: UpdateDeMarcacao[] = [];
  const patchOfTarget: PatchDeMarcacao = {};

  for (const step of ["won", "lost"] as const) {
    const field = FIELD_OF_STEP[step];
    const desired = marking[field];
    if (desired === undefined || desired === target[field]) continue;

    patchOfTarget[field] = desired;

    if (!desired) {
      if (target.agent_stage_hint === step) patchOfTarget.agent_stage_hint = null;
      continue;
    }


    const previous = activeItems(stages).find((e) => e.id !== target.id && e[field]);
    if (!previous) continue;

    const patch: PatchDeMarcacao = { [field]: false };
    if (previous.agent_stage_hint === step) {
      patch.agent_stage_hint = null;
      patchOfTarget.agent_stage_hint = step;
    }
    releases.push({ stageId: previous.id, patch });
  }

  if (Object.keys(patchOfTarget).length === 0) return releases;
  return [...releases, { stageId: target.id, patch: patchOfTarget }];
}


export { midpoint as posicaoEntre } from "@/lib/kanban/fractional-indexing";

export interface PedidoDeArquivamento {

  negocios: number;

  destinoId: string | null;
}


export function validarArquivamento(
  stages: EtapaEditavel[],
  stageId: string,
  { negocios: deals, destinoId: destinationId }: PedidoDeArquivamento,
): ResultadoDeArquivamento {
  const stage = stages.find((e) => e.id === stageId);
  if (!stage) {
    return { ok: false, erro: "That stage isn't part of this pipeline. Reload the page and try again." };
  }

  const remainingItems = activeItems(stages).filter((e) => e.id !== stageId);
  if (remainingItems.length === 0) {
    return {
      ok: false,
      erro:
        `«${stage.name}» is this pipeline's only stage. A pipeline with no stages disappears from the board and doesn't receive new deals — create another stage before archiving this one.`,
    };
  }

  for (const step of ["won", "lost"] as const) {
    if (stage[FIELD_OF_STEP[step]]) {
      const outcome = step;
      return {
        ok: false,
        erro:
          `«${stage.name}» is this pipeline's ${outcome} stage. Mark ANOTHER stage as ${outcome} before archiving this one — otherwise deals would keep ending up in a column off the board.`,
      };
    }
  }

  if (destinationId === stageId) {
    return {
      ok: false,
      erro: `The deals in «${stage.name}» need to go to another stage, not to itself.`,
    };
  }

  if (deals > 0) {
    if (!destinationId) {
      return {
        ok: false,
        erro:
          `The stage «${stage.name}» has ${deals} ${deals === 1 ? "negócio" : "negócios"}. Choose which stage they go to before archiving it.`,

        precisaDestino: true,
      };
    }
    const destination = remainingItems.find((e) => e.id === destinationId);
    if (!destination) {
      return {
        ok: false,
        erro: `The stage chosen to receive the deals from «${stage.name}» is no longer in the pipeline. Reload the page.`,
      };
    }



    for (const step of ["won", "lost"] as const) {
      if (destination[FIELD_OF_STEP[step]]) {
        const outcome = step === "won" ? "de ganho" : "lost stage";
        return {
          ok: false,
          erro:
            `«${destination.name}» is this pipeline's ${outcome} stage: sending the deals from «${stage.name}» there would close them. Choose an open stage.`,
        };
      }
    }
  }

  return { ok: true };
}
