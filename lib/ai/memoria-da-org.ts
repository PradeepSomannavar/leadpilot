/** Publicar as regras que TODOS os agentes da organização seguem. */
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

  // ponytail: select-max + insert não é atômico sob publicação concorrente;
  // publicação é admin-only pela tela. Se virar concorrente, advisory lock por org.
  const nextVersion = ((maxRow?.version_number as number | null) ?? 0) + 1;

  const { data: ver, error: verErr } = await admin
    .from("org_memory_versions")
    .insert({
      organization_id: orgId,
      version_number: nextVersion,
      content,
      created_by: userId,
    })
    .select("id, version_number")
    .single();
  if (verErr || !ver) {
    return { ok: false, erro: "versao", mensagem: verErr?.message ?? "insert_sem_id" };
  }

  const { error: ptrErr } = await admin.from("org_memory_pointers").upsert(
    { organization_id: orgId, version_id: ver.id, updated_at: new Date().toISOString() },
    { onConflict: "organization_id" },
  );
  if (ptrErr) {
    // A versão ficou gravada e o ponteiro não moveu: o conteúdo existe, mas o
    // agente segue lendo o anterior.
    return { ok: false, erro: "ponteiro", mensagem: ptrErr.message };
  }

  return {
    ok: true,
    versionId: ver.id as string,
    versionNumber: ver.version_number as number,
  };
}
