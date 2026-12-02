
import type { SupabaseClient } from "@supabase/supabase-js";

export type ResultadoDaPublicacao =
  | { ok: true; versionId: string; versionNumber: number }
  | { ok: false; erro: "versao" | "ponteiro"; mensagem: string };

export async function publicarMemoriaDaOrg(
  admin: SupabaseClient,
  orgId: string,
  userId: string,
  content: string,
): Promise<ResultadoDaPublicacao> {
  const { data: maxRow } = await admin
    .from("org_memory_versions")
    .select("version_number")
    .eq("organization_id", orgId)
    .order("version_number", { ascending: false })
    .limit(1)
    .maybeSingle();



  const nextVersion = ((maxRow?.version_number as number | null) ?? 0) + 1;

  const { data: readVersion, error: versionReadErr } = await admin
    .from("org_memory_versions")
    .insert({
      organization_id: orgId,
      version_number: nextVersion,
      content,
      created_by: userId,
    })
    .select("id, version_number")
    .single();
  if (versionReadErr || !readVersion) {
    return { ok: false, erro: "versao", mensagem: versionReadErr?.message ?? "insert_sem_id" };
  }

  const { error: ptrErr } = await admin.from("org_memory_pointers").upsert(
    { organization_id: orgId, version_id: readVersion.id, updated_at: new Date().toISOString() },
    { onConflict: "organization_id" },
  );
  if (ptrErr) {


    return { ok: false, erro: "ponteiro", mensagem: ptrErr.message };
  }

  return {
    ok: true,
    versionId: readVersion.id as string,
    versionNumber: readVersion.version_number as number,
  };
}
