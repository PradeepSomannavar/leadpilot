import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/ai/knowledge/sources/upload */

import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";
import { ok, fail } from "@/lib/api/wrappers";
import { readSizeLimitedBody } from "@/lib/api/corpo-com-teto";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { temChaveDeEmbedding } from "@/lib/ai/embeddings/chave";
import { traduzir } from "@/lib/i18n/dicionario";
import {
  BUCKET_DE_CONHECIMENTO,
  ErroDeExtracao,
  extrairTextoDoArquivo,
  resolverExtensao,
} from "@/lib/ai/rag/ingest/documento";

export const dynamic = "force-dynamic";

const MAX_SIZE = 20 * 1024 * 1024; // 20 MB

const nameSchema = z.string().trim().min(2).max(120);
const agentIdSchema = z.string().uuid();

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();

  const authz = await requireRole("manager", { requestId, resource: "ai_knowledge" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { user: authUser, org: activeOrg } = authz;

  // 1 MB of slack for the multipart envelope and the text fields.
  const body = await readSizeLimitedBody(req, MAX_SIZE + 1_048_576, {
    requestId,
    idioma: authz.user.idioma,
    acimaDoTeto: t("The file is larger than 20 MB."),
  });
  if (!body.ok) return body.response;

  let formData: FormData;
  try {
    formData = await body.corpo.formData();
  } catch {
    return fail("invalid_request", t("Failed to process the file upload."), 400, { requestId });
  }

  const fileEntry = formData.get("file");
  const agentIdRaw = formData.get("agent_id");
  const nameRaw = formData.get("name");

  if (!(fileEntry instanceof File)) {
    return fail("invalid_request", t("No file was sent."), 400, { requestId });
  }
  const file = fileEntry;

  const nameParsed = nameSchema.safeParse(nameRaw);
  if (!nameParsed.success) {
    return fail("validation_failed", t("Give the material a name (2 to 120 characters)."), 422, {
      requestId,
    });
  }
  const name = nameParsed.data;

  // `agent_id` became HISTORICAL in 0181 and turned optional: the material belongs to the
  // organization.
  let agentId: string | null = null;
  if (agentIdRaw !== null && String(agentIdRaw).length > 0) {
    const agentIdParsed = agentIdSchema.safeParse(agentIdRaw);
    if (!agentIdParsed.success) {
      return fail("validation_failed", t("The 'agent_id' field must be a valid UUID."), 422, { requestId });
    }
    const supabase = await createClient();
    const { data: agent, error: agentErr } = await supabase
      .from("ai_agents")
      .select("id")
      .eq("id", agentIdParsed.data)
      .eq("organization_id", activeOrg.orgId)
      .maybeSingle();
    if (agentErr) {
      console.error("[conhecimento-upload] validação do agente falhou:", agentErr.message);
      return fail("internal_error", "Error validating agent_id.", 500, { requestId });
    }
    if (!agent) {
      return fail("not_found", t("Assistant not found in this organization."), 404, { requestId });
    }
    agentId = agentIdParsed.data;
  }

  if (file.size > MAX_SIZE) {
    return fail("payload_too_large", "The file is larger than 20 MB.", 413, { requestId });
  }

  const ext = resolverExtensao(file.name, file.type);
  if (!ext) {
    const extBruta = file.name.split(".").pop()?.toLowerCase() ?? "";
    // Same instruction as `extrairTextoDoArquivo` — Excel has its own exit
    // path (export as CSV), the generic one doesn't teach that.
    if (extBruta === "xlsx" || extBruta === "xls") {
      return fail(
        "unsupported_media_type",
        t(
          'I can\'t read Excel files directly — in Excel, use "Save As" → "CSV UTF-8 (Comma delimited)" and send the CSV.',
        ),
        415,
        { requestId },
      );
    }
    return fail(
      "unsupported_media_type",
      t("I can't read this type of file. Send a PDF, Markdown (.md), CSV (.csv), or text (.txt) file."),
      415,
      { requestId },
    );
  }

  const admin = createAdminClient();
  const blobId = randomUUID();
  const blobPath = `${activeOrg.orgId}/${blobId}.${ext}`;
  const fileBuffer = Buffer.from(await file.arrayBuffer());

  // The MIME goes by the RESOLVED extension, not by what the browser sent.
  const MIME_BY_EXTENSION = {
    pdf: "application/pdf",
    md: "text/markdown",
    txt: "text/plain",
    csv: "text/csv",
  } as const;

  const { error: uploadErr } = await admin.storage
    .from(BUCKET_DE_CONHECIMENTO)
    .upload(blobPath, fileBuffer, { contentType: MIME_BY_EXTENSION[ext], upsert: false });

  if (uploadErr) {
    console.error("[conhecimento-upload] upload falhou:", uploadErr.message);
    return fail("internal_error", "Error storing the file.", 500, { requestId });
  }

  // Refuse the unreadable WHILE the person is looking at the screen. Finding it out only
  // when the worker runs would turn a fixable error into silence.
  try {
    await extrairTextoDoArquivo(blobPath, ext);
  } catch (err) {
    await admin.storage.from(BUCKET_DE_CONHECIMENTO).remove([blobPath]);
    if (err instanceof ErroDeExtracao) {
      // The answer carries only the key; the cause only survives in this log.
      if (err.detalhe) console.warn("[conhecimento-upload] extração recusada:", err.detalhe);
      return fail("unprocessable_entity", t(err.message), 422, { requestId });
    }
    console.error("[conhecimento-upload] extração falhou:", err);
    return fail("internal_error", "Error reading the file.", 500, { requestId });
  }

  const { data: ks, error: ksErr } = await admin
    .from("ai_knowledge_sources")
    .insert({
      organization_id: activeOrg.orgId,
      agent_id: agentId,
      source_type: "documento",
      name,
      status: "ready",
      is_active: true,
      ingested_at: new Date().toISOString(),
      source_metadata: {
        filename: file.name,
        blob_path: blobPath,
        ext,
        uploaded_by: authUser.id,
        mime_type: file.type,
        size_bytes: file.size,
      },
    })
    .select("id")
    .single();

  if (ksErr || !ks) {
    await admin.storage.from(BUCKET_DE_CONHECIMENTO).remove([blobPath]);
    if (ksErr?.code === "23505") {
      return fail(
        "knowledge_source_name_in_use",
        `There's already a material named "${name}". Choose another name.`,
        409,
        { requestId },
      );
    }
    console.error("[conhecimento-upload] insert falhou:", ksErr?.message);
    return fail("internal_error", "Error registering the material.", 500, { requestId });
  }

  const ksId = (ks as { id: string }).id;

  const { error: emitErr } = await admin.rpc("emit_event" as never, {
    p_event_type: "knowledge_source.updated",
    p_entity_kind: "ai_knowledge_source",
    p_entity_id: ksId,
    p_payload: { knowledge_source_id: ksId, agent_id: agentId, source_type: "documento" },
    p_organization_id: activeOrg.orgId,
  } as never);

  if (emitErr) {
    console.warn("[conhecimento-upload] emit_event falhou (não bloqueia):", emitErr.message);
  }

  // Same code as JSON creation: for the trail the question is "who put this
  // material in the library", not through which of the two doors it came in.
  void audit({
    action: "ai.knowledge_source_created",
    actorUserId: authUser.id,
    organizationId: activeOrg.orgId,
    resourceType: "ai_knowledge_source",
    resourceId: ksId,
    requestId,
    metadata: { source_type: "documento", ext, size_bytes: file.size },
  });

  const hasKey = await temChaveDeEmbedding(activeOrg.orgId);

  return ok(
    { id: ksId, blob_path: blobPath, indexacao_habilitada: hasKey },
    { status: 201, requestId },
  );
}
