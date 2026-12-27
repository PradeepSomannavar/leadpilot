import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * PATCH  /api/v1/message-templates/[id] — updates title/body/shortcut, the resource
 * media and the LIST of images (`midias`, #2526). …
 */
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail, ok, noContent } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { mediaSnapshotSchema, updateTemplateSchema } from "@/lib/schemas/templates";
import { createClient } from "@/lib/supabase/server";
import { translate } from "@/lib/i18n/dicionario";
import { logger } from "@/lib/logger";
import { organizationGroup } from "@/lib/templates/reply-group";
import { deleteTemplateMedia } from "@/lib/templates/media-in-bucket";
import {
  checkMedia,
  doesMediaBelongToTemplate,
  type TemplateMedia,
} from "@/lib/templates/media";

export const dynamic = "force-dynamic";
const COLS =
  "id, organization_id, owner_user_id, title, body, shortcut, media, show_in_toolbar, group_id, created_by_user_id, created_at, updated_at, sort_order";

interface TemplateDbRow {
  id: string;
  organization_id: string;
  owner_user_id: string | null;
  title: string;
  body: string;
  shortcut: string | null;
  media: unknown;
  show_in_toolbar: boolean;
  group_id: string | null;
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
    mostrar_na_barra: row.show_in_toolbar,
    grupo_id: row.group_id,
    created_by_user_id: row.created_by_user_id,
    created_at: row.created_at,
    updated_at: row.updated_at,
    ordem: row.sort_order,
  };
}

interface RouteParams {
  params: Promise<{ id: string }>;
}

/** PATCH — updates title/body/shortcut, the resource media and the LIST of images. */
export async function PATCH(req: NextRequest, { params }: RouteParams): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "message_templates" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { user, org } = authz;
  const { id } = await params;

  const raw = await req.json().catch(() => null);
  const parsed = updateTemplateSchema.safeParse(raw);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid data."), 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }

  const supabase = await createClient();

  // The GROUP (#3245): `undefined` leaves the link alone; `null` UNLINKS (back
  // to the flat list); an id is only valid if it's a group of the active organization.
  if (parsed.data.grupo_id !== undefined) {
    try {
      if (!(await organizationGroup(supabase, org.orgId, parsed.data.grupo_id))) {
        return fail("validation_failed", t("Invalid data."), 422, {
          requestId,
          details: { grupo_id: [t("Group that doesn't belong to this organization.")] },
        });
      }
    } catch {
      return fail("internal_error", "Error updating the template.", 500, { requestId });
    }
  }

  // The CURRENT list comes before the update: the diff comes out of it. Without this read
  // a PATCH that only removes would delete the wrong file — or none.
  const { data: row, error: readError } = await supabase
    .from("message_templates")
    .select("media")
    .eq("id", id)
    .eq("organization_id", org.orgId)
    .maybeSingle();
  if (readError) {
    logger.error("[message-templates] falha ao ler midias", { detalhe: readError.message, requestId });
    return fail("internal_error", "Error updating the template.", 500, { requestId });
  }
  if (!row) return fail("not_found", t("Template not found."), 404, { requestId });

  const currentMedia = (row as { media: TemplateMedia[] }).media;
  const { midias_esperadas: expectedMedia, ...fields } = parsed.data;
  if (!mediaSnapshotSchema.safeParse(currentMedia).success || (expectedMedia !== undefined && !isDeepStrictEqual(currentMedia, expectedMedia))) {
    return fail("conflict", t("The media changed. Reload the page."), 409, { requestId });
  }
  const newMedia = fields.midias;
  let removed: string[] = [];
  let kept: TemplateMedia[] | undefined;
  if (newMedia !== undefined) {
    if (newMedia.some((m) => !doesMediaBelongToTemplate(m.storage_path, org.orgId, id))) {
      return fail("validation_failed", t("Invalid data."), 422, {
        requestId,
        details: { midias: ["Image that doesn't belong to this template."] },
      });
    }
    const checked = checkMedia(currentMedia, newMedia);
    if (!checked.ok) {
      // The screen is behind the row (another tab changed it) or the body was forged.
      return fail("conflict", t("The images changed. Reload the page."), 409, { requestId });
    }
    removed = checked.removidas;
    kept = checked.mantidas;
  }

  const {
    midias: _unusedMidias,
    grupo_id: groupId,
    mostrar_na_barra: showInToolbar,
    ...restFields
  } = fields;
  void _unusedMidias;
  const { data, error, count } = await Promise.resolve(supabase
    .from("message_templates")
    // `media` comes from the CHECKED row, never from the body: the mime and size of
    // each image come from the upload that checked the bytes.
    .update({
      ...restFields,
      ...(groupId !== undefined ? { group_id: groupId } : {}),
      ...(showInToolbar !== undefined ? { show_in_toolbar: showInToolbar } : {}),
      ...(kept ? { media: kept } : {}),
      updated_at: new Date().toISOString(),
    }, { count: "exact" })
    .eq("id", id)
    .eq("organization_id", org.orgId)
    // Every writer of the list uses the same precondition, including the
    // legacy PATCH without expected snapshot. The raw value is JSONB, not an implicit object.
    .eq("media", JSON.stringify(currentMedia))
    .select(COLS)
    .maybeSingle()).catch(() => ({ data: null, error: { message: "write_failed" }, count: null }));
  if (error || (!data && count !== 0)) {
    return fail("internal_error", t("We couldn't confirm the save. Reload the page before trying again."), 500, { requestId });
  }
  if (!data) return fail("conflict", t("The media changed. Reload the page."), 409, { requestId });

  // Only after the row is saved, and it never brings the PATCH down: the operator's request
  // (remove the image) was already served, the log is what's missing for the cleanup.
  const deletable = removed.filter((path) => doesMediaBelongToTemplate(path, org.orgId, id));
  if (deletable.length) await deleteTemplateMedia(deletable, requestId);

  void audit({
    action: "template.updated",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "message_template",
    resourceId: data.id,
    requestId,
    metadata: { fields: Object.keys(fields), removidas: removed.length },
  });
  return ok(mapTemplateRow(data as unknown as TemplateDbRow), { requestId });
}

export async function DELETE(_req: NextRequest, { params }: RouteParams): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "message_templates" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { user, org } = authz;
  const { id } = await params;

  const supabase = await createClient();
  // .select() confirms the row existed AND was visible/deletable by RLS.
  const { data: deleted, error } = await supabase
    .from("message_templates")
    .delete()
    .eq("id", id)
    .eq("organization_id", org.orgId)
    .select("id, media")
    .maybeSingle();
  if (error) return fail("internal_error", "Error deleting template.", 500, { requestId });
  if (!deleted) return fail("not_found", t("Template not found."), 404, { requestId });

  const paths = (((deleted as { media: TemplateMedia[] | null }).media ?? []) as TemplateMedia[])
    .map((m) => m.storage_path)
    // The check is the same as the PATCH's: the read is by service role and the
    // deletion is irreversible, so only what belongs to THIS template leaves here.
    .filter((path) => doesMediaBelongToTemplate(path, org.orgId, id));
  await deleteTemplateMedia(paths, requestId);

  void audit({
    action: "template.deleted",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "message_template",
    resourceId: deleted.id,
    requestId,
    metadata: { midias: paths.length },
  });
  return noContent(requestId);
}
