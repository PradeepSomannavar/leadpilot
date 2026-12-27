import "server-only";

import { z } from "zod";

import { audit } from "@/lib/audit";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

import { SQL_ERRORS } from "@/lib/extensions/database-errors";
import { ExtensionServiceError } from "@/lib/extensions/http";

import { MODULE_CATALOG, catalogModule } from "./catalog";

const operationRowSchema = z.object({
  id: z.string().uuid(),
  kind: z.string(),
  status: z.string(),
  actor_id: z.string().uuid().nullable(),
  name: z.string().nullable(),
  result: z.unknown(),
  created_at: z.string(),
  updated_at: z.string(),
});

const appliedSchema = z.object({ applied_now: z.boolean() });

export interface InstalledModuleView {
  modulo: string;
  estado: "ativo" | "suspenso";
  instalado_em: string;
  reaplicado_em: string | null;
  motivo_suspensao: string | null;
}

export interface ModuleInstallationResult {
  operationId: string;
  appliedNow: boolean;
}


function dbFailure(error: { code?: string; message?: string } | null): void {
  if (!error) return;
  const known = error.code === "P0001" && error.message ? SQL_ERRORS[error.message] : undefined;
  if (known && error.message) {
    throw new ExtensionServiceError(error.message, known.message, known.status);
  }
  logger.warn("[modulos] falha do banco sem código conhecido", {
    db_code: error.code ?? null,
    detail: (error.message ?? "").slice(0, 200),
  });
  throw new ExtensionServiceError(
    "upstream_unavailable",
    "We couldn't confirm the result. Check the history before repeating the request.",
    503,
  );
}


export async function listModules(): Promise<{
  disponiveis: typeof MODULE_CATALOG;
  instalados: InstalledModuleView[];
}> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("installed_modules")
    .select("modulo:module, estado:status, instalado_em:installed_at, reaplicado_em:reapplied_at, motivo_suspensao:suspension_reason")
    .order("module", { ascending: true });
  dbFailure(error);
  const modBack: Record<string, string> = { cadences: "cadencias", finance: "financeiro", fees: "honorarios", waitlist: "lista_de_espera", ombudsman: "ouvidoria" };
  const statusBack: Record<string, "ativo" | "suspenso"> = { active: "ativo", suspended: "suspenso" };
  const mapped = ((data ?? []) as InstalledModuleView[]).map((r) => ({
    ...r,
    modulo: modBack[r.modulo] ?? r.modulo,
    estado: statusBack[r.estado] ?? r.estado,
  }));
  return { disponiveis: MODULE_CATALOG, instalados: mapped };
}

/**
 * Instala um módulo NA INSTÂNCIA (ADR-0002, D3) — nunca numa organização. Idempotente pela
 * chave de operação: repetir com a mesma chave devolve o mesmo recibo sem reexecutar.
 */
export async function installModule(
  actorId: string,
  operationId: string,
  module: string,
): Promise<ModuleInstallationResult> {
  if (!catalogModule(module)) {
    throw new ExtensionServiceError(
      "extension_module_unknown",
      SQL_ERRORS.extension_module_unknown!.message,
      SQL_ERRORS.extension_module_unknown!.status,
    );
  }

  const admin = createAdminClient();
  const result = await admin.rpc("fn_install_module", {
    p_actor: actorId,
    p_operation: operationId,
    p_modulo: module,
  });
  dbFailure(result.error);

  const receipt = operationRowSchema.parse(result.data);
  const applied = appliedSchema.parse(result.data).applied_now;

  if (applied) {
    await audit({
      action: "modulo.instalado",
      actorUserId: actorId,
      actingAsPlatformAdmin: true,
      resourceType: "modulos_instalados",
      resourceId: receipt.id,
      metadata: { modulo: module, operation_id: receipt.id },
    });
  }

  return { operationId: receipt.id, appliedNow: applied };
}
