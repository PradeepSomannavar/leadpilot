/** Leitura compartilhada pelas rotas de funil (criar, editar, arquivar/excluir). */
import { fail } from "@/lib/api/wrappers";
import {
  regrasQueApontamPara,
  type DependenciasDoFunil,
  type FunilEditavel,
  type RegraDeAutomacao,
} from "@/lib/pipelines/pipeline-editing";
import type { createClient } from "@/lib/supabase/server";

type Supabase = Awaited<ReturnType<typeof createClient>>;

/** `position` entra: a reordenação calcula em cima dela. */
const COLUNAS =
  "id, name, slug, description, position, is_default, is_client_pipeline, is_archived";

/** Os funis da organização, na ordem da lista, arquivados inclusive. */
export async function lerFunis(supabase: Supabase, orgId: string): Promise<FunilEditavel[]> {
  const { data, error } = await supabase
    .from("crm_pipelines")
    .select(COLUNAS)
    .eq("organization_id", orgId)
    .order("position", { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []) as unknown as FunilEditavel[];
}

/** O que amarra o funil ao resto do sistema. */
export async function lerDependencias(
  supabase: Supabase,
  orgId: string,
  pipelineId: string,
): Promise<DependenciasDoFunil> {
  const { count, error: leadsErr } = await supabase
    .from("crm_leads")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", orgId)
    .eq("pipeline_id", pipelineId);
  if (leadsErr) throw new Error(leadsErr.message);

  const { data: fontes, error: fontesErr } = await supabase
    .from("webhook_sources")
    .select("name")
    .eq("organization_id", orgId)
    .eq("default_pipeline_id", pipelineId);
  if (fontesErr) throw new Error(fontesErr.message);

  const { data: regras, error: regrasErr } = await supabase
    .from("automation_rules")
    .select("name, is_active, actions")
    .eq("organization_id", orgId);
  if (regrasErr) throw new Error(regrasErr.message);

  return {
    negocios: count ?? 0,
    fontesDeWebhook: ((fontes ?? []) as Array<{ name: string }>).map((f) => f.name),
    regrasAtivas: regrasQueApontamPara((regras ?? []) as RegraDeAutomacao[], pipelineId),
  };
}

/** Um funil como a tela o desenha — a MESMA forma para o vivo e para o arquivado. */
export interface FunilDoCorpo {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  position: number;
  is_default: boolean;
  is_client_pipeline: boolean;
}

function paraATela(f: FunilEditavel): FunilDoCorpo {
  return {
    id: f.id,
    name: f.name,
    slug: f.slug,
    description: f.description ?? null,
    position: f.position,
    is_default: f.is_default,
    // `?? false` e não `!` — um clone que ainda não aplicou a 0262 devolve
    // `undefined` aqui, e a tela precisa de um booleano para decidir se …
    is_client_pipeline: f.is_client_pipeline ?? false,
  };
}

/**
 * O que a tela recebe de volta: os vivos na ordem da lista, e os arquivados À
 * PARTE.
 */
export function corpo(funis: FunilEditavel[]): {
  pipelines: FunilDoCorpo[];
  arquivados: FunilDoCorpo[];
} {
  return {
    pipelines: funis.filter((f) => !f.is_archived).map(paraATela),
    arquivados: funis.filter((f) => f.is_archived).map(paraATela),
  };
}

/** Recusa do banco traduzida — ou `null` se o erro não é de conflito. */
export function conflitoDoBanco(
  erro: { code?: string } | null | undefined,
  nomeDoFunil: string,
  requestId: string,
) {
  if (erro?.code !== "23505") return null;
  return fail(
    "state_conflict",
    `«${nomeDoFunil}» changed while you were editing — another pipeline already has that name or the default spot. Reload the page and try again.`,
    409,
    { requestId },
  );
}
