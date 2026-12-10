import type { SupabaseClient } from "@supabase/supabase-js";

import type { Queryable } from "@/lib/agent-engine/queue/queue";
import { organizationCapabilities } from "@/lib/organization/capabilities";


export async function catalogPresentationEnabled(
  admin: SupabaseClient,
  organizationId: string,
): Promise<boolean> {
  return (await organizationCapabilities(admin, organizationId)).includes("apresentacao_do_catalogo");
}


export async function presentationOfferedInTurn(
  admin: SupabaseClient,
  db: Queryable,
  organizationId: string,
  log: { warn: (message: string, context?: Record<string, unknown>) => void },
): Promise<boolean> {
  if (!(await catalogPresentationEnabled(admin, organizationId))) return false;
  try {
    const { rows } = await db.query<{ ativa: boolean }>(
      `select exists(
         select 1 from catalog_product_presentations
          where organization_id = $1 and enabled
       ) as ativa`,
      [organizationId],
    );
    return rows[0]?.ativa === true;
  } catch (error) {
    log.warn("apresentação do catálogo: consulta falhou, ferramenta não oferecida", {
      erro: error instanceof Error ? error.message.slice(0, 120) : String(error),
    });
    return false;
  }
}
