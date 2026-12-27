/**
 * GET /api/v1/message-templates/exportar — the SHARED quick replies
 * of the active organization, as a file (issue #1995).
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { translate } from "@/lib/i18n/dicionario";
import { createClient } from "@/lib/supabase/server";
import {
  BLUEPRINT_ITEM_CAP,
  quickReplyBlueprint,
  fileName,
  type ExportableRow,
} from "@/lib/templates/blueprint";

export const dynamic = "force-dynamic";

/** `media` doesn't go into the file — it's here to COUNT what was left out. */
const COLUMNS = "title, body, shortcut, show_in_toolbar, media";

interface ExportRowDb {
  title: string;
  body: string;
  shortcut: string | null;
  show_in_toolbar: boolean | null;
  media: unknown;
}

function toExportableRow(row: ExportRowDb): ExportableRow {
  return {
    title: row.title,
    body: row.body,
    shortcut: row.shortcut,
    mostrar_na_barra: row.show_in_toolbar,
    midias: row.media,
  };
}

export async function GET(_req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  const authz = await requireRole("manager", {
    requestId,
    resource: "message_templates",
  });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("message_templates")
    .select(COLUMNS)
    .eq("organization_id", authz.org.orgId)
    // Only the shared ones — see the header.
    .is("owner_user_id", null)
    .order("sort_order", { ascending: true })
    .order("updated_at", { ascending: false })
    .order("id", { ascending: true })
    // One more than the ceiling: enough to know it overflowed, without reading the whole table.
    .limit(BLUEPRINT_ITEM_CAP + 1);

  if (error) {
    return fail("internal_error", t("Error exporting quick replies."), 500, { requestId });
  }

  const rows = ((data ?? []) as unknown as ExportRowDb[]).map(toExportableRow);
  // An empty file isn't a blueprint: whoever imports it would have nothing to apply, and the
  // screen would show "imported zero" as if it had worked.
  if (rows.length === 0) {
    return fail(
      "state_conflict",
      t("There are no shared quick replies to export."),
      409,
      { requestId },
    );
  }

  // Above the ceiling the import would refuse the file itself. Exporting this way would be
  // delivering a file no installation accepts — so the refusal happens here …
  if (rows.length > BLUEPRINT_ITEM_CAP) {
    return fail(
      "state_conflict",
      t(
        "The blueprint carries up to 200 shared quick replies, and this organization has more than that. Nothing was exported.",
      ),
      409,
      { requestId, details: { teto: BLUEPRINT_ITEM_CAP } },
    );
  }

  const { blueprint, midiasNaoExportadas: unexportedMedia } = quickReplyBlueprint(rows);

  await audit({
    action: "template.exported",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "message_template",
    resourceId: null,
    requestId,
    metadata: {
      // HOW MANY and HOW MANY WITH MEDIA — never title or body: the export audit
      // exists to prove what left, not to store the sales script.
      total: blueprint.itens.length,
      midias_nao_exportadas: unexportedMedia,
      versao: blueprint.versao,
      tipo: blueprint.tipo,
    },
  });

  return new Response(JSON.stringify(blueprint, null, 2), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${fileName()}"`,
      "Cache-Control": "no-store",
      "X-Request-Id": requestId,
      // What the file left behind, readable by whoever integrates without opening the
      // body: media doesn't travel (the path belongs to the source organization).
      ...(unexportedMedia > 0
        ? { "X-Blueprint-Midias-Nao-Exportadas": String(unexportedMedia) }
        : {}),
    },
  });
}
