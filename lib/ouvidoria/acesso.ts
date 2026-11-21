/** OUVIDORIA — QUEM ENTRA NA OUVIDORIA (#3611, fatia 3). */
import { loadAuthUser, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK, type ActiveOrg, type AuthUser, type Role } from "@/lib/auth/types";
import { supportWriteError } from "@/lib/impersonate/support";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";

/** O piso de papel da ouvidoria: `admin` e acima. Ver o cabeçalho. */
export const PAPEL_MINIMO_DA_OUVIDORIA: Role = "admin";

/**
 * As recusas. Os nomes são os mesmos que as actions devolvem ao cliente — a UI
 * não inventa outro vocabulário para dizer "não pode" ou "não existe aqui".
 */
export type RecusaDaOuvidoria = "unauthenticated" | "forbidden_tenant" | "forbidden_role" | "not_found";

export type AcessoDaOuvidoria =
  | { ok: true; user: AuthUser; org: ActiveOrg }
  | { ok: false; error: RecusaDaOuvidoria };

/**
 * A porta única da ouvidoria. Nunca lança: devolve resultado, e cada ação
 * traduz o resultado na resposta que a tela sabe mostrar.
 */
export async function acessoDaOuvidoria(): Promise<AcessoDaOuvidoria> {
  const user = await loadAuthUser();
  if (!user) return { ok: false, error: "unauthenticated" };

  // ⚠️ ANTES de `resolveActiveOrg`, de propósito: a sessão de acompanhamento
  // não é a organização, e descobrir qual é a empresa ativa já é informação que …
  if (supportWriteError(user.support)) return { ok: false, error: "forbidden_role" };

  const org = await resolveActiveOrg(user);
  if (!org) return { ok: false, error: "forbidden_tenant" };
  if (ROLE_RANK[org.role] < ROLE_RANK[PAPEL_MINIMO_DA_OUVIDORIA]) {
    return { ok: false, error: "forbidden_role" };
  }
  if (!(await moduloLigado(createAdminClient(), "ouvidoria"))) return { ok: false, error: "not_found" };

  return { ok: true, user, org };
}
