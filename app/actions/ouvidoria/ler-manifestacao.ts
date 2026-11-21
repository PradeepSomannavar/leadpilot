"use server";

/** LER UMA MANIFESTAÇÃO DA OUVIDORIA (#3611, fatia 1). */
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
  const acesso = await acessoDaOuvidoria();
  if (!acesso.ok) return acesso;

  // Cliente de SESSÃO de propósito: a RLS da 9040 (organização + admin) é a
  // segunda cerca, e ela só existe neste caminho.
  const supabase = await createClient();
  const resultado = await lerManifestacao({ supabase, organizationId: acesso.org.orgId }, id);

  if (resultado.ok) return resultado;
  return {
    ok: false,
    error: resultado.erro === "erro_ao_ler" ? "erro_ao_ler" : "not_found",
  };
}
