"use server";

/** READ AN OMBUDSMAN REPORT (#3611, slice 1). */
import { acessoDaOuvidoria } from "@/lib/ouvidoria/acesso";
import { lerManifestacao, type ManifestacaoLida } from "@/lib/ouvidoria/leitura";
import { createClient } from "@/lib/supabase/server";

export type ResultadoDaLeituraDaOuvidoria =
  | { ok: true; manifestacao: ManifestacaoLida }
  | {
      ok: false;
      error: "unauthenticated" | "forbidden_tenant" | "forbidden_role" | "not_found" | "erro_ao_ler";
    };

export async function lerManifestacaoDaOuvidoria(
  id: string,
): Promise<ResultadoDaLeituraDaOuvidoria> {
  const access = await acessoDaOuvidoria();
  if (!access.ok) return access;

  // Use the SESSION client on purpose: RLS from 9040 (organization + admin) is
  // the second guard, and it only applies on this path.
  const supabase = await createClient();
  const result = await lerManifestacao({ supabase, organizationId: access.org.orgId }, id);

  if (result.ok) return result;
  return {
    ok: false,
    error: result.erro === "erro_ao_ler" ? "erro_ao_ler" : "not_found",
  };
}
