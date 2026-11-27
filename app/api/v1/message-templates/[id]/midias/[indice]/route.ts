/**
 * GET /api/v1/message-templates/:id/midias/:indice — returns THE BYTES of a
 * template image (#2526).
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { comIdDaRequisicao, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  BUCKET_DAS_MIDIAS,
  mimeDaMidia,
  midiaPertenceAoTemplate,
  type MidiaDeTemplate,
} from "@/lib/templates/midias";

export const dynamic = "force-dynamic";

interface RouteParams {
  params: Promise<{ id: string; indice: string }>;
}

export async function GET(_req: NextRequest, { params }: RouteParams): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "message_templates" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { org } = authz;
  const { id, indice: index } = await params;

  const position = Number(index);
  if (!Number.isInteger(position) || position < 0) {
    return fail("not_found", t("Image not found."), 404, { requestId });
  }

  const supabase = await createClient();
  const { data: row, error: readError } = await supabase
    .from("message_templates")
    .select("midias")
    .eq("id", id)
    .eq("organization_id", org.orgId)
    .maybeSingle();
  if (readError) {
    return fail("internal_error", "Error reading the image.", 500, { requestId });
  }
  if (!row) return fail("not_found", t("Image not found."), 404, { requestId });

  const mediaList = ((row as { midias: MidiaDeTemplate[] | null }).midias ?? []) as MidiaDeTemplate[];
  const media = mediaList[position] as MidiaDeTemplate | undefined;
  if (!media || !midiaPertenceAoTemplate(media.storage_path, org.orgId, id)) {
    return fail("not_found", t("Image not found."), 404, { requestId });
  }

  const { data: object, error: downloadError } = await createAdminClient()
    .storage.from(BUCKET_DAS_MIDIAS)
    .download(media.storage_path);
  if (downloadError || !object) {
    return fail("not_found", t("Image not found."), 404, { requestId });
  }

  const body = await object.arrayBuffer();
  return comIdDaRequisicao(new Response(body, {
    status: 200,
    headers: {
      "Content-Type": mimeDaMidia(media.storage_path),
      "Content-Length": String(body.byteLength),
      // `no-store`: the URL is the POSITION in the list, and the position changes from image
      // to image when the operator swaps or removes one.
      "Cache-Control": "private, no-store",
    },
  }), requestId);
}
