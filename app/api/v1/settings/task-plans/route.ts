/**
 * GET   /api/v1/settings/task-plans — os planos de tarefa da organização.
 * PATCH /api/v1/settings/task-plans — grava (manager+).
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { lePlanosDoSettings, planosSchema } from "@/lib/tarefas/plano";

export const dynamic = "force-dynamic";

type LinhaDeOrganizacao = { settings?: unknown } | null;

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "task_plans" });
  if (!authz.ok) return authz.response;

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", authz.org.orgId)
    .maybeSingle();
  if (error) return fail("internal_error", error.message, 500, { requestId });

  return ok(
    { planos: lePlanosDoSettings((data as LinhaDeOrganizacao)?.settings) },
    { requestId },
  );
}

export async function PATCH(req: NextRequest): Promise<Response> {
  const negado = await requireSupportWrite();
  if (negado) return negado;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "task_plans" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);

  const corpo = await req.json().catch(() => null);
  const parsed = planosSchema.safeParse(
    corpo && typeof corpo === "object" && !Array.isArray(corpo)
      ? (corpo as { planos?: unknown }).planos
      : undefined,
  );
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid data."), 422, {
      requestId,
      // `flatten().fieldErrors` desta rota é array (o schema raiz é uma lista),
      // então o caminho vira string: "0.titulo" → "o item 0, campo titulo".
      details: Object.fromEntries(
        parsed.error.issues.map((problema) => [
          problema.path.map(String).join(".") || "raiz",
          problema.message,
        ]),
      ),
    });
  }

  const admin = createAdminClient();
  const { data: atual, error: erroLeitura } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", authz.org.orgId)
    .maybeSingle();
  if (erroLeitura) return fail("internal_error", erroLeitura.message, 500, { requestId });

  const settings = ((atual as { settings?: Record<string, unknown> } | null)?.settings ??
    {}) as Record<string, unknown>;
  const { error } = await admin
    .from("organizations")
    .update({ settings: { ...settings, task_plans: parsed.data } })
    .eq("id", authz.org.orgId);
  if (error) return fail("internal_error", error.message, 500, { requestId });

  void audit({
    action: "task_plans.settings_updated",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "organization",
    resourceId: authz.org.orgId,
    requestId,
    metadata: { planos: parsed.data.length } as unknown as Record<string, unknown>,
  });

  return ok({ planos: parsed.data }, { requestId });
}
