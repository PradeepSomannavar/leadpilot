"use server";

/**
 * TOGGLE "AGENTS CAN EDIT THEIR COLLEAGUES' CALENDARS" — the setting from
 * migration 0343 (issue #978).
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { loadAuthUser, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { supportWriteError } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";

/** The RPC response, validated because the screen displays its body to the user. */
const resultSchema = z.object({
  ligado: z.boolean(),
  mudou: z.boolean(),
});

export type ResultadoAgendaDosColegas = z.infer<typeof resultSchema>;

/**
 * Codes, not sentences: the screen translates them (pt-BR/es). A sentence written here
 * would reach people using the product in Spanish in Portuguese.
 */
export type ErroAgendaDosColegas =
  | "sessao"
  | "somente_leitura"
  | "sem_empresa"
  | "sem_permissao"
  | "mfa"
  | "tente_de_novo"
  | "falha";

export type RespostaAgendaDosColegas =
  | ({ ok: true } & ResultadoAgendaDosColegas)
  | { ok: false; erro: ErroAgendaDosColegas };

export async function definirAgendaDosColegas(
  isEnabled: boolean,
): Promise<RespostaAgendaDosColegas> {
  // A Server Action is a public endpoint: the parameter type does not reach the server.
  const entrada = z.boolean().safeParse(isEnabled);
  if (!entrada.success) return { ok: false, erro: "falha" };

  const user = await loadAuthUser();
  if (!user) return { ok: false, erro: "sessao" };
  if (supportWriteError(user.support)) return { ok: false, erro: "somente_leitura" };
  const org = await resolveActiveOrg(user);
  if (!org) return { ok: false, erro: "sem_empresa" };
  if (ROLE_RANK[org.role] < ROLE_RANK.manager) return { ok: false, erro: "sem_permissao" };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("fn_definir_colegas_podem_mexer_na_agenda", {
    p_org: org.orgId,
    p_ligado: entrada.data,
  });

  if (error) {
    if (error.code === "42501") {
      // The function rejects with `mfa_required` when a factor exists but the session
      // has not proved it — the same contract the customer action reads.
      return { ok: false, erro: error.message.includes("mfa_required") ? "mfa" : "sem_permissao" };
    }
    // This writes a single row in `organizations` with UPDATE: the only possible
    // conflict is another write to the same row, which is serialized by …
    if (error.code === "55P03" || error.code === "40P01" || error.code === "40001") {
      return { ok: false, erro: "tente_de_novo" };
    }
    logger.error("[agenda-dos-colegas] a RPC falhou", {
      organization_id: org.orgId,
      code: error.code,
      error: error.message,
    });
    return { ok: false, erro: "falha" };
  }

  const result = resultSchema.safeParse(data);
  if (!result.success) {
    logger.error("[agenda-dos-colegas] a RPC devolveu um corpo inesperado", {
      organization_id: org.orgId,
    });
    return { ok: false, erro: "falha" };
  }

  if (result.data.mudou) {
    await audit({
      action: "agenda.colegas_podem_mexer_alterado",
      actorUserId: user.id,
      organizationId: org.orgId,
      resourceType: "organization",
      resourceId: org.orgId,
      metadata: result.data,
    });
  }

  // The layout builds the `ActiveOrg` read by these screens; without invalidation, the change
  // would only appear on the next full reload.
  revalidatePath("/app", "layout");
  return { ok: true, ...result.data };
}
