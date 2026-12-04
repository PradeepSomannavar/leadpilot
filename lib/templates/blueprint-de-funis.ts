import { z } from "zod";

import { chaveDeNome } from "@/lib/leads/stage-editing";
import {
  FORMATO_DO_BLUEPRINT,
  TETO_DE_ITENS_DO_BLUEPRINT,
  VERSAO_DO_BLUEPRINT,
  type MotivoDeRecusa,
} from "@/lib/templates/blueprint";

export const TIPO_FUNIS = "funis";

export const LIMITE_DO_NOME_DO_FUNIL = 80;
export const LIMITE_DA_DESCRICAO_DO_FUNIL = 280;
export const LIMITE_DO_NOME_DA_ETAPA = 80;

export const PASSO_DA_POSICAO_DA_ETAPA = 1000;

export interface FunilExportavel {
  id: string;
  name: string;
  description: string | null;
}

export interface EtapaExportavel {
  pipeline_id: string;
  name: string;
  color: string | null;
  is_won: boolean;
  is_lost: boolean;
}

export interface EtapaDoBlueprintDeFunil {
  nome: string;
  cor: string | null;
  is_won: boolean;
  is_lost: boolean;
}

export interface ItemDeFunil {
  nome: string;
  descricao: string | null;
  etapas: EtapaDoBlueprintDeFunil[];
}

export interface BlueprintDeFunis {
  formato: typeof FORMATO_DO_BLUEPRINT;
  versao: typeof VERSAO_DO_BLUEPRINT;
  tipo: typeof TIPO_FUNIS;
  gerado_em: string;
  itens: ItemDeFunil[];
}

export type LeituraDoBlueprintDeFunis =
  | { ok: true; itens: ItemDeFunil[] }
  | { ok: false; motivo: MotivoDeRecusa; detalhes?: unknown };

export function blueprintDeFunis(
  pipelines: readonly FunilExportavel[],
  stages: readonly EtapaExportavel[],
  now: Date = new Date(),
): BlueprintDeFunis {
  const byPipeline = new Map<string, EtapaDoBlueprintDeFunil[]>();
  for (const stage of stages) {
    const list = byPipeline.get(stage.pipeline_id) ?? [];
    list.push({
      nome: stage.name,
      cor: stage.color ?? null,
      is_won: stage.is_won,
      is_lost: stage.is_lost,
    });
    byPipeline.set(stage.pipeline_id, list);
  }

  return {
    formato: FORMATO_DO_BLUEPRINT,
    versao: VERSAO_DO_BLUEPRINT,
    tipo: TIPO_FUNIS,
    gerado_em: now.toISOString(),
    itens: pipelines.map((pipeline) => ({
      nome: pipeline.name,
      descricao: pipeline.description ?? null,
      etapas: byPipeline.get(pipeline.id) ?? [],
    })),
  };
}

export function nomeDoArquivoDeFunis(nowLocal: Date = new Date()): string {
  return `funis-${nowLocal.toISOString().slice(0, 10)}.json`;
}

const headerSchema = z.object({
  formato: z.string(),
  versao: z.number(),
  tipo: z.string(),
  itens: z.unknown(),
});

const colorSchema = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/)
  .nullish()
  .transform((value) => (value === undefined ? null : value));

const stageSchema = z
  .object({
    nome: z.string().trim().min(1).max(LIMITE_DO_NOME_DA_ETAPA),
    cor: colorSchema,
    is_won: z.boolean().default(false),
    is_lost: z.boolean().default(false),
  })
  .refine((stageLocal) => !(stageLocal.is_won && stageLocal.is_lost), {
    message: "The stage can't be both won and lost at the same time.",
  });

const pipelineSchema = z.object({
  nome: z.string().trim().min(1).max(LIMITE_DO_NOME_DO_FUNIL),
  descricao: z
    .string()
    .trim()
    .max(LIMITE_DA_DESCRICAO_DO_FUNIL)
    .nullish()
    .transform((valueLocal) => (valueLocal === undefined ? null : valueLocal)),
  etapas: z.array(stageSchema).min(1).max(TETO_DE_ITENS_DO_BLUEPRINT),
});

