
import type { SupabaseClient } from "@supabase/supabase-js";

import { isModuleEnabled } from "@/lib/installation/modulos";

import { loadConnection, type NoConnectionReason } from "./credenciais";
import type { Dialect } from "./dialeto";
import { openDialect } from "./drivers";
import { validateDatabaseHost } from "./guardas";
import type { ExternalConnection } from "./types";

export type AccessReason = NoConnectionReason | "host_bloqueado" | "dns_falhou" | "modulo_desligado";

export type Access =
  | { ok: true; conexao: ExternalConnection; dialeto: Dialect }
  | { ok: false; motivo: AccessReason };

export async function openAccess(
  admin: SupabaseClient,
  organizationId: string,
  connectionId: string,
): Promise<Access> {


  if (!(await isModuleEnabled(admin, "banco_externo"))) return { ok: false, motivo: "modulo_desligado" };

  const leitura = await loadConnection(admin, organizationId, connectionId);
  if (!leitura.ok) return { ok: false, motivo: leitura.motivo };

  const target = await validateDatabaseHost(leitura.conexao.host);


  if (!target.ok) {
    return {
      ok: false,
      motivo: target.motivo === "dns_falhou" || target.motivo === "dns_vazio" ? "dns_falhou" : "host_bloqueado",
    };
  }

  return {
    ok: true,
    conexao: leitura.conexao,
    dialeto: openDialect(leitura.conexao),
  };
}
