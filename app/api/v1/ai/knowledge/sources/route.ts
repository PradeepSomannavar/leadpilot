import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET  /api/v1/ai/knowledge/sources — the organization's materials
 * POST /api/v1/ai/knowledge/sources — registers a material
 */

import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { loadAuthUser } from "@/lib/auth/server";
import { apiActiveOrganization, requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { parseFaqMarkdown } from "@/lib/ai/rag/ingest/faq";
import { temChaveDeEmbedding } from "@/lib/ai/embeddings/chave";
import {
  aceitaTextoColado,
  canonizarTipoDeFonte,
  ePerguntaEResposta,
  rotuloDoTipo,
} from "@/lib/ai/rag/tipos-de-fonte";
import { BUCKET_DE_CONHECIMENTO } from "@/lib/ai/rag/ingest/documento";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

// Zod

const faqItemSchema = z.object({
  question: z.string().min(1),
  answer: z.string().min(1),
  tags: z.array(z.string()).optional().default([]),
  locale: z.string().optional().default("pt-BR"),
});

/** The kind arrives as free text and is CANONIZED at the edge. */
const createSourceSchema = z.object({
  /** Optional since 0181: the material belongs to the organization. */
  agent_id: z.string().uuid().optional(),
  source_type: z.string().min(1),
  name: z.string().trim().min(2).max(120),
  items: z.array(faqItemSchema).optional(),
  markdown_blob: z.string().optional(),
  source_metadata: z.record(z.string(), z.unknown()).optional().default({}),
});

const SELECT_COLUMNS =
  "id, agent_id, organization_id, source_type, name, status, last_index_status, " +
  "last_index_error, last_indexed_at, chunks_count, is_active, source_metadata, " +
  "active_kb_version_id, ingested_at, created_at, updated_at";

// GET

export async function GET(_req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  const authUser = await loadAuthUser();
  if (!authUser) {
    return fail("unauthenticated", "Auth required.", 401, { requestId });
  }
  const active = await apiActiveOrganization(authUser, requestId);
  if (!active.ok) return active.response;
  const activeOrg = active.org;
  if (!activeOrg) {
    return fail("forbidden", "No active organization.", 403, { requestId });
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("ai_knowledge_sources")
    .select(SELECT_COLUMNS)
    .eq("organization_id", activeOrg.orgId)
    .order("created_at", { ascending: false });

  if (error) {
    console.error("[ai-knowledge-sources] GET falhou:", error.message);
    return fail("internal_error", "Error listing the materials.", 500, { requestId });
  }

  // `ok()` already wraps in `{ data }`. With `{ data: data ?? [] }` the body came out
  // `{ data: { data: [...] } }` and the hook did `.filter` over the envelope.
  return ok(data ?? [], { requestId });
}

// POST

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();

  const authz = await requireRole("manager", { requestId, resource: "ai_knowledge" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { org: activeOrg } = authz;

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return fail("invalid_request", t("Invalid JSON body."), 400, { requestId });
  }

  const parsed = createSourceSchema.safeParse(rawBody);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid fields."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }

  const input = parsed.data;
  const kind = canonizarTipoDeFonte(input.source_type);
  if (kind === null) {
    return fail(
      "validation_failed",
      `Tipo de material desconhecido: "${input.source_type}". Use faq, documento, conversas ou catalogo.`,
      422,
      { requestId },
    );
  }

  // Content sent for a kind this route doesn't ingest used to be ACCEPTED and
  // dropped in silence:
  const hasContent =
    (input.items?.length ?? 0) > 0 || (input.markdown_blob?.trim().length ?? 0) > 0;
  if (hasContent && !aceitaTextoColado(kind)) {
    return fail(
      "unprocessable_entity",
      `${rotuloDoTipo(kind).toLowerCase()} material doesn't accept pasted content — it's filled automatically.`,
      422,
      { requestId },
    );
  }

  const supabase = await createClient();

  // `agent_id` is HISTORICAL. It stays validated — sending the id of an agent from
  // another organization has to hurt — but it no longer decides who reads the material.
  if (input.agent_id) {
    const { data: agent, error: agentError } = await supabase
      .from("ai_agents")
      .select("id")
      .eq("id", input.agent_id)
      .eq("organization_id", activeOrg.orgId)
      .maybeSingle();

    if (agentError) {
      console.error("[ai-knowledge-sources] validação do agente falhou:", agentError.message);
      return fail("internal_error", "Error validating agent_id.", 500, { requestId });
    }
    if (!agent) {
      return fail("not_found", t("Assistant not found in this organization."), 404, { requestId });
    }
  }

  let faqItems: Array<{ question: string; answer: string; tags: string[]; locale: string }> = [];

  if (ePerguntaEResposta(kind)) {
    if (input.items && input.items.length > 0) {
      faqItems = input.items.map((item) => ({
        question: item.question,
        answer: item.answer,
        tags: item.tags,
        locale: item.locale,
      }));
    } else if (input.markdown_blob) {
      faqItems = parseFaqMarkdown(input.markdown_blob);
      if (faqItems.length === 0) {
        return fail(
          "invalid_request",
          t("I didn't find any question/answer pair in the text. Use a ## Question: line and a ## Answer: line per item."),
          400,
          { requestId },
        );
      }
    } else {
      return fail("invalid_request", t("Paste the material's content before creating it."), 400, {
        requestId,
      });
    }
  } else if (kind === "documento" && !input.markdown_blob?.trim()) {
    return fail(
      "invalid_request",
      "Paste the document's text, or upload the file at /api/v1/ai/knowledge/sources/upload.",
      400,
      { requestId },
    );
  }

  const admin = createAdminClient();

  // PASTED DOCUMENT TEXT BECOMES A FILE.
  let metadata: Record<string, unknown> = { ...(input.source_metadata ?? {}) };
  if (kind === "documento" && input.markdown_blob) {
    const blobPath = `${activeOrg.orgId}/${randomUUID()}.md`;
    const { error: uploadError } = await admin.storage
      .from(BUCKET_DE_CONHECIMENTO)
      .upload(blobPath, Buffer.from(input.markdown_blob, "utf8"), {
        contentType: "text/markdown",
        upsert: false,
      });
    if (uploadError) {
      console.error("[ai-knowledge-sources] guardar o texto falhou:", uploadError.message);
      return fail("internal_error", t("Error saving the material's content."), 500, { requestId });
    }
    metadata = { ...metadata, blob_path: blobPath, ext: "md", origem: "texto_colado" };
  }

  const { data: ks, error: sourceError } = await admin
    .from("ai_knowledge_sources")
    .insert({
      organization_id: activeOrg.orgId,
      agent_id: input.agent_id ?? null,
      source_type: kind,
      name: input.name,
      status: "ready",
      is_active: true,
      source_metadata: metadata,
      ingested_at: new Date().toISOString(),
    })
    .select("id")
    .single();

  if (sourceError || !ks) {
    // `ai_knowledge_sources_nome_unico_por_org`: two active materials can't
    // share a name — it's how the person tells them apart on the screen and in the …
    if (sourceError?.code === "23505") {
      return fail(
        "knowledge_source_name_in_use",
        `There's already a material named "${input.name}". Choose another name.`,
        409,
        { requestId },
      );
    }
    console.error("[ai-knowledge-sources] insert falhou:", sourceError?.message);
    return fail("internal_error", "Error creating the material.", 500, { requestId });
  }

  const ksId: string = (ks as { id: string }).id;

  let itemsCount = 0;
  if (faqItems.length > 0) {
    const rows = faqItems.map((item, idx) => ({
      organization_id: activeOrg.orgId,
      knowledge_source_id: ksId,
      question: item.question,
      answer: item.answer,
      tags: item.tags,
      locale: item.locale,
      position: idx,
    }));

    const { error: itemsError } = await admin.from("ai_faq_items").insert(rows);

    if (itemsError) {
      // A source with no item is an empty source: better to undo than to leave a
      // row that promises content and will never index anything.
      await admin.from("ai_knowledge_sources").delete().eq("organization_id", activeOrg.orgId).eq("id", ksId);
      console.error("[ai-knowledge-sources] insert dos itens falhou:", itemsError.message);
      return fail("internal_error", t("Error recording the material's content."), 500, { requestId });
    }
    itemsCount = rows.length;
  }

  const { error: emitError } = await admin.rpc("emit_event" as never, {
    p_event_type: "knowledge_source.updated",
    p_entity_kind: "ai_knowledge_source",
    p_entity_id: ksId,
    p_payload: {
      knowledge_source_id: ksId,
      agent_id: input.agent_id ?? null,
      source_type: kind,
    },
    p_organization_id: activeOrg.orgId,
  } as never);

  if (emitError) {
    console.warn("[ai-knowledge-sources] emit_event falhou (não bloqueia):", emitError.message);
  }

  // Who put this material in the library? The trail answers — with kind and count,
  // never with the text (the table is append-only and the LGPD cascade doesn't reach it).
  void audit({
    action: "ai.knowledge_source_created",
    actorUserId: authz.user.id,
    organizationId: activeOrg.orgId,
    resourceType: "ai_knowledge_source",
    resourceId: ksId,
    requestId,
    metadata: { source_type: kind, items_count: itemsCount },
  });

  // The answer SAYS whether indexing will happen. Without it the screen promised
  // "starts in moments" to an organization with no embedding key, and the …
  const hasKey = await temChaveDeEmbedding(activeOrg.orgId);

  return ok(
    { id: ksId, items_count: itemsCount, indexacao_habilitada: hasKey },
    { status: 201, requestId },
  );
}
