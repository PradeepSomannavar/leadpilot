/**
 * LGPD redact cascade — invokes the SECURITY DEFINER RPC
 * `fn_lgpd_cascade_redact_contact` that performs the full anonymisation in …
 */

import { logger } from "@/lib/logger";
import { isLeadAttachmentPathOwnedBy, isMediaPathInOrganization } from "@/lib/messaging/media/upload-validation";
import { createAdminClient } from "@/lib/supabase/admin";

export interface CascadeResult {
  alreadyAnonymized: boolean;
  counts: Record<string, number>;
  mediaPaths: string[];
}

interface RpcResult {
  already_anonymized: boolean;
  counts?: Record<string, number>;
  media_paths?: string[];
}

export interface CascadeArgs {
  organizationId: string;
  contactId: string;
  requestId: string;
}

/** Enfileira um arquivo para remoção assíncrona em `storage_redaction_queue`. */
async function enqueueMediaInQueue(
  admin: ReturnType<typeof createAdminClient>,
  target: { organizationId: string; requestId: string; bucket: string; objectPath: string },
): Promise<void> {
  const { error } = await admin.from("storage_redaction_queue").upsert(
    {
      organization_id: target.organizationId,
      request_id: target.requestId,
      bucket: target.bucket,
      object_path: target.objectPath,
      status: "pending",
      attempts: 0,
      processed_at: null,
      error_message: null,
    },
    { onConflict: "bucket,object_path" },
  );



  if (error) {
    throw new Error(
      `[lgpd-redact-cascade] media not enqueued (${target.bucket}/${target.objectPath}): ${error.message}`,
    );
  }
}

export async function cascadeRedactContact(args: CascadeArgs): Promise<CascadeResult> {
  const admin = createAdminClient();


  const { data: contactAvatar } = await admin
    .from("contacts")
    .select("avatar_storage_path")
    .eq("id", args.contactId)
    .eq("organization_id", args.organizationId)
    .maybeSingle();

  const avatarPath = (contactAvatar as { avatar_storage_path?: string | null } | null)
    ?.avatar_storage_path;

  if (avatarPath) {


    if (avatarPath === `${args.organizationId}/avatars/${args.contactId}.jpg`) {
      await enqueueMediaInQueue(admin, {
        organizationId: args.organizationId,
        requestId: args.requestId,
        bucket: "whatsapp-media",
        objectPath: avatarPath,
      });
    }

    await admin
      .from("contacts")
      .update({ avatar_storage_path: null, avatar_updated_at: new Date().toISOString() })
      .eq("id", args.contactId)
      .eq("organization_id", args.organizationId);
  }


  const { data: conversationsOfContact, error: conversationsError } = await admin
    .from("conversations")
    .select("id")
    .eq("organization_id", args.organizationId)
    .eq("contact_id", args.contactId);
  if (conversationsError) {
    throw new Error(`[lgpd-redact-cascade] contact's conversations not read: ${conversationsError.message}`);
  }
  const idsOfConversations = (conversationsOfContact ?? []).map((row) => row.id);
  if (idsOfConversations.length > 0) {
    const { data: notesWithMedia, error: notesError } = await admin
      .from("conversation_notes")
      .select("id, media_storage_path")
      .eq("organization_id", args.organizationId)
      .in("conversation_id", idsOfConversations)
      .not("media_storage_path", "is", null);
    if (notesError) {
      throw new Error(`[lgpd-redact-cascade] conversation notes not read: ${notesError.message}`);
    }
    for (const note of notesWithMedia ?? []) {
      const path = note.media_storage_path;
      if (!path || !isMediaPathInOrganization(path, args.organizationId)) continue;
      await enqueueMediaInQueue(admin, {
        organizationId: args.organizationId,
        requestId: args.requestId,
        bucket: "internal-media",
        objectPath: path,
      });
    }
  }


  const { data: leadsOfContact, error: leadsError } = await admin
    .from("crm_leads")
    .select("id")
    .eq("organization_id", args.organizationId)
    .eq("contact_id", args.contactId);
  if (leadsError) {
    throw new Error(`[lgpd-redact-cascade] contact's leads not read: ${leadsError.message}`);
  }


  const idsOfLeads = (leadsOfContact ?? []).map((l) => l.id);
  if (idsOfLeads.length > 0) {
    const { data: attachmentsOfLeads, error: attachmentsError } = await admin
      .from("crm_lead_attachments")
      .select("id, lead_id, storage_path")
      .eq("organization_id", args.organizationId)
      .in("lead_id", idsOfLeads);
    if (attachmentsError) {
      throw new Error(`[lgpd-redact-cascade] leads' attachments not read: ${attachmentsError.message}`);
    }
    for (const attachment of attachmentsOfLeads ?? []) {
      if (!attachment.storage_path) continue;

      if (!isLeadAttachmentPathOwnedBy(attachment.storage_path, args.organizationId, attachment.lead_id)) {
        logger.warn("[lgpd-redact-cascade] anexo com caminho fora do negócio; não enfileirado", {
          attachmentId: attachment.id,
          requestId: args.requestId,
        });
        continue;
      }
      await enqueueMediaInQueue(admin, {
        organizationId: args.organizationId,
        requestId: args.requestId,
        bucket: "internal-media",
        objectPath: attachment.storage_path,
      });
    }
    const { error: deleteError } = await admin
      .from("crm_lead_attachments")
      .delete()
      .eq("organization_id", args.organizationId)
      .in("lead_id", idsOfLeads);
    if (deleteError) {
      throw new Error(`[lgpd-redact-cascade] leads' attachments not deleted: ${deleteError.message}`);
    }
  }

  const { data, error } = await admin.rpc("fn_lgpd_cascade_redact_contact" as never, {
    p_organization_id: args.organizationId,
    p_contact_id: args.contactId,
    p_request_id: args.requestId,
  } as never);

  if (error) {
    throw new Error(`[lgpd-redact-cascade] rpc failed: ${error.message}`);
  }

  const result = (data ?? {}) as RpcResult;
  return {
    alreadyAnonymized: result.already_anonymized === true,
    counts: result.counts ?? {},
    mediaPaths: result.media_paths ?? [],
  };
}
