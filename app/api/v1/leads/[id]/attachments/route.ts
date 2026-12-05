import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { requireSupportWrite } from "@/lib/impersonate/support";
import { fail, ok } from "@/lib/api/wrappers";
import { readSizeLimitedBody } from "@/lib/api/corpo-com-teto";
import { requireRole } from "@/lib/auth/require-role";
import { audit } from "@/lib/audit";
import { pipelineSettings } from "@/lib/leads/campos-exigidos";
import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import { pipelineFields, fieldScope } from "@/lib/leads/campos-do-funil";
import { customFieldSchema } from "@/lib/schemas/settings";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { translate } from "@/lib/i18n/dicionario";
import { logger } from "@/lib/logger";
import { isLeadAttachmentPathOwnedBy } from "@/lib/messaging/media/upload-validation";

export const dynamic = "force-dynamic";

const BUCKET = "internal-media";
const MAX_BYTES = 50 * 1024 * 1024; // 50 MB

const ALLOWED_MIMES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/jpg",
]);

interface RouteCtx {
  params: Promise<{ id: string }>;
}

export interface LeadAttachment {
  id: string;
  name: string;
  path: string;
  size: number;
  type: string;
  url: string;
  created_at?: string;
  uploaded_at?: string;
}

// The SAME key rule the pipeline accepts when registering the field: the key goes
// into the object's Storage path.
const PostSchema = z.object({
  field_key: customFieldSchema.shape.key,
});

const DeleteSchema = z.object({
  field_key: z.string().trim().min(1, "field_key is required."),
  attachment_id: z.string().uuid("invalid attachment_id."),
});

function sanitizeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, "_");
}

function serializeAttachment(row: {
  id: string;
  file_name: string;
  storage_path: string;
  file_size: number | string;
  mime_type: string;
  created_at: string;
}, leadId: string): LeadAttachment {
  return {
    id: row.id,
    name: row.file_name,
    path: row.storage_path,
    size: Number(row.file_size) || 0,
    type: row.mime_type,
    url: `/api/v1/leads/${leadId}/attachments/${row.id}/media`,
    created_at: row.created_at,
    uploaded_at: row.created_at,
  };
}

