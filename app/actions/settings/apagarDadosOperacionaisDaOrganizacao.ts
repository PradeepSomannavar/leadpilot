"use server";

import { clientIpFromHeaders } from "@/lib/http/ip-do-cliente";
import { supportWriteError } from "@/lib/impersonate/support";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { loadAuthUser, isMfaOutstanding, resolveActiveOrg } from "@/lib/auth/server";
import { canManageCompany } from "@/lib/auth/pode-administrar-empresa";
import {
  deleteOrganizationOperationalData,
  type DeletionCounts,
} from "@/lib/settings/apagar-dados-operacionais";
import { createAdminClient } from "@/lib/supabase/admin";

const entradaSchema = z.object({ confirmNome: z.string().min(1).max(200) });

export type ApagarDadosOperacionaisResult =
  | { ok: true; counts: DeletionCounts }
  | {
      ok: false;
      error:
        | "validation_failed"
        | "unauthenticated"
        | "forbidden_tenant"
        | "forbidden_role"
        | "mfa_required"
        | "confirmacao_nao_confere"
        | "db_error";
      details?: unknown;
    };

/**
 * Settings › Organization danger zone: permanently deletes messages,
 * conversations, leads, contacts, appointments, and orders for the ACTIVE organization.
 */
export async function apagarDadosOperacionaisDaOrganizacao(input: {
  confirmNome: string;
}): Promise<ApagarDadosOperacionaisResult> {
  const parsed = entradaSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: "validation_failed", details: parsed.error.flatten() };
  }

  const authUser = await loadAuthUser();
  if (!authUser) return { ok: false, error: "unauthenticated" };
  if (supportWriteError(authUser.support)) return { ok: false, error: "forbidden_role" };
  const activeOrg = await resolveActiveOrg(authUser);
  if (!activeOrg) return { ok: false, error: "forbidden_tenant" };
  if (!canManageCompany(authUser, activeOrg)) {
    return { ok: false, error: "forbidden_role" };
  }
  if (await isMfaOutstanding()) {
    return { ok: false, error: "mfa_required" };
  }

  const supabase = createAdminClient();

  const { data: orgRow, error: readErr } = await supabase
    .from("organizations")
    .select("display_name")
    .eq("id", activeOrg.orgId)
    .maybeSingle();
  if (readErr) return { ok: false, error: "db_error", details: readErr.message };
  if (!orgRow) return { ok: false, error: "forbidden_tenant" };

  const savedName = String((orgRow as { display_name: string }).display_name).trim();
  if (parsed.data.confirmNome.trim() !== savedName) {
    return { ok: false, error: "confirmacao_nao_confere" };
  }

  const result = await deleteOrganizationOperationalData(supabase, activeOrg.orgId);

  const hdrs = await headers();
  await audit({
    action: "org.dados_operacionais_apagados",
    actorUserId: authUser.id,
    organizationId: activeOrg.orgId,
    resourceType: "organization",
    resourceId: activeOrg.orgId,
    requestId: hdrs.get("x-request-id"),
    ip: clientIpFromHeaders(hdrs),
    userAgent: hdrs.get("user-agent") ?? null,
    bypassedRls: true,
    actingAsPlatformAdmin: authUser.is_platform_admin,
    metadata: {
      counts: result.counts,
      pdfs_removidos: result.pdfsRemovidos,
      ...(result.ok ? {} : { falhou_em: result.falha.tabela }),
    },
  });

  // The screens emptied by the reset. `/app/pipelines` is a pipeline board
  // (`/app/pipelines/[id]`), and the `layout:
  revalidatePath("/app/settings/tenant");
  revalidatePath("/app/inbox");
  revalidatePath("/app/contacts");
  revalidatePath("/app/pipelines/[id]", "page");

  if (!result.ok) {
    return { ok: false, error: "db_error", details: result.falha.mensagem };
  }
  return { ok: true, counts: result.counts };
}
