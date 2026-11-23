"use server";

/** GRAVA A LISTA DE ETIQUETAS DE CONTATO INTERNO (#2353). */
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { loadAuthUser, mfaEmDivida, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { normalizarTags, TAMANHO_MAXIMO_DA_TAG } from "@/lib/contacts/tag-normalizada";
import { supportWriteError } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

/** Teto da lista. Etiquetas são vocabulário, não uma planilha; 50 é folgado. */
const MAX_TAGS = 50;

const entradaSchema = z.object({
  tags: z.array(z.string().max(TAMANHO_MAXIMO_DA_TAG)).max(MAX_TAGS),
});

export type ResultadoTagsInternas =
  | { ok: true; tags: string[] }
  | {
      ok: false;
      error:
        | "validation_failed"
        | "unauthenticated"
        | "forbidden_tenant"
        | "forbidden_role"
        | "mfa_required"
        | "erro_ao_gravar";
    };

export async function definirTagsDeContatoInterno(
  input: z.infer<typeof entradaSchema>,
): Promise<ResultadoTagsInternas> {
  // A Server Action is a public endpoint: the parameter type does not reach the server.
  const entrada = entradaSchema.safeParse(input);
  if (!entrada.success) return { ok: false, error: "validation_failed" };

  const user = await loadAuthUser();
  if (!user) return { ok: false, error: "unauthenticated" };
  if (supportWriteError(user.support)) return { ok: false, error: "forbidden_role" };
  const org = await resolveActiveOrg(user);
  if (!org) return { ok: false, error: "forbidden_tenant" };
  // Mesmo piso da tela de Tags.
  if (ROLE_RANK[org.role] < ROLE_RANK.manager) return { ok: false, error: "forbidden_role" };
  if (await mfaEmDivida()) return { ok: false, error: "mfa_required" };

  // Normaliza na escrita pela MESMA régua do banco: duplicata e caixa mista não
  // entram, e a lista lida bate byte a byte com a lista gravada.
  const tags = normalizarTags(entrada.data.tags);

  const admin = createAdminClient();
  const { data: current, error: readError } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", org.orgId)
    .maybeSingle();
  if (readError) {
    logger.error("[tags-internas] leitura da organização falhou", {
      organization_id: org.orgId,
      code: readError.code,
      error: readError.message,
    });
    return { ok: false, error: "erro_ao_gravar" };
  }

  // `settings` is shared jsonb: read, merge, and write to preserve unrelated settings.
  const settings = (current?.settings ?? {}) as Record<string, unknown>;
  const crm = (settings.crm ?? {}) as Record<string, unknown>;
  const next = { ...settings, crm: { ...crm, internal_contact_tags: tags } };

  const { error } = await admin.from("organizations").update({ settings: next }).eq("id", org.orgId);
  if (error) {
    logger.error("[tags-internas] gravação falhou", {
      organization_id: org.orgId,
      code: error.code,
      error: error.message,
    });
    return { ok: false, error: "erro_ao_gravar" };
  }

  await audit({
    action: "crm.tags_internas_alteradas",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "organization",
    resourceId: org.orgId,
    metadata: { tags, quantidade: tags.length },
  });

  // A tela lê a lista do settings no render do servidor: sem revalidar, a
  // mudança só apareceria no próximo recarregamento completo.
  revalidatePath("/app/settings/tags");
  return { ok: true, tags };
}