export async function GET(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const requestId = randomUUID();
    // READING the attachment is reading the deal (#3431): whoever can see the lead can see its
    // document — including `viewer`.
  const authz = await requireRole("viewer", { requestId, resource: "crm_leads" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { id: leadId } = await ctx.params;
  const orgId = authz.org.orgId;

  const url = new URL(req.url);
  const fieldKey = url.searchParams.get("field_key");

  const supabase = await createClient();

    // Checks that the lead exists and is owned by the caller.
  const { data: lead, error: leadErr } = await supabase
    .from("crm_leads")
    .select("id")
    .eq("id", leadId)
    .eq("organization_id", orgId)
    .maybeSingle();

  if (leadErr || !lead) {
    return fail("not_found", t("Lead not found."), 404, { requestId });
  }

  let query = supabase
    .from("crm_lead_attachments")
    .select("id, file_name, storage_path, file_size, mime_type, created_at")
    .eq("lead_id", leadId)
    .eq("organization_id", orgId)
    .order("created_at", { ascending: true });

  if (fieldKey) {
    query = query.eq("field_key", fieldKey);
  }

  const { data: rows, error: rowsErr } = await query;
  if (rowsErr) {
    logger.error("[leads/attachments] erro ao listar anexos", { error: rowsErr.message, requestId });
    return fail("internal_error", t("Failed to fetch attachments."), 500, { requestId });
  }

  const files = (rows ?? []).map((r) => serializeAttachment(r, leadId));
  return ok({ files }, { requestId });
}

export async function POST(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "crm_leads" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { id: leadId } = await ctx.params;
  const orgId = authz.org.orgId;

    // 1 MB of slack for the multipart envelope; file.size below checks the attachment.
  const body = await readSizeLimitedBody(req, MAX_BYTES + 1_048_576, {
    requestId,
    idioma: authz.user.idioma,
    acimaDoTeto: t("The file exceeds the 50 MB limit."),
  });
  if (!body.ok) return body.response;
  const form = await body.corpo.formData().catch(() => null);
  if (!form) {
    return fail("validation_failed", t("Invalid multipart request."), 400, { requestId });
  }

  const file = form.get("file");
  const rawFieldKey = form.get("field_key");

  const parsed = PostSchema.safeParse({ field_key: rawFieldKey });
  if (!parsed.success) {
    return fail("validation_failed", parsed.error.issues[0]?.message ?? t("Invalid parameter."), 422, {
      requestId,
    });
  }

  const { field_key: fieldKey } = parsed.data;

  if (!(file instanceof File)) {
    return fail("validation_failed", t("File not provided."), 422, { requestId });
  }

  if (file.size > MAX_BYTES) {
    return fail("payload_too_large", t("The file exceeds the 50 MB limit."), 413, { requestId });
  }

  if (!ALLOWED_MIMES.has(file.type.toLowerCase())) {
    return fail("unsupported_media_type", t("Invalid format. Upload a PDF or image (PNG, JPG, WebP)."), 415, {
      requestId,
      details: { mime: file.type },
    });
  }

  const supabase = await createClient();
  const { data: lead, error: leadErr } = await supabase
    .from("crm_leads")
    .select("id, pipeline_id")
    .eq("id", leadId)
    .eq("organization_id", orgId)
    .maybeSingle();

  if (leadErr || !lead) {
    return fail("not_found", t("Lead not found."), 404, { requestId });
  }

    // Attach only to a `file` field of the DEAL declared by this lead's pipeline.
  const settings = await pipelineSettings(supabase, lead.pipeline_id);
  const field = pipelineFields(settings as Record<string, unknown> | null).find(
    (c) => c.key === fieldKey,
  );
  if (!field || field.type !== "file" || fieldScope(field) !== "negocio") {
    return fail("validation_failed", t("This pipeline doesn't have a file field with that key."), 422, {
      requestId,
    });
  }

  const safeName = sanitizeFileName(file.name);
  const attachmentId = randomUUID();
  const ext = safeName.includes(".") ? safeName.split(".").pop() : "bin";
    // `lead.id` (from the database), not the URL parameter: the database checks the path
    // against `lead_id::text`, always lowercase.
  const storagePath = `${orgId}/leads/${lead.id}/${fieldKey}/${attachmentId}.${ext}`;

  const bytes = new Uint8Array(await file.arrayBuffer());
  const admin = createAdminClient();

  const { error: uploadError } = await admin.storage
    .from(BUCKET)
    .upload(storagePath, bytes, { contentType: file.type, upsert: false });

  if (uploadError) {
    logger.error("[leads/attachments] upload falhou", { detalhe: uploadError.message, requestId });
    return fail("internal_error", t("Failed to save the file to storage."), 500, { requestId });
  }

    // Writes to the crm_lead_attachments table.
  const { data: inserted, error: insertError } = await supabase
    .from("crm_lead_attachments")
    .insert({
      id: attachmentId,
      organization_id: orgId,
      lead_id: leadId,
      field_key: fieldKey,
      file_name: file.name,
      file_size: file.size,
      mime_type: file.type,
      storage_path: storagePath,
      created_by: authz.user.id,
    })
    .select("id, file_name, storage_path, file_size, mime_type, created_at")
    .single();

  if (insertError || !inserted) {
    logger.error("[leads/attachments] insert falhou", { detalhe: insertError?.message, requestId });
        // Tries to clean up the uploaded file so it doesn't leave Storage junk.
    await admin.storage.from(BUCKET).remove([storagePath]).catch(() => null);
    return fail("internal_error", t("Failed to record the attachment in the database."), 500, { requestId });
  }

  await audit({
    action: "lead.attachment_uploaded",
    resourceType: "crm_leads",
    resourceId: leadId,
    metadata: {
      attachment_id: attachmentId,
      field_key: fieldKey,
      file_name: file.name,
      file_size: file.size,
      mime_type: file.type,
    },
    requestId,
  });

    // The TIMELINE (#3316): without it, the document exists on the card and disappears from the
    // deal history — someone opening the card a week later won't see when the …
  void emitLeadActivity(supabase, {
    organizationId: orgId,
    leadId,
    type: "document_attached",
    sourceModule: "leads/attachments",
    sourceId: attachmentId,
    actor: { type: "user", id: authz.user.id },
    reason: `Document attached to the ${field.label ?? fieldKey} field`,
    payload: { field_key: fieldKey, file_name: file.name, mime_type: file.type },
  }).catch(() => null);

  const attachment = serializeAttachment(inserted, leadId);

    // Looks up every file for this field to return the updated list.
  const { data: allRows } = await supabase
    .from("crm_lead_attachments")
    .select("id, file_name, storage_path, file_size, mime_type, created_at")
    .eq("lead_id", leadId)
    .eq("organization_id", orgId)
    .eq("field_key", fieldKey)
    .order("created_at", { ascending: true });

  const files = (allRows ?? []).map((r) => serializeAttachment(r, leadId));
  return ok({ attachment, files }, { status: 201, requestId });
}

export async function DELETE(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "crm_leads" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { id: leadId } = await ctx.params;
  const orgId = authz.org.orgId;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return fail("invalid_request", t("Invalid JSON body."), 400, { requestId });
  }

  const parsed = DeleteSchema.safeParse(body);
  if (!parsed.success) {
    return fail("validation_failed", parsed.error.issues[0]?.message ?? t("Invalid parameters."), 422, {
      requestId,
    });
  }

  const { field_key: fieldKey, attachment_id: attachmentId } = parsed.data;

  const supabase = await createClient();

    // Same gate as GET/POST/media: the deal must be visible to whoever asks.
  const { data: lead, error: leadErr } = await supabase
    .from("crm_leads")
    .select("id")
    .eq("id", leadId)
    .eq("organization_id", orgId)
    .maybeSingle();

  if (leadErr || !lead) {
    return fail("not_found", t("Lead not found."), 404, { requestId });
  }

    // Looks up the existing attachment.
  const { data: attachment, error: readErr } = await supabase
    .from("crm_lead_attachments")
    .select("id, storage_path, file_name")
    .eq("id", attachmentId)
    .eq("lead_id", leadId)
    .eq("organization_id", orgId)
    .maybeSingle();

  if (readErr || !attachment) {
    return fail("not_found", t("Attachment not found."), 404, { requestId });
  }
    // File removal uses the admin client: only under this deal's prefix.
  if (attachment.storage_path && !isLeadAttachmentPathOwnedBy(attachment.storage_path, orgId, lead.id)) {
    logger.warn("[leads/attachments] caminho fora do negócio; nada removido", { attachmentId, requestId });
    return fail("not_found", t("Attachment not found."), 404, { requestId });
  }

    // Removes from Storage.
  const admin = createAdminClient();
  if (attachment.storage_path) {
    await admin.storage.from(BUCKET).remove([attachment.storage_path]).catch((e) => {
      logger.warn("[leads/attachments] falha ao apagar do storage", { path: attachment.storage_path, erro: e?.message });
    });
  }

    // Removes from the database.
  const { error: deleteError } = await supabase
    .from("crm_lead_attachments")
    .delete()
    .eq("id", attachmentId)
    .eq("lead_id", leadId)
    .eq("organization_id", orgId);

  if (deleteError) {
    logger.error("[leads/attachments] delete falhou", { detalhe: deleteError.message, requestId });
    return fail("internal_error", t("Failed to remove attachment."), 500, { requestId });
  }

  await audit({
    action: "lead.attachment_deleted",
    resourceType: "crm_leads",
    resourceId: leadId,
    metadata: {
      attachment_id: attachmentId,
      field_key: fieldKey,
      file_name: attachment.file_name,
    },
    requestId,
  });

    // Returns the remaining list.
  const { data: remainingRows } = await supabase
    .from("crm_lead_attachments")
    .select("id, file_name, storage_path, file_size, mime_type, created_at")
    .eq("lead_id", leadId)
    .eq("organization_id", orgId)
    .eq("field_key", fieldKey)
    .order("created_at", { ascending: true });

  const files = (remainingRows ?? []).map((r) => serializeAttachment(r, leadId));
  return ok({ files }, { requestId });
}
