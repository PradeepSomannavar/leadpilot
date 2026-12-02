import type { FunilComDatas } from "@/lib/agenda/datas-dos-negocios";

export const CHAVE_DA_CAMADA = "camada_datas_dos_negocios";

export interface EscolhaDaCamada {
  ligada: boolean;
  funilId: string | null;
  campo: string | null;
  campoFim: string | null;
}

export function escolhaPadraoDaCamada(): EscolhaDaCamada {
  return { ligada: false, funilId: null, campo: null, campoFim: null };
}

function textOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const clean = value.trim();
  return clean ? clean : null;
}

export function lerEscolhaDaCamada(metadata: unknown, pipelines: FunilComDatas[]): EscolhaDaCamada {
  const defaultValue = escolhaPadraoDaCamada();
  if (typeof metadata !== "object" || metadata === null || Array.isArray(metadata)) return defaultValue;

  const raw = (metadata as Record<string, unknown>)[CHAVE_DA_CAMADA];
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return defaultValue;
  const stored = raw as Record<string, unknown>;

  const enabled = typeof stored.ligada === "boolean" ? stored.ligada : defaultValue.ligada;

  const storedPipelineId = textOrNull(stored.funilId);
  const pipeline = storedPipelineId ? (pipelines.find((f) => f.id === storedPipelineId) ?? null) : null;
  if (!pipeline) return { ligada: enabled, funilId: null, campo: null, campoFim: null };

  const storedField = textOrNull(stored.campo);
  const field =
    storedField && pipeline.campos.some((c) => c.key === storedField) ? storedField : null;

  const storedEndField = textOrNull(stored.campoFim);
  const endField =
    field &&
    storedEndField &&
    storedEndField !== field &&
    pipeline.campos.some((c) => c.key === storedEndField)
      ? storedEndField
      : null;

  return { ligada: enabled, funilId: pipeline.id, campo: field, campoFim: endField };
}
