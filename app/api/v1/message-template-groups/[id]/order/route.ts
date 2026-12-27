import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * PUT /api/v1/message-template-groups/[id]/order — REORDERS groups
 * (#3245): puts group `id` immediately AFTER the neighbor specified by the UI.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { moveGroupSchema } from "@/lib/schemas/templates";
import { createClient } from "@/lib/supabase/server";
import { translate } from "@/lib/i18n/dicionario";
import { logger } from "@/lib/logger";
import { renumberingOrder, positionBetween } from "@/lib/templates/order";

export const dynamic = "force-dynamic";
const COLS = "id, organization_id, name, sort_order, created_at, updated_at";

interface RouteParams {
  params: Promise<{ id: string }>;
}

interface GroupRow {
  id: string;
  sort_order: number;
}

export async function PUT(req: NextRequest, { params }: RouteParams): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "message_templates" });
  if (!authz.ok) return authz.response;
  const t = (message: string) => translate(message, authz.user.idioma);
  const { user, org } = authz;
  const { id } = await params;

  const parsed = moveGroupSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid data."), 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }
  const { depois_de: afterGroupId } = parsed.data;

  const supabase = await createClient();
  const { data: list, error: listError } = await supabase
    .from("message_template_groups")
    .select("id, sort_order")
    .eq("organization_id", org.orgId)
    .order("sort_order", { ascending: true })
    .order("name", { ascending: true })
    .order("id", { ascending: true });
  if (listError) {
    logger.error("[message-template-groups/ordem] falha ao listar", {
      detalhe: listError.message,
      requestId,
    });
    return fail("internal_error", "Error reordering the group.", 500, { requestId });
  }
  const current = (list ?? []) as GroupRow[];

  if (!current.some((row) => row.id === id)) {
    return fail("not_found", t("Group not found."), 404, { requestId });
  }
  if (afterGroupId !== null && !current.some((row) => row.id === afterGroupId)) {
    return fail("validation_failed", t("Invalid data."), 422, {
      requestId,
      details: { depois_de: [t("Group that doesn't belong to this organization.")] },
    });
  }

  // Count neighbors WITHOUT the dragged group: including it would shift the
  // index by one when dropping it on itself.
  const withoutTarget = current.filter((row) => row.id !== id);
  let previousPosition: number | null;
  let nextPosition: number | null;
  let index: number;
  if (afterGroupId === null) {
    previousPosition = null;
    nextPosition = withoutTarget[0]?.sort_order ?? null;
    index = 0;
  } else {
    const i = withoutTarget.findIndex((row) => row.id === afterGroupId);
    previousPosition = withoutTarget[i]!.sort_order;
    nextPosition = withoutTarget[i + 1]?.sort_order ?? null;
    index = i + 1;
  }

  const newPosition = positionBetween(previousPosition, nextPosition);

  if (newPosition !== null) {
    const { data, error } = await supabase
      .from("message_template_groups")
      .update({ sort_order: newPosition })
      .eq("id", id)
      .eq("organization_id", org.orgId)
      .select(COLS)
      .maybeSingle();
    if (error || !data) {
      logger.error("[message-template-groups/ordem] falha ao gravar a ordem", {
        detalhe: error?.message,
        requestId,
      });
      return fail("internal_error", "Error reordering the group.", 500, { requestId });
    }
    return finalize(data, false);
  }

  // No representable position: renumber the visible list in the requested order.
  const ids = withoutTarget.map((row) => row.id);
  ids.splice(index, 0, id);
  let updated: Record<string, unknown> | null = null;
  for (let i = 0; i < ids.length; i++) {
    const { data, error } = await supabase
      .from("message_template_groups")
      .update({ sort_order: renumberingOrder(i) })
      .eq("id", ids[i]!)
      .eq("organization_id", org.orgId)
      .select(COLS)
      .maybeSingle();
    if (error || !data) {
      logger.error("[message-template-groups/ordem] falha ao renumerar", {
        detalhe: error?.message,
        requestId,
      });
      return fail("internal_error", "Error reordering the group.", 500, { requestId });
    }
    if (ids[i] === id) updated = data as Record<string, unknown>;
  }
  if (!updated) return fail("not_found", t("Group not found."), 404, { requestId });
  return finalize(updated, true);

  /** Records the effect and returns the group in its final position. */
  function finalize(group: Record<string, unknown>, renumbered: boolean): Response {
    void audit({
      action: "template_group.reordered",
      actorUserId: user.id,
      organizationId: org.orgId,
      resourceType: "message_template_group",
      resourceId: id,
      requestId,
      metadata: { depois_de: afterGroupId, ordem: group.sort_order, renumerada: renumbered },
    });
    const { sort_order, ...rest } = group;
    return ok({ ...rest, ordem: sort_order }, { requestId });
  }
}
