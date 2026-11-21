"use server";

/** LISTAR AS MANIFESTAÇÕES DA OUVIDORIA (#3611, fatia 3). */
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
  pedido: { status?: string | null; pagina?: string | null } = {},
): Promise<ResultadoDaListaDaOuvidoria> {
  const acesso = await acessoDaOuvidoria();
  if (!acesso.ok) return acesso;

  // Cliente de SESSÃO de propósito: a RLS da 9040 é a segunda cerca, e ela só
  // existe neste caminho.
  const supabase = await createClient();
  const resultado = await listarManifestacoes(
    { supabase, organizationId: acesso.org.orgId },
    { status: pedido.status ?? null, pagina: pedido.pagina ?? null },
  );

  if (resultado.ok) return resultado;
  return { ok: false, error: "erro_ao_ler" };
}
