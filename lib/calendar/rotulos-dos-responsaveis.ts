import { isServiceRoleConfigured } from "@/lib/audit";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { ownerIdentity, type CalendarIdentity, type TranslateIdentity } from "./identidade-do-responsavel";

export async function calendarOwnerLabels(
  authorizedActiveMembers: readonly string[],
  t: TranslateIdentity = (text) => text,
): Promise<Map<string, CalendarIdentity>> {
  const ids = [...new Set(authorizedActiveMembers.filter((id) => typeof id === "string" && id.trim()))];
  if (!ids.length) return new Map();
  const degrade = () => new Map(ids.map((id) => [id, ownerIdentity(id, null, true, t)]));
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
  const pairs = await Promise.all(ids.map(async (id): Promise<[string, CalendarIdentity]> => {
    try {
      const { data, error } = await admin.auth.admin.getUserById(id);
      if (error || !data?.user || data.user.id !== id) {
        failures += 1;
        return [id, ownerIdentity(id, null, true, t)];
      }
      return [id, ownerIdentity(id, data.user, false, t)];
    } catch {
      failures += 1;
      return [id, ownerIdentity(id, null, true, t)];
    }
  }));
  if (failures) logger.warn("[agenda-responsaveis] leitura parcial", { responsaveis: ids.length, falhas: failures });
  return new Map(pairs);
}
