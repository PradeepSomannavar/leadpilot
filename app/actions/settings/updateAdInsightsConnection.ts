"use server";

import { ipDoCliente } from "@/lib/http/ip-do-cliente";
import { supportWriteError } from "@/lib/impersonate/support";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { loadAuthUser, mfaEmDivida, resolveActiveOrg } from "@/lib/auth/server";
import { podeAdministrarEmpresa } from "@/lib/auth/pode-administrar-empresa";
import { createAdminClient } from "@/lib/supabase/admin";
import { encryptWebhookSecret } from "@/lib/webhooks/secrets";

/** Conectar a conta de anúncios para LER as métricas — pela tela. */
export type UpdateAdInsightsConnectionResult =
  | { ok: true }
  | {
      ok: false;
      error:
        | "validation_failed"
        | "unauthenticated"
        | "forbidden_tenant"
        | "forbidden_role"
        | "mfa_required"
        | "cifra_indisponivel"
        | "erro_ao_gravar";
      details?: unknown;
    };

const entradaSchema = z.object({
  /**
   * Só `meta_ads` hoje. `google_ads` fica FORA do enum pela mesma razão da
   * 0204:
   */
  platform: z.literal("meta_ads"),
  /**
   * OPCIONAL: permite trocar a conta padrão sem redigitar o token, que a tela
   * nunca mostra de volta.
   */
  access_token: z.string().trim().min(20).max(1000).optional(),
  default_account_id: z
    .string()
    .trim()
    .regex(/^act_\d+$/, "conta no formato act_<id>")
    .nullable()
    .optional(),
});

export type AdInsightsConnectionInput = z.infer<typeof entradaSchema>;

export async function updateAdInsightsConnection(
  input: AdInsightsConnectionInput,
): Promise<UpdateAdInsightsConnectionResult> {
  const parsed = entradaSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "validation_failed", details: parsed.error.flatten() };
  }

  const authUser = await loadAuthUser();
  if (!authUser) return { ok: false, error: "unauthenticated" };
  if (supportWriteError(authUser.support)) return { ok: false, error: "forbidden_role" };
  const activeOrg = await resolveActiveOrg(authUser);
  if (!activeOrg) return { ok: false, error: "forbidden_tenant" };
  if (!podeAdministrarEmpresa(authUser, activeOrg)) {
    return { ok: false, error: "forbidden_role" };
  }
  // Depois do papel, pelo mesmo motivo de `updateAdPlatformConnection.ts`: quem
  // nem tem o papel recebe a verdade sobre ele, não uma cobrança de segundo fator.
  if (await mfaEmDivida()) return { ok: false, error: "mfa_required" };

  const admin = createAdminClient();

  const { data: existente, error: erroDeLeitura } = await admin
    .from("ad_insights_connections")
    .select("id")
    .eq("organization_id", activeOrg.orgId)
    .eq("platform", parsed.data.platform)
    .maybeSingle();

  if (erroDeLeitura) {
    return { ok: false, error: "erro_ao_gravar", details: erroDeLeitura.message };
  }

  // Primeira conexão SEM token é `validation_failed`, não `erro_ao_gravar`:
  if (!existente && !parsed.data.access_token) {
    return {
      ok: false,
      error: "validation_failed",
      details: { access_token: ["required on the first connection"] },
    };
  }

  const valores: Record<string, unknown> = {
    organization_id: activeOrg.orgId,
    platform: parsed.data.platform,
    updated_by: authUser.id,
  };

  // `undefined` = não mexer; `null` = limpar a escolha de conta padrão. Os dois
  // são pedidos diferentes e o schema os distingue (`.nullable().optional()`).
  if (parsed.data.default_account_id !== undefined) {
    valores.default_account_id = parsed.data.default_account_id;
  }

  if (parsed.data.access_token) {
    const cifrado = await encryptWebhookSecret(admin, parsed.data.access_token);
    if (!cifrado) return { ok: false, error: "cifra_indisponivel" };
    valores.access_token_encrypted = cifrado;
  }

  // `upsert` e não `update`: a linha não existe em quem nunca conectou, e um
  // `update` casaria zero linhas devolvendo SUCESSO — a tela diria "salvo" e …
  const { error } = await admin
    .from("ad_insights_connections")
    .upsert(valores, { onConflict: "organization_id,platform" });

  if (error) return { ok: false, error: "erro_ao_gravar", details: error.message };

  const hdrs = await headers();
  await audit({
    action: "ad_insights_connection.updated",
    actorUserId: authUser.id,
    organizationId: activeOrg.orgId,
    resourceType: "ad_insights_connections",
    resourceId: null,
    requestId: hdrs.get("x-request-id") ?? undefined,
    ip: ipDoCliente(hdrs) ?? undefined,
    userAgent: hdrs.get("user-agent") ?? undefined,
    metadata: {
      platform: parsed.data.platform,
      // O QUE mudou, jamais o valor. O id da conta pode ir (é identificador,
      // não segredo); o token não entra nem em metadata.
      default_account_id: parsed.data.default_account_id ?? null,
      token_trocado: Boolean(parsed.data.access_token),
      primeira_conexao: !existente,
    },
  });

  revalidatePath("/app/settings/meta-ads");
  revalidatePath("/app/ads/meta");
  return { ok: true };
}

/** Desconectar — apagar a linha. */
export async function disconnectAdInsights(): Promise<UpdateAdInsightsConnectionResult> {
  const authUser = await loadAuthUser();
  if (!authUser) return { ok: false, error: "unauthenticated" };
  if (supportWriteError(authUser.support)) return { ok: false, error: "forbidden_role" };
  const activeOrg = await resolveActiveOrg(authUser);
  if (!activeOrg) return { ok: false, error: "forbidden_tenant" };
  if (!podeAdministrarEmpresa(authUser, activeOrg)) {
    return { ok: false, error: "forbidden_role" };
  }
  if (await mfaEmDivida()) return { ok: false, error: "mfa_required" };

  const admin = createAdminClient();
  const { error } = await admin
    .from("ad_insights_connections")
    .delete()
    .eq("organization_id", activeOrg.orgId)
    .eq("platform", "meta_ads");

  if (error) return { ok: false, error: "erro_ao_gravar", details: error.message };

  const hdrs = await headers();
  await audit({
    action: "ad_insights_connection.deleted",
    actorUserId: authUser.id,
    organizationId: activeOrg.orgId,
    resourceType: "ad_insights_connections",
    resourceId: null,
    requestId: hdrs.get("x-request-id") ?? undefined,
    ip: ipDoCliente(hdrs) ?? undefined,
    userAgent: hdrs.get("user-agent") ?? undefined,
    metadata: { platform: "meta_ads" },
  });

  revalidatePath("/app/settings/meta-ads");
  revalidatePath("/app/ads/meta");
  return { ok: true };
}
