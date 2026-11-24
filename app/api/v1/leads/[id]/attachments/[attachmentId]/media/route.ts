/**
  * GET /api/v1/leads/[id]/attachments/[attachmentId]/media — authenticated access to the
  * media attached to the deal / lead.
 */
import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

import { comIdDaRequisicao, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { logger } from "@/lib/logger";
import { isLeadAttachmentPathOwnedBy } from "@/lib/messaging/media/upload-validation";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const SIGNED_URL_TTL_S = 60;
const BUCKET = "internal-media";

interface RouteCtx {
  params: Promise<{ id: string; attachmentId: string }>;
}

export async function GET(_req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const requestId = randomUUID();
    // Reading the attachment is READING the deal (#3431): the `viewer` who can already see the deal opens the
    // file. Writing remains `agent`, in the list route (POST/DELETE).
  const authz = await requireRole("viewer", { requestId, resource: "crm_leads" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { org } = authz;
  const { id: leadId, attachmentId } = await ctx.params;

  const supabase = await createClient();

    // Ensures the lead exists and belongs to the session organization.
  const { data: lead, error: leadErr } = await supabase
    .from("crm_leads")
    .select("id")
    .eq("id", leadId)
    .eq("organization_id", org.orgId)
    .maybeSingle();

  if (leadErr) return fail("internal_error", t("Error fetching the deal."), 500, { requestId });
  if (!lead) return fail("not_found", t("Deal not found."), 404, { requestId });

    // Looks up the attachment in the crm_lead_attachments table.
  const { data: attachment, error: attachmentError } = await supabase
    .from("crm_lead_attachments")
    .select("id, storage_path")
    .eq("id", attachmentId)
    .eq("lead_id", leadId)
    .eq("organization_id", org.orgId)
    .maybeSingle();

  if (attachmentError) return fail("internal_error", t("Error fetching the attachment."), 500, { requestId });
  if (!attachment || !attachment.storage_path) {
    return fail("not_found", t("Attachment not found."), 404, { requestId });
  }
    // The link uses the admin client: it only signs what lives under this deal's prefix.
  if (!isLeadAttachmentPathOwnedBy(attachment.storage_path, org.orgId, lead.id)) {
    logger.warn("[leads/attachments] caminho fora do negócio; link não assinado", { attachmentId, requestId });
    return fail("not_found", t("Attachment not found."), 404, { requestId });
  }

  const admin = createAdminClient();
  const { data: signed, error: signErr } = await admin.storage
    .from(BUCKET)
    .createSignedUrl(attachment.storage_path, SIGNED_URL_TTL_S);

  if (signErr || !signed?.signedUrl) {
    return fail("internal_error", t("Error generating the file link."), 500, { requestId });
  }

  const response = comIdDaRequisicao(NextResponse.redirect(signed.signedUrl, 302), requestId);
  response.headers.set("X-Request-Id", requestId);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
