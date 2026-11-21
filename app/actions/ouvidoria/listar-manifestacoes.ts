"use server";

/** LIST OMBUDSMAN REPORTS (#3611, slice 3). */
import { acessoDaOuvidoria } from "@/lib/ouvidoria/acesso";
import { listarManifestacoes, type PaginaDaLista } from "@/lib/ouvidoria/tela";
import { createClient } from "@/lib/supabase/server";

export type ResultadoDaListaDaOuvidoria =
  | { ok: true; pagina: PaginaDaLista }
  | {
      ok: false;
      error:
        | "unauthenticated"
        | "forbidden_tenant"
        | "forbidden_role"
        | "not_found"
        | "erro_ao_ler";
    };

export async function listarManifestacoesDaOuvidoria(
  request: { status?: string | null; pagina?: string | null } = {},
): Promise<ResultadoDaListaDaOuvidoria> {
  const access = await acessoDaOuvidoria();
  if (!access.ok) return access;

  // Use the SESSION client on purpose: RLS from 9040 is the second guard,
  // and it only applies on this path.
  const supabase = await createClient();
  const result = await listarManifestacoes(
    { supabase, organizationId: access.org.orgId },
    { status: request.status ?? null, pagina: request.pagina ?? null },
  );

  if (result.ok) return result;
  return { ok: false, error: "erro_ao_ler" };
}
