"use server";

/** TOGGLE "CUSTOMERS BY CALENDAR" — the rule from migration 0262. */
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
  ganharam_etiqueta: z.number().int().nonnegative(),
  perderam_etiqueta: z.number().int().nonnegative(),
  clientes: z.number().int().nonnegative(),
  /** Contacts who HAVE appointments but none count (all canceled or no-shows). */
  com_agendamento_que_nao_conta: z.number().int().nonnegative().default(0),
});

export type CustomerFromAppointmentResult = z.infer<typeof resultSchema>;

/**
 * Codes, not sentences: the screen translates them (pt-BR/es). A sentence written here
 * would reach people using the product in Spanish in Portuguese.
 */
export type CustomerFromAppointmentError =
  | "sessao"
  | "somente_leitura"
  | "sem_empresa"
  | "sem_permissao"
  | "mfa"
  | "tente_de_novo"
  | "falha";

export type CustomerFromAppointmentResponse =
  | ({ ok: true } & CustomerFromAppointmentResult)
  | { ok: false; erro: CustomerFromAppointmentError };

export async function setCustomerFromAppointment(
  isEnabled: boolean,
): Promise<CustomerFromAppointmentResponse> {
  // A Server Action is a public endpoint: the parameter type does not reach the server.
  const entrada = z.boolean().safeParse(isEnabled);
  if (!entrada.success) return { ok: false, erro: "falha" };

  const user = await loadAuthUser();
  if (!user) return { ok: false, erro: "sessao" };
  if (supportWriteError(user.support)) return { ok: false, erro: "somente_leitura" };
  const org = await resolveActiveOrg(user);
  if (!org) return { ok: false, erro: "sem_empresa" };
  if (ROLE_RANK[org.role] < ROLE_RANK.admin) return { ok: false, erro: "sem_permissao" };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("fn_set_customer_from_calendar", {
    p_org: org.orgId,
    p_ligado: entrada.data,
  });

  if (error) {
    if (error.code === "42501") {
      return { ok: false, erro: error.message.includes("mfa_required") ? "mfa" : "sem_permissao" };
    }
    // Enabling waits on the organization lock for all in-flight appointment and
    // contact merge operations in that organization (migration 0262).
    if (error.code === "55P03" || error.code === "40P01" || error.code === "40001") {
      return { ok: false, erro: "tente_de_novo" };
    }
    logger.error("[cliente-pela-agenda] a RPC falhou", {
      organization_id: org.orgId,
      code: error.code,
      error: error.message,
    });
    return { ok: false, erro: "falha" };
  }

  const result = resultSchema.safeParse(data);
  if (!result.success) {
    logger.error("[cliente-pela-agenda] a RPC devolveu um corpo inesperado", {
      organization_id: org.orgId,
    });
    return { ok: false, erro: "falha" };
  }

  if (result.data.mudou) {
    await audit({
      action: "crm.customer_by_appointment_changed",
      actorUserId: user.id,
      organizationId: org.orgId,
      resourceType: "organization",
      resourceId: org.orgId,
      metadata: result.data,
    });
  }

  // The Contacts badge, contact record date, and customer pipeline read the rule from the
  // `ActiveOrg` assembled by the layout:
  revalidatePath("/app", "layout");
  return { ok: true, ...result.data };
}
