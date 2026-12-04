import { isServiceRoleConfigured } from "@/lib/audit";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { identidadeDoResponsavel, type IdentidadeDaAgenda, type TraduzirIdentidade } from "./identidade-do-responsavel";

export async function rotulosDosResponsaveisDaAgenda(
  authorizedActiveMembers: readonly string[],
  t: TraduzirIdentidade = (text) => text,
): Promise<Map<string, IdentidadeDaAgenda>> {
  const ids = [...new Set(authorizedActiveMembers.filter((id) => typeof id === "string" && id.trim()))];
  if (!ids.length) return new Map();
  const degrade = () => new Map(ids.map((id) => [id, identidadeDoResponsavel(id, null, true, t)]));
  let admin: ReturnType<typeof createAdminClient>;
  try {
    if (!isServiceRoleConfigured()) {
      logger.info("[agenda-responsaveis] identidade indisponível", { responsaveis: ids.length });
      return degrade();
    }
    admin = createAdminClient();
  } catch {
    logger.warn("[agenda-responsaveis] leitura indisponível", { responsaveis: ids.length });
    return degrade();
  }
  let failures = 0;
  const pairs = await Promise.all(ids.map(async (id): Promise<[string, IdentidadeDaAgenda]> => {
    try {
      const { data, error } = await admin.auth.admin.getUserById(id);
      if (error || !data?.user || data.user.id !== id) {
        failures += 1;
        return [id, identidadeDoResponsavel(id, null, true, t)];
      }
      return [id, identidadeDoResponsavel(id, data.user, false, t)];
    } catch {
      failures += 1;
      return [id, identidadeDoResponsavel(id, null, true, t)];
    }
  }));
  if (failures) logger.warn("[agenda-responsaveis] leitura parcial", { responsaveis: ids.length, falhas: failures });
  return new Map(pairs);
}