const itemsSchema = z
  .array(pipelineSchema)
  .min(1)
  .max(TETO_DE_ITENS_DO_BLUEPRINT)
  .superRefine((pipelinesLocal, ctx) => {
    pipelinesLocal.forEach((pipelineLocal, index) => {
      if (pipelineLocal.etapas.filter((stageLocal2) => stageLocal2.is_won).length > 1) {
        ctx.addIssue({
          code: "custom",
          path: [index, "etapas"],
          message: "The pipeline has more than one won stage.",
        });
      }
      if (pipelineLocal.etapas.filter((stageLocal3) => stageLocal3.is_lost).length > 1) {
        ctx.addIssue({
          code: "custom",
          path: [index, "etapas"],
          message: "The pipeline has more than one loss stage.",
        });
      }
    });
  });

export function lerBlueprintDeFunis(raw: unknown): LeituraDoBlueprintDeFunis {
  const header = headerSchema.safeParse(raw);
  if (!header.success) return { ok: false, motivo: "formato" };
  if (header.data.formato !== FORMATO_DO_BLUEPRINT) return { ok: false, motivo: "formato" };
  if (header.data.versao !== VERSAO_DO_BLUEPRINT) return { ok: false, motivo: "versao" };
  if (header.data.tipo !== TIPO_FUNIS) return { ok: false, motivo: "tipo" };

  const items = itemsSchema.safeParse(header.data.itens);
  if (!items.success) {
    return {
      ok: false,
      motivo: "itens",
      detalhes: {
        itens: items.error.issues.slice(0, 20).map((problem) => ({
          caminho: problem.path.join("."),
          mensagem: problem.message,
        })),
      },
    };
  }
  return { ok: true, itens: items.data };
}

const SUFFIX_OF_COPY = " (importado)";

export function nomeDeCopia(nameLocal: string, namesExisting: readonly string[]): string {
  const occupiedItems = new Set(namesExisting.map((existing) => chaveDeNome(existing)));
  for (const candidate of namesOfChain(nameLocal)) {
    if (!occupiedItems.has(chaveDeNome(candidate))) return candidate;
  }
  throw new Error("unreachable: the chain of names is infinite");
}

function* namesOfChain(nameLocal2: string): Generator<string> {
  const clean = nameLocal2.trim();
  yield clean;
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? SUFFIX_OF_COPY : ` (importado ${n})`;
    yield `${clean.slice(0, LIMITE_DO_NOME_DO_FUNIL - suffix.length).trimEnd()}${suffix}`;
  }
}

export interface FunilDoDestino {
  name: string;
  is_archived: boolean;
  etapas: readonly EtapaDoBlueprintDeFunil[];
}

function subscriptionOfStages(stagesLocal: readonly EtapaDoBlueprintDeFunil[]): string {
  return JSON.stringify(
    stagesLocal.map((stageLocal4) => [
      chaveDeNome(stageLocal4.nome),
      stageLocal4.cor?.toLowerCase() ?? null,
      stageLocal4.is_won,
      stageLocal4.is_lost,
    ]),
  );
}

export function funilJaAplicado(
  item: ItemDeFunil,
  existingLocal: readonly FunilDoDestino[],
): boolean {
  const subscription = subscriptionOfStages(item.etapas);
  for (const candidateLocal of namesOfChain(item.nome)) {
    const key = chaveDeNome(candidateLocal);
    const occupants = existingLocal.filter((pipelineLocal2) => chaveDeNome(pipelineLocal2.name) === key);
    if (occupants.length === 0) return false;
    if (
      occupants.some(
        (pipelineLocal3) => !pipelineLocal3.is_archived && subscriptionOfStages(pipelineLocal3.etapas) === subscription,
      )
    ) {
      return true;
    }
  }
  return false;
}
