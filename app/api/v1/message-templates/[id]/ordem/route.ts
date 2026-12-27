import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * PUT /api/v1/message-templates/[id]/ordem — the REORDERING of the quick reply
 * (#3244): puts reply `id` right AFTER the neighbor the screen sends.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { roleAtLeast } from "@/lib/auth/types";
import { moveTemplateSchema } from "@/lib/schemas/templates";
import { createClient } from "@/lib/supabase/server";
import { translate } from "@/lib/i18n/dicionario";
import { logger } from "@/lib/logger";
import { renumberingOrder, positionBetween } from "@/lib/templates/order";

export const dynamic = "force-dynamic";
const COLS =
  "id, organization_id, owner_user_id, title, body, shortcut, media, created_by_user_id, created_at, updated_at, sort_order";

interface TemplateDbRow {
  id: string;
  organization_id: string;
  owner_user_id: string | null;
  title: string;
  body: string;
  shortcut: string | null;
  media: unknown;
  created_by_user_id: string | null;
  created_at: string;
  updated_at: string;
  sort_order: number;
}

function mapTemplateRow(row: TemplateDbRow) {
  return {
    id: row.id,
    organization_id: row.organization_id,
    owner_user_id: row.owner_user_id,
    title: row.title,
    body: row.body,
    shortcut: row.shortcut,
    midias: row.media,
    created_by_user_id: row.created_by_user_id,
    created_at: row.created_at,
    updated_at: row.updated_at,
    ordem: row.sort_order,
  };
}

interface RouteParams {
  params: Promise<{ id: string }>;
}

/** A row of the list, the minimum the position math and the RLS rule need. */
interface Row {
  id: string;
  sort_order: number;
  owner_user_id: string | null;
}

export async function PUT(req: NextRequest, { params }: RouteParams): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "message_templates" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { user, org } = authz;
  const { id } = await params;

  const parsed = moveTemplateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid data."), 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }
  const { depois_de: neighborId } = parsed.data;

  const supabase = await createClient();
  // The VISIBLE list of the active organization, in the order the screen shows it:
  const { data: list, error: listError } = await supabase
    .from("message_templates")
    .select("id, sort_order, owner_user_id")
    .eq("organization_id", org.orgId)
    .order("sort_order", { ascending: true })
    .order("updated_at", { ascending: false })
    .order("id", { ascending: true });
  if (listError) {
    logger.error("[message-templates/ordem] falha ao listar", {
      detalhe: listError.message,
      requestId,
    });
    return fail("internal_error", "Error reordering the quick reply.", 500, { requestId });
  }
  const current = (list ?? []) as Row[];

  if (!current.some((row) => row.id === id)) {
    return fail("not_found", t("Template not found."), 404, { requestId });
  }
  // The media ownership rule, applied to the neighbor coming from the client:
  if (neighborId !== null && !current.some((row) => row.id === neighborId)) {
    return fail("validation_failed", t("Invalid data."), 422, {
      requestId,
      details: { depois_de: [t("Neighbor that doesn't belong to this organization.")] },
    });
  }

  // The neighbors are counted WITHOUT the dragged row (like on the board):
  const withoutTarget = current.filter((row) => row.id !== id);
  let previous: number | null;
  let next: number | null;
  let index: number;
  if (neighborId === null) {
    previous = null;
    next = withoutTarget[0]?.sort_order ?? null;
    index = 0;
  } else {
    const i = withoutTarget.findIndex((row) => row.id === neighborId);
    previous = withoutTarget[i]!.sort_order;
    next = withoutTarget[i + 1]?.sort_order ?? null;
    index = i + 1;
  }

  const newPosition = positionBetween(previous, next);

  /**
   * Normal path: the midpoint exists and is strictly between the neighbors. Writes ONE
   * row — the neighbor and the next one stay byte for byte as they were.
   */
  if (newPosition !== null) {
    const { data, error } = await supabase
      .from("message_templates")
      // No `updated_at`: reordering isn't editing (see the header).
      .update({ sort_order: newPosition })
      .eq("id", id)
      .eq("organization_id", org.orgId)
      .select("id")
      .maybeSingle();
    if (error) {
      logger.error("[message-templates/ordem] falha ao gravar a ordem", {
        detalhe: error.message,
        requestId,
      });
      return fail("internal_error", "Error reordering the quick reply.", 500, { requestId });
    }
    // No row back means RLS refused the write (an `agent` moving a
    // SHARED reply):
    if (!data) {
      return fail("forbidden", t("You can't reorder this quick reply."), 403, {
        requestId,
      });
    }
    return finish(false, newPosition);
  }

  /**
   * There's no representable position (tie between the neighbors — two replies
   * created at the same time, or rows from before 0729 —, or midpoint precision …
   */
  const writable = (row: Row) =>
    row.owner_user_id === user.id ||
    (row.owner_user_id === null && roleAtLeast(org.role, "manager"));
  if (!current.every(writable)) {
    return fail(
      "conflict",
      t("We couldn't reorder the whole list. Reload the page."),
      409,
      { requestId },
    );
  }
  const ids = withoutTarget.map((row) => row.id);
  ids.splice(index, 0, id);
  for (let i = 0; i < ids.length; i++) {
    const { data, error } = await supabase
      .from("message_templates")
      .update({ sort_order: renumberingOrder(i) })
      .eq("id", ids[i]!)
      .eq("organization_id", org.orgId)
      .select("id")
      .maybeSingle();
    if (error) {
      logger.error("[message-templates/ordem] falha ao renumerar", {
        detalhe: error.message,
        requestId,
      });
      return fail("internal_error", "Error reordering the quick reply.", 500, { requestId });
    }
    // Defense in depth: the rule above already refused what RLS would refuse;
    // getting here is a race (the row changed owner or vanished between queries).
    if (!data) {
      return fail(
        "conflict",
        t("We couldn't reorder the whole list. Reload the page."),
        409,
        { requestId },
      );
    }
  }
  return finish(true, renumberingOrder(index));

  /** Records the effect and returns the final row. */
  async function finish(renumbered: boolean, position: number): Promise<Response> {
    void audit({
      action: "template.reordered",
      actorUserId: user.id,
      organizationId: org.orgId,
      resourceType: "message_template",
      resourceId: id,
      requestId,
      metadata: { depois_de: neighborId, ordem: position, renumerada: renumbered },
    });
    const { data, error } = await supabase
      .from("message_templates")
      .select(COLS)
      .eq("id", id)
      .eq("organization_id", org.orgId)
      .maybeSingle();
    if (error || !data) {
      return fail("not_found", t("Template not found."), 404, { requestId });
    }
    return ok(mapTemplateRow(data as unknown as TemplateDbRow), { requestId });
  }
}
