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
async function enfileirarMidiaNaFila(
  admin: ReturnType<typeof createAdminClient>,
  alvo: { organizationId: string; requestId: string; bucket: string; objectPath: string },
): Promise<void> {
  const { error } = await admin.from("storage_redaction_queue").upsert(
    {
      organization_id: alvo.organizationId,
      request_id: alvo.requestId,
      bucket: alvo.bucket,
      object_path: alvo.objectPath,
      status: "pending",
      attempts: 0,
      processed_at: null,
      error_message: null,
    },
    { onConflict: "bucket,object_path" },
  );

  // Falha FECHADA: sem linha na fila, zerar o ponteiro tornaria o arquivo
  // inalcançável — dado anonimizado, auditoria afirmando que a redação ocorreu …
  if (error) {
    throw new Error(
      `[lgpd-redact-cascade] media not enqueued (${alvo.bucket}/${alvo.objectPath}): ${error.message}`,
    );
  }
}

export async function cascadeRedactContact(args: CascadeArgs): Promise<CascadeResult> {
  const admin = createAdminClient();

  // FOTO DE PERFIL — enfileirada ANTES da cascata, e a ordem importa.
  const { data: contatoAvatar } = await admin
    .from("contacts")
    .select("avatar_storage_path")
    .eq("id", args.contactId)
    .eq("organization_id", args.organizationId)
    .maybeSingle();

  const avatarPath = (contatoAvatar as { avatar_storage_path?: string | null } | null)
    ?.avatar_storage_path;

  if (avatarPath) {
    // `upsert` que REABRE a linha, e não `insert` cru. A mídia de mensagem tem
    // caminho único por arquivo, então lá um conflito nunca acontece;
    if (avatarPath === `${args.organizationId}/avatars/${args.contactId}.jpg`) {
      await enfileirarMidiaNaFila(admin, {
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

  // MÍDIA DA NOTA INTERNA (#1863, F3) — ANTES da RPC, na mesma ordem do avatar.
  const { data: conversasDoContato, error: conversasErro } = await admin
    .from("conversations")
    .select("id")
    .eq("organization_id", args.organizationId)
    .eq("contact_id", args.contactId);
  if (conversasErro) {
    throw new Error(`[lgpd-redact-cascade] contact's conversations not read: ${conversasErro.message}`);
  }
  const idsDasConversas = (conversasDoContato ?? []).map((linha) => linha.id);
  if (idsDasConversas.length > 0) {
    const { data: notasComMidia, error: notasErro } = await admin
      .from("conversation_notes")
      .select("id, media_storage_path")
      .eq("organization_id", args.organizationId)
      .in("conversation_id", idsDasConversas)
      .not("media_storage_path", "is", null);
    if (notasErro) {
      throw new Error(`[lgpd-redact-cascade] conversation notes not read: ${notasErro.message}`);
    }
    for (const nota of notasComMidia ?? []) {
      const caminho = nota.media_storage_path;
      if (!caminho || !isMediaPathInOrganization(caminho, args.organizationId)) continue;
      await enfileirarMidiaNaFila(admin, {
        organizationId: args.organizationId,
        requestId: args.requestId,
        bucket: "internal-media",
        objectPath: caminho,
      });
    }
  }

  // ANEXOS DE NEGÓCIOS / LEADS (crm_lead_attachments) — LGPD
  const { data: leadsDoContato, error: leadsErro } = await admin
    .from("crm_leads")
    .select("id")
    .eq("organization_id", args.organizationId)
    .eq("contact_id", args.contactId);
  if (leadsErro) {
    throw new Error(`[lgpd-redact-cascade] contact's leads not read: ${leadsErro.message}`);
  }
  // Só no negócio de que o contato é o titular: o negócio só ligado pela
  // `crm_lead_links` tem outro titular e mantém os anexos, como no passo 5a da RPC.
  const idsDosLeads = (leadsDoContato ?? []).map((l) => l.id);
  if (idsDosLeads.length > 0) {
    const { data: anexosDosLeads, error: anexosErro } = await admin
      .from("crm_lead_attachments")
      .select("id, lead_id, storage_path")
      .eq("organization_id", args.organizationId)
      .in("lead_id", idsDosLeads);
    if (anexosErro) {
      throw new Error(`[lgpd-redact-cascade] leads' attachments not read: ${anexosErro.message}`);
    }
    for (const anexo of anexosDosLeads ?? []) {
      if (!anexo.storage_path) continue;
      // Só o que mora sob o prefixo do negócio.
      if (!isLeadAttachmentPathOwnedBy(anexo.storage_path, args.organizationId, anexo.lead_id)) {
        logger.warn("[lgpd-redact-cascade] anexo com caminho fora do negócio; não enfileirado", {
          attachmentId: anexo.id,
          requestId: args.requestId,
        });
        continue;
      }
      await enfileirarMidiaNaFila(admin, {
        organizationId: args.organizationId,
        requestId: args.requestId,
        bucket: "internal-media",
        objectPath: anexo.storage_path,
      });
    }
    const { error: apagarErro } = await admin
      .from("crm_lead_attachments")
      .delete()
      .eq("organization_id", args.organizationId)
      .in("lead_id", idsDosLeads);
    if (apagarErro) {
      throw new Error(`[lgpd-redact-cascade] leads' attachments not deleted: ${apagarErro.message}`);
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
