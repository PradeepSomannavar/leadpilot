import { requireSupportWrite } from "@/lib/impersonate/support";
/** PUT /api/v1/ai/knowledge/provedor — who prepares the base: OpenAI or Google. */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import {
  UnreadableKnowledgeBaseFamilyError,
  knowledgeBaseFamily,
  knowledgeBaseProvider,
  resolveEmbeddingKey,
} from "@/lib/ai/embeddings/chave";
import { enqueueAllMaterials } from "@/lib/ai/knowledge/reprepara-tudo";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { translate } from "@/lib/i18n/dicionario";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ provedor: z.enum(["openai", "google"]) }).strict();

export async function PUT(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "ai_knowledge" });
  if (!authz.ok) return authz.response;
  const { org, user } = authz;
  const t = (text: string) => translate(text, user.idioma);

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return fail("invalid_request", t("Invalid JSON body."), 400, { requestId });
  }
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid fields."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }
  const { provedor: provider } = parsed.data;

  let family: Awaited<ReturnType<typeof knowledgeBaseFamily>>;
  try {
    family = await knowledgeBaseFamily(org.orgId);
  } catch (err) {
    if (!(err instanceof UnreadableKnowledgeBaseFamilyError)) throw err;
    // Without knowing where the base starts, the switch decides nothing and writes nothing.
    return fail(
      "upstream_unavailable",
      t("I couldn't confirm right now which provider prepares the knowledge base. Try again shortly."),
      503,
      { requestId },
    );
  }
  const noFamily = family
    ? null
    : await resolveEmbeddingKey(org.orgId, "embedding_indexar", { familia: null });
  const previousProvider = family?.familia ?? (noFamily ? knowledgeBaseProvider(noFamily) : null);
  if (previousProvider === provider) {
    return ok({ provedor: provider, mudou: false, fila: null }, { requestId });
  }

  const destination = await resolveEmbeddingKey(org.orgId, "embedding_indexar", {
    familia: provider,
  });
  if (!destination) {
    return fail(
      "sem_chave_do_provedor",
      provider === "google"
        ? t("Register and validate a Google key in AI › Credentials before switching.")
        : t(
            "Register and validate an OpenAI or OpenRouter key in AI › Credentials before switching.",
          ),
      422,
      { requestId },
    );
  }

  const admin = createAdminClient();
  const { data: currentOrg } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", org.orgId)
    .maybeSingle();
  const currentSettings = ((currentOrg as { settings?: Record<string, unknown> } | null)?.settings ??
    {}) as Record<string, unknown>;
  const currentBase = (currentSettings.base_de_conhecimento ?? {}) as Record<string, unknown>;
  const { data: stored, error: writeError } = currentOrg
    ? await admin
        .from("organizations")
        .update({
          settings: {
            ...currentSettings,
            base_de_conhecimento: { ...currentBase, familia: provider },
          },
        })
        .eq("id", org.orgId)
        .select("id")
        .maybeSingle()
    : { data: null, error: null };
  // An empty read cannot become a new blank `settings` (it would erase branding, MFA
  // and the rest), and zero rows on the write comes back as SUCCESS from PostgREST:
  if (writeError || !stored) {
    logger.error("[ai-knowledge-provedor] falha ao gravar a escolha", {
      error: writeError?.message ?? "nenhuma_linha",
      requestId,
    });
    return fail("internal_error", t("Could not switch the provider."), 500, { requestId });
  }

  // The switch already took effect; the queue is what redoes the base. If it fails, the button
  // "Prepare everything again" on the same screen is the way back — and the answer …
  let queue = null;
  try {
    queue = await enqueueAllMaterials({
      leitura: await createClient(),
      admin,
      organizationId: org.orgId,
      requestId,
      motivo: "troca_de_provedor",
    });
  } catch (err) {
    logger.error("[ai-knowledge-provedor] troca feita, fila de reindexação não saiu", {
      error: err instanceof Error ? err.message : String(err),
      requestId,
    });
  }

  void audit({
    action: "ai.knowledge_provider_changed",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "organization",
    resourceId: org.orgId,
    requestId,
    metadata: { de: previousProvider, para: provider, fila: queue },
  });

  return ok({ provedor: provider, mudou: true, fila: queue }, { requestId });
}
