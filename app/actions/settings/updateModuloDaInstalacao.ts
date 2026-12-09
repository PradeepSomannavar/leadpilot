"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { requireAdminWriteOrReject } from "@/lib/auth/escritaDeAdminOuRecusa";
import {
  MODULES_NOT_YET_ENABLEABLE,
  OPTIONAL_MODULES_BY_FLAG,
  saveModule,
  isModuleEnabled,
} from "@/lib/installation/modulos";
import { clientIpFromHeaders } from "@/lib/http/ip-do-cliente";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export type UpdateModuleResult = { ok: true } | { ok: false; error: string };

// Only FLAG-based modules go through here — a table-based module (ADR-0002, e.g. "honorarios")
// is installed at `/admin/modulos` through `fn_modulo_instalar`, never through this action.
const entradaSchema = z.object({
  modulo: z.enum(OPTIONAL_MODULES_BY_FLAG),
  ligado: z.boolean(),
});

/**
 * Enables or disables an OPTIONAL installation module (doc 37 for the external
 * database; doc 24 for "every toggle has a screen").
 */
export async function updateInstallationModule(
  input: z.infer<typeof entradaSchema>,
): Promise<UpdateModuleResult> {
  const writeCheck = await requireAdminWriteOrReject();
  if (!writeCheck.ok) return writeCheck;
  const { user } = writeCheck.ctx;

  const parsed = entradaSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };
  const { modulo: module, ligado: enabled } = parsed.data;
  // Enabling a module with no screen would provide nothing usable — and, for
  // service playbooks, would put the engine in the turn without anyone being able to …
  if (enabled && MODULES_NOT_YET_ENABLEABLE.includes(module)) {
    return { ok: false, error: "modulo_ainda_nao_disponivel" };
  }

  const db = createAdminClient();
  const before = await isModuleEnabled(db, module);

  let released: number | null = null;
  if (module === "cobranca" && !enabled) {
    const { data, error } = await db.rpc("fn_cobranca_liberar_suspensoes", { p_ator: user.id });
    if (error) {
      logger.error("desligar a cobrança: a liberação das suspensas falhou; a chave segue como estava", {
        codigo: error.code,
        detalhe: error.message,
      });
      return { ok: false, error: "liberacao_falhou" };
    }
    released = Number(data ?? 0);
  }

  if (!(await saveModule(db, module, enabled, user.id))) {
    if (released !== null) {
      logger.error("desligar a cobrança: liberou as suspensas, mas a chave não gravou", { liberadas: released });
    }
    return { ok: false, error: "write_failed" };
  }

  // Between releasing and saving, an LLM call may still see billing enabled
  // and reopen the plan-limit warning:
  if (released !== null) {
    const { data, error } = await db.rpc("fn_cobranca_liberar_suspensoes", { p_ator: user.id });
    if (error) {
      logger.warn("desligar a cobrança: a segunda liberação falhou; um aviso do plano pode ter ficado aberto", {
        codigo: error.code,
        detalhe: error.message,
      });
    } else {
      released += Number(data ?? 0);
    }
  }

  const hdrs = await headers();
  const actorContext = {
    actorUserId: user.id,
    resourceType: "platform_config",
    requestId: hdrs.get("x-request-id"),
    ip: clientIpFromHeaders(hdrs),
    userAgent: hdrs.get("user-agent"),
  };
  await audit({ ...actorContext, action: "platform.modulo_updated", metadata: { modulo: module, de: before, para: enabled } });
  if (released !== null) {
    await audit({ ...actorContext, action: "cobranca.modulo_desligado", metadata: { liberadas: released } });
  }
  revalidatePath("/admin/sistema");
  /** ⚠️ PREVENTIVE, BY ANALOGY — the effect has NOT been demonstrated. */
  revalidatePath("/app", "layout");

  return { ok: true };
}
