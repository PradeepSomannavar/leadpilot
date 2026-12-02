
import type { SupabaseClient } from "@supabase/supabase-js";

import type { ContextoDaConta, IdsCitados, NomesDaOrigem } from "./portabilidade";

type Row = Record<string, unknown>;

async function rows(
  query: PromiseLike<{ data: unknown; error: { message: string } | null }>,
): Promise<Row[]> {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []) as Row[];
}


async function labelsOfStage(
  supabase: SupabaseClient,
  organizationId: string,
  stagesLocal: Row[],
): Promise<Map<string, string>> {
  const idsOfPipeline = [...new Set(stagesLocal.map((e) => String(e.pipeline_id)))];
  const pipelines =
    idsOfPipeline.length === 0
      ? []
      : await rows(
          supabase
            .from("crm_pipelines")
            .select("id, name")
            .eq("organization_id", organizationId)
            .in("id", idsOfPipeline),
        );
  const nameOfPipeline = new Map(pipelines.map((f) => [String(f.id), String(f.name)]));
  return new Map(
    stagesLocal.map((e) => {
      const pipeline = nameOfPipeline.get(String(e.pipeline_id));
      return [String(e.id), pipeline ? `${String(e.name)} · ${pipeline}` : String(e.name)];
    }),
  );
}


export async function nomesDaOrigem(
  supabase: SupabaseClient,
  organizationId: string,
  cited: IdsCitados,
): Promise<NomesDaOrigem> {
  const empty = <T>() => Promise.resolve([] as T[]);
  const [stagesLocal2, messages, approved, flowsLocal, types] = await Promise.all([
    cited.stages.size === 0
      ? empty<Row>()
      : rows(
          supabase
            .from("crm_stages")
            .select("id, name, pipeline_id")
            .eq("organization_id", organizationId)
            .in("id", [...cited.stages]),
        ),
    cited.templates.size === 0
      ? empty<Row>()
      : rows(
          supabase
            .from("message_templates")
            .select("id, title")
            .eq("organization_id", organizationId)
            .in("id", [...cited.templates]),
        ),
    cited.templates.size === 0
      ? empty<Row>()
      : rows(
          supabase
            .from("meta_templates")
            .select("id, name")
            .eq("organization_id", organizationId)
            .in("id", [...cited.templates]),
        ),
    cited.flows.size === 0
      ? empty<Row>()
      : rows(
          supabase
            .from("followup_flow_pointers")
            .select("id, name")
            .eq("organization_id", organizationId)
            .in("id", [...cited.flows]),
        ),
    cited.event_types.size === 0
      ? empty<Row>()
      : rows(
          supabase
            .from("calendar_event_types")
            .select("id, name")
            .eq("organization_id", organizationId)
            .in("id", [...cited.event_types]),
        ),
  ]);

  return {
    stages: await labelsOfStage(supabase, organizationId, stagesLocal2),
    templates: new Map([
      ...messages.map((m) => [String(m.id), String(m.title)] as [string, string]),
      ...approved.map((m) => [String(m.id), String(m.name)] as [string, string]),
    ]),
    flows: new Map(flowsLocal.map((f) => [String(f.id), String(f.name)])),
    event_types: new Map(types.map((t) => [String(t.id), String(t.name)])),
  };
}


export async function contextoDaConta(
  supabase: SupabaseClient,
  admin: SupabaseClient,
  organizationId: string,
): Promise<ContextoDaConta> {
  const [stagesLocal3, messagesLocal, approvedLocal, members, flowsLocal2, typesLocal] = await Promise.all([


    rows(
      supabase
        .from("crm_stages")
        .select("id, name, pipeline_id")
        .eq("organization_id", organizationId)
        .eq("is_archived", false),
    ),
    rows(
      supabase.from("message_templates").select("id, title").eq("organization_id", organizationId),
    ),
    rows(
      supabase.from("meta_templates").select("id, name").eq("organization_id", organizationId),
    ),
    rows(
      admin
        .from("user_organizations")
        .select("user_id, accepted_at, revoked_at")
        .eq("organization_id", organizationId),
    ),
    rows(
      supabase
        .from("followup_flow_pointers")
        .select("id, name")
        .eq("organization_id", organizationId),
    ),
    rows(
      supabase
        .from("calendar_event_types")
        .select("id, name")
        .eq("organization_id", organizationId),
    ),
  ]);

  return {
    stages: await labelsOfStage(supabase, organizationId, stagesLocal3),
    templates: new Map([
      ...messagesLocal.map((m) => [String(m.id), String(m.title)] as [string, string]),
      ...approvedLocal.map((m) => [String(m.id), String(m.name)] as [string, string]),
    ]),
    users: new Set(
      members.filter((m) => m.accepted_at && !m.revoked_at).map((m) => String(m.user_id)),
    ),
    flows: new Map(flowsLocal2.map((f) => [String(f.id), String(f.name)])),
    event_types: new Map(typesLocal.map((t) => [String(t.id), String(t.name)])),
  };
}
