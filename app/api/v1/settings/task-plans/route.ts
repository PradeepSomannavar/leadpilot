/**
 * GET   /api/v1/settings/task-plans — the organization's task plans.
 * PATCH /api/v1/settings/task-plans — saves them (manager+).
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { translate } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { readPlansFromSettings, plansSchema } from "@/lib/tarefas/plano";

export const dynamic = "force-dynamic";

type OrganizationRow = { settings?: unknown } | null;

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
    { planos: readPlansFromSettings((data as OrganizationRow)?.settings) },
    { requestId },
  );
}

export async function PATCH(req: NextRequest): Promise<Response> {
  const deniedResponse = await requireSupportWrite();
  if (deniedResponse) return deniedResponse;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "task_plans" });
  if (!authz.ok) return authz.response;
  const t = (sourceText: string) => translate(sourceText, authz.user.idioma);

  const body = await req.json().catch(() => null);
  const parsed = plansSchema.safeParse(
    body && typeof body === "object" && !Array.isArray(body)
      ? (body as { planos?: unknown }).planos
      : undefined,
  );
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid data."), 422, {
      requestId,
      // This route's `flatten().fieldErrors` is an array (the root schema is a list),
      // so the path becomes a string: "0.title" → "item 0, field title".
      details: Object.fromEntries(
        parsed.error.issues.map((problem) => [
          problem.path.map(String).join(".") || "raiz",
          problem.message,
        ]),
      ),
    });
  }

  const admin = createAdminClient();
  const { data: existingValue, error: readError } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", authz.org.orgId)
    .maybeSingle();
  if (readError) return fail("internal_error", readError.message, 500, { requestId });

  const settings = ((existingValue as { settings?: Record<string, unknown> } | null)?.settings ??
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
