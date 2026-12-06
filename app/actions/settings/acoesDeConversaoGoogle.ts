"use server";

/** Create and list conversion actions directly in the Google Ads account (0436). */
import { clientIpFromHeaders } from "@/lib/http/ip-do-cliente";
import { supportWriteError } from "@/lib/impersonate/support";
import { headers } from "next/headers";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { loadAuthUser, isMfaOutstanding, resolveActiveOrg } from "@/lib/auth/server";
import { canManageCompany } from "@/lib/auth/pode-administrar-empresa";
import { CATEGORY_VALUES } from "@/lib/conversoes/regras-google";
import {
  createConversionAction,
  readGoogleApiConnection,
  listConversionActions,
  type ConversionAction,
  type GoogleApiFailure,
} from "@/lib/plataformas-de-anuncio/google/api-google-ads";
import { createAdminClient } from "@/lib/supabase/admin";

type AccessError =
  "validation_failed" | "unauthenticated" | "forbidden_tenant" | "forbidden_role" | "mfa_required";

export type ResultadoDaAcaoGoogle<T> =
  { ok: true; dados: T } | { ok: false; error: AccessError | GoogleApiFailure; detalhe?: string };

async function authorize(forWrite: boolean) {
  const authUser = await loadAuthUser();
  if (!authUser) return { ok: false as const, error: "unauthenticated" as const };
  if (forWrite && supportWriteError(authUser.support))
    return { ok: false as const, error: "forbidden_role" as const };
  const activeOrg = await resolveActiveOrg(authUser);
  if (!activeOrg) return { ok: false as const, error: "forbidden_tenant" as const };
  if (!canManageCompany(authUser, activeOrg))
    return { ok: false as const, error: "forbidden_role" as const };
  if (forWrite && (await isMfaOutstanding()))
    return { ok: false as const, error: "mfa_required" as const };
  return { ok: true as const, authUser, orgId: activeOrg.orgId };
}

export async function listarAcoesDeConversaoGoogle(): Promise<
  ResultadoDaAcaoGoogle<ConversionAction[]>
> {
  const access = await authorize(false);
  if (!access.ok) return access;
  const connection = await readGoogleApiConnection(createAdminClient(), access.orgId);
  if (!connection.ok) return { ok: false, error: connection.falha, detalhe: connection.detalhe };
  const actions = await listConversionActions(connection.dados);
  if (!actions.ok) return { ok: false, error: actions.falha, detalhe: actions.detalhe };
  return { ok: true, dados: actions.dados };
}

const requestSchema = z.object({
  nome: z.string().trim().min(1).max(80),
  categoria: z.enum(CATEGORY_VALUES),
  incluir_em_conversoes: z.boolean(),
});

export async function criarAcaoDeConversaoGoogle(
  input: z.input<typeof requestSchema>,
): Promise<ResultadoDaAcaoGoogle<{ id: string; nome: string }>> {
  const request = requestSchema.safeParse(input);
  if (!request.success) return { ok: false, error: "validation_failed" };
  const access = await authorize(true);
  if (!access.ok) return access;

  const connection = await readGoogleApiConnection(createAdminClient(), access.orgId);
  if (!connection.ok) return { ok: false, error: connection.falha, detalhe: connection.detalhe };
  const created = await createConversionAction(connection.dados, {
    nome: request.data.nome,
    categoria: request.data.categoria,
    incluirEmConversoes: request.data.incluir_em_conversoes,
  });
  if (!created.ok) return { ok: false, error: created.falha, detalhe: created.detalhe };

  const hdrs = await headers();
  await audit({
    action: "google_ads_conversion_action.created",
    actorUserId: access.authUser.id,
    organizationId: access.orgId,
    resourceType: "ad_platform_connections",
    resourceId: null,
    requestId: hdrs.get("x-request-id") ?? undefined,
    ip: clientIpFromHeaders(hdrs) ?? undefined,
    userAgent: hdrs.get("user-agent") ?? undefined,
    metadata: {
      conversion_action_id: created.dados.id,
      categoria: request.data.categoria,
      incluir_em_conversoes: request.data.incluir_em_conversoes,
    },
  });
  return { ok: true, dados: created.dados };
}
