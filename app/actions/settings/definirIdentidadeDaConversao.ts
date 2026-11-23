"use server";

/**
 * Grava a identidade da Meta que a recusa do #2098 pedia: o ID da Página e o
 * ID da conta do WhatsApp Business, os dois em `organizations.settings.conversions` …
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { loadAuthUser, mfaEmDivida, resolveActiveOrg } from "@/lib/auth/server";
import { podeAdministrarEmpresa } from "@/lib/auth/pode-administrar-empresa";
import { supportWriteError } from "@/lib/impersonate/support";
import { FORMA_DO_ID_META } from "@/lib/plataformas-de-anuncio/meta/identidade";
import { createAdminClient } from "@/lib/supabase/admin";

export type ResultadoIdentidadeDaConversao =
  | { ok: true }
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

/** Id da Meta: `FORMA_DO_ID_META` (de 5 a 64 dígitos), ou vazio para apagar. */
const idMeta = z
  .string()
  .trim()
  .refine((v) => v === "" || FORMA_DO_ID_META.test(v), "digits only, 5 to 64");

const entradaSchema = z.object({
  page_id: idMeta,
  whatsapp_business_account_id: idMeta,
});

export type IdentidadeDaConversaoInput = z.infer<typeof entradaSchema>;

export async function definirIdentidadeDaConversao(
  input: IdentidadeDaConversaoInput,
): Promise<ResultadoIdentidadeDaConversao> {
  // A Server Action is a public endpoint: the parameter type does not reach the server.
  const entrada = entradaSchema.safeParse(input);
  if (!entrada.success) return { ok: false, error: "validation_failed" };

  const user = await loadAuthUser();
  if (!user) return { ok: false, error: "unauthenticated" };
  if (supportWriteError(user.support)) return { ok: false, error: "forbidden_role" };
  const org = await resolveActiveOrg(user);
  if (!org) return { ok: false, error: "forbidden_tenant" };
  if (!podeAdministrarEmpresa(user, org)) return { ok: false, error: "forbidden_role" };
  if (await mfaEmDivida()) return { ok: false, error: "mfa_required" };

  const admin = createAdminClient();
  const { data: current, error: readError } = await admin
    .from("organizations")
    .select("settings")
    .eq("id", org.orgId)
    .maybeSingle();
  if (readError) return { ok: false, error: "erro_ao_gravar" };

  // `settings` is shared jsonb: read, merge, and write to preserve unrelated settings.
  const settings = (current?.settings ?? {}) as Record<string, unknown>;
  const conversions = (settings.conversions ?? {}) as Record<string, unknown>;
  const pageId = entrada.data.page_id || null;
  const wabaId = entrada.data.whatsapp_business_account_id || null;
  const next = {
    ...settings,
    conversions: {
      ...conversions,
      meta_page_id: pageId,
      meta_whatsapp_business_account_id: wabaId,
    },
  };

  const { error } = await admin.from("organizations").update({ settings: next }).eq("id", org.orgId);
  if (error) return { ok: false, error: "erro_ao_gravar" };

  await audit({
    action: "conversions.meta_identity_updated",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "organization",
    resourceId: org.orgId,
    metadata: { page_id: pageId, whatsapp_business_account_id: wabaId },
  });

  revalidatePath("/app/settings/conversoes");
  return { ok: true };
}
