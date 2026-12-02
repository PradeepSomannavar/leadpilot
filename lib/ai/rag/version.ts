

import { createAdminClient } from "@/lib/supabase/admin";
import { DIMENSOES_DO_EMBEDDING } from "@/lib/ai/embeddings/chave";

export interface CreateVersionParams {
  organizationId: string;

  knowledgeSourceId: string;

  agentId: string | null;
  sourceType: string;

  embeddingModel: string;
}

export interface CreateVersionResult {
  versionId: string;
  versionNumber: number;
}


export async function createKnowledgeVersion(
  params: CreateVersionParams,
): Promise<CreateVersionResult> {
  const admin = createAdminClient();

  const { data: maxRow, error: maxErr } = await admin
    .from("ai_knowledge_versions")
    .select("version_number")
    .eq("knowledge_source_id", params.knowledgeSourceId)
    .eq("organization_id", params.organizationId)
    .order("version_number", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (maxErr) {
    throw new Error(`createKnowledgeVersion: query failed — ${maxErr.message}`);
  }

  const nextVersionNumber = ((maxRow?.version_number as number | null) ?? 0) + 1;

  const { data: inserted, error: insertErr } = await admin
    .from("ai_knowledge_versions")
    .insert({
      organization_id: params.organizationId,
      knowledge_source_id: params.knowledgeSourceId,
      agent_id: params.agentId,
      version_number: nextVersionNumber,
      description: `Indexing of ${params.sourceType}`,
      status: "building",
      is_active: false,


      embedding_model: params.embeddingModel,
      embedding_dims: DIMENSOES_DO_EMBEDDING,
    })
    .select("id, version_number")
    .single();

  if (insertErr || !inserted) {
    throw new Error(`createKnowledgeVersion: insert failed — ${insertErr?.message ?? "no row"}`);
  }

  return {
    versionId: (inserted as { id: string; version_number: number }).id,
    versionNumber: (inserted as { id: string; version_number: number }).version_number,
  };
}


export async function markVersionReady(
  versionId: string,
  organizationId: string,
  chunkCount: number,
): Promise<void> {
  const admin = createAdminClient();

  const { error } = await admin
    .from("ai_knowledge_versions")
    .update({
      status: "ready",
      total_chunks: chunkCount,
      indexed_at: new Date().toISOString(),
    })
    .eq("id", versionId)
    .eq("organization_id", organizationId);

  if (error) {
    throw new Error(`markVersionReady: update failed — ${error.message}`);
  }
}


export async function markVersionFailed(
  versionId: string,
  organizationId: string,
  errorMessage: string,
): Promise<void> {
  const admin = createAdminClient();

  const { error } = await admin
    .from("ai_knowledge_versions")
    .update({ status: "failed", error_message: errorMessage })
    .eq("id", versionId)
    .eq("organization_id", organizationId);

  if (error) {
    throw new Error(`markVersionFailed: update failed — ${error.message}`);
  }
}


export async function activateVersion(params: {
  organizationId: string;
  knowledgeSourceId: string;
  versionId: string;
}): Promise<void> {
  const admin = createAdminClient();

  // Pré-checagem de tenant: o admin client bypassa RLS, então conferir aqui é
  // obrigatório e não paranoia.
  const { data: versionRow, error: checkErr } = await admin
    .from("ai_knowledge_versions")
    .select("id")
    .eq("id", params.versionId)
    .eq("knowledge_source_id", params.knowledgeSourceId)
    .eq("organization_id", params.organizationId)
    .maybeSingle();

  if (checkErr) {
    throw new Error(`activateVersion: pre-check failed — ${checkErr.message}`);
  }
  if (!versionRow) {
    throw new Error(
      `activateVersion: version ${params.versionId} doesn't belong to source ${params.knowledgeSourceId}`,
    );
  }

  const { error: offErr } = await admin
    .from("ai_knowledge_versions")
    .update({ is_active: false })
    .eq("knowledge_source_id", params.knowledgeSourceId)
    .eq("organization_id", params.organizationId)
    .neq("id", params.versionId)
    .eq("is_active", true);

  if (offErr) {
    throw new Error(`activateVersion: deactivating the previous one failed — ${offErr.message}`);
  }

  const { error: onErr } = await admin
    .from("ai_knowledge_versions")
    .update({ is_active: true, activated_at: new Date().toISOString() })
    .eq("id", params.versionId)
    .eq("organization_id", params.organizationId);

  if (onErr) {
    throw new Error(`activateVersion: activating failed — ${onErr.message}`);
  }

  const { error: ptrErr } = await admin
    .from("ai_knowledge_sources")
    .update({ active_kb_version_id: params.versionId })
    .eq("id", params.knowledgeSourceId)
    .eq("organization_id", params.organizationId);

  if (ptrErr) {
    throw new Error(`activateVersion: source pointer failed — ${ptrErr.message}`);
  }
}
