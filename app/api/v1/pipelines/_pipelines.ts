/** Shared reading for pipeline routes (create, edit, archive/delete). */
import { fail } from "@/lib/api/wrappers";
import {
  rulesPointingTo,
  type PipelineDependencies,
  type EditablePipeline,
  type AutomationRule,
} from "@/lib/pipelines/pipeline-editing";
import type { createClient } from "@/lib/supabase/server";

type Supabase = Awaited<ReturnType<typeof createClient>>;

/** `position` is included: reordering is calculated from it. */
const COLUMNS =
  "id, name, slug, description, position, is_default, is_client_pipeline, is_archived";

/** The organization's pipelines, in list order, including archived ones. */
export async function readPipelines(supabase: Supabase, orgId: string): Promise<EditablePipeline[]> {
  const { data, error } = await supabase
    .from("crm_pipelines")
    .select(COLUMNS)
    .eq("organization_id", orgId)
    .order("position", { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []) as unknown as EditablePipeline[];
}

/** What links the pipeline to the rest of the system. */
export async function readDependencies(
  supabase: Supabase,
  orgId: string,
  pipelineId: string,
): Promise<PipelineDependencies> {
  const { count, error: leadsErr } = await supabase
    .from("crm_leads")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", orgId)
    .eq("pipeline_id", pipelineId);
  if (leadsErr) throw new Error(leadsErr.message);

  const { data: sources, error: sourcesErr } = await supabase
    .from("webhook_sources")
    .select("name")
    .eq("organization_id", orgId)
    .eq("default_pipeline_id", pipelineId);
  if (sourcesErr) throw new Error(sourcesErr.message);

  const { data: rules, error: rulesErr } = await supabase
    .from("automation_rules")
    .select("name, is_active, actions")
    .eq("organization_id", orgId);
  if (rulesErr) throw new Error(rulesErr.message);

  return {
    negocios: count ?? 0,
    fontesDeWebhook: ((sources ?? []) as Array<{ name: string }>).map((f) => f.name),
    regrasAtivas: rulesPointingTo((rules ?? []) as AutomationRule[], pipelineId),
  };
}

/** A pipeline as rendered by the UI — the SAME shape for active and archived. */
export interface PipelineBody {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  position: number;
  is_default: boolean;
  is_client_pipeline: boolean;
}

function toUI(f: EditablePipeline): PipelineBody {
  return {
    id: f.id,
    name: f.name,
    slug: f.slug,
    description: f.description ?? null,
    position: f.position,
    is_default: f.is_default,
    // `?? false`, not `!` — a clone that has not applied 0262 yet returns
    // `undefined` here, and the UI needs a boolean to decide whether …
    is_client_pipeline: f.is_client_pipeline ?? false,
  };
}

/**
 * What the UI receives: active pipelines in list order, with archived ones
 * SEPARATE.
 */
export function body(pipelines: EditablePipeline[]): {
  pipelines: PipelineBody[];
  arquivados: PipelineBody[];
} {
  return {
    pipelines: pipelines.filter((f) => !f.is_archived).map(toUI),
    arquivados: pipelines.filter((f) => f.is_archived).map(toUI),
  };
}

/** Translated database rejection — or `null` if the error is not a conflict. */
export function databaseConflict(
  error: { code?: string } | null | undefined,
  pipelineName: string,
  requestId: string,
) {
  if (error?.code !== "23505") return null;
  return fail(
    "state_conflict",
    `«${pipelineName}» changed while you were editing — another pipeline already has that name or the default spot. Reload the page and try again.`,
    409,
    { requestId },
  );
}
