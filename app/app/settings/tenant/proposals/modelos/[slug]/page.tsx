import { redirect } from "next/navigation";

import { CabecalhoDaSubTela } from "@/components/settings/CabecalhoDaSubTela";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { pipelineFields } from "@/lib/leads/campos-do-funil";
import type { CampoDoFunilParaRotulo } from "@/lib/propostas/documento/rotulos-das-variaveis";
import { createClient } from "@/lib/supabase/server";
import { EditorDeModelo } from "./_client";

export const metadata = { title: "Proposal template" };

/**
 * Os campos do NEGÓCIO com o rótulo que a empresa deu (#4533) — a lista que o
 * editor mostra como `{{lead.<chave>}}`.
 */
async function camposDoNegocioDaOrganizacao(organizationId: string): Promise<CampoDoFunilParaRotulo[]> {
  try {
    const supabase = await createClient();
    const { data } = await supabase
      .from("crm_pipelines")
      .select("settings")
      .eq("organization_id", organizationId)
      .eq("is_archived", false)
      .order("position");

    const vistos = new Set<string>();
    const saida: CampoDoFunilParaRotulo[] = [];
    for (const linha of (data ?? []) as Array<{ settings?: Record<string, unknown> | null }>) {
      for (const campo of pipelineFields(linha.settings ?? null)) {
        if (vistos.has(campo.key)) continue;
        vistos.add(campo.key);
        saida.push({ key: campo.key, label: campo.label, type: campo.type, escopo: campo.escopo });
      }
    }
    return saida;
  } catch {
    return [];
  }
}

export default async function EditorDeModeloPage({ params }: { params: Promise<{ slug: string }> }) {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  const { slug } = await params;
  const camposDoFunilDaOrg = await camposDoNegocioDaOrganizacao(activeOrg.orgId);
  return (
    <>
      <div className="mx-auto w-full max-w-5xl px-6 pt-6">
        <CabecalhoDaSubTela idioma={user.idioma} />
      </div>
      <EditorDeModelo slug={slug} camposDoFunil={camposDoFunilDaOrg} />
    </>
  );
}
