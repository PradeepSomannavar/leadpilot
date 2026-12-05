/** POST /api/v1/channels/partner/um-clique — connect the official number with one click. */
import { randomUUID } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { isMfaOutstanding } from "@/lib/auth/server";
import { outputBranding } from "@/lib/branding/saida";
import {
  OneClickConnectionError,
  completeOneClickConnection,
  startOneClickConnection,
  type ConnectionContext,
} from "@/lib/channels/conexao-um-clique";
import { translatePlanLimit } from "@/lib/cobranca/limites";
import { env } from "@/lib/env";
import { translate } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { partnerEndpoint } from "@/lib/channels/connect";
import {
  basePublicaConfiguradaDaInstalacao,
  enderecoDaPropriaMaquina,
} from "@/lib/webhooks/url-publica";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const headers = { "Cache-Control": "no-store" };

const bodySchema = z.discriminatedUnion("acao", [
  z.object({ acao: z.literal("iniciar"), coexistencia: z.boolean() }).strict(),
  z
    .object({
      acao: z.literal("concluir"),
      estado: z.string().min(20).max(700),
      account_id: z.string().max(64).optional(),
      profile_id: z.string().max(64).optional(),
      erro: z
        .string()
        .regex(/^[a-z_]{1,60}$/)
        .optional(),
    })
    .strict(),
]);

export async function POST(req: NextRequest): Promise<NextResponse> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "channels_partner" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  if (await isMfaOutstanding()) {
    return fail("mfa_required", t("Confirm two-step verification."), 403, {
      requestId,
      headers,
    });
  }
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Check the connection details."), 400, {
      requestId,
      headers,
    });
  }
  const orgId = authz.org.orgId;
  const rateLimit = await checkRateLimit(`partner-um-clique:${orgId}`, 20, 60);
  if (!rateLimit.allowed) {
    return fail("rate_limited", t("Wait a minute before trying again."), 429, {
      requestId,
      headers: { ...headers, "Retry-After": "60" },
    });
  }

  // The SINGLE webhook delivers events for all organizations: its address
  // comes only from the installation's configuration, never from whoever made the request.
  const publicBase = basePublicaConfiguradaDaInstalacao({
    aceitarMaquinaLocal: enderecoDaPropriaMaquina(partnerEndpoint()),
  });
  if (!publicBase) {
    return fail(
      "base_publica_nao_configurada",
      t("This installation's public address isn't configured. Whoever manages the installation needs to set NEXT_PUBLIC_APP_URL to the address it's accessed by."),
      503,
      { requestId, headers },
    );
  }

  const admin = createAdminClient();
  const ctx: ConnectionContext = {
    organizationId: orgId,
    organizationNome: authz.org.name,
    userId: authz.user.id,
    idioma: authz.user.idioma,
    segredo: env.INTERNAL_SECRET,
    agora: new Date(),
    publicBase,
  };
  const body = parsed.data;

  try {
    if (body.acao === "iniciar") {
      const branding = await outputBranding(orgId);
      const start = await startOneClickConnection(admin, ctx, {
        coexistencia: body.coexistencia,
        marca: branding.nome,
        cor: branding.accent,
      });
      if (start.tipo === "pagina") return ok({ url: start.url }, { requestId, headers });
      auditConnection(
        requestId,
        ctx,
        start.channelSessionId,
        start.webhookRegistrado,
        "perfil_ja_tinha_o_numero",
      );
      return ok(toResponse(start), { requestId, headers });
    }
    const completed = await completeOneClickConnection(admin, ctx, {
      estado: body.estado,
      accountId: body.account_id,
      profileId: body.profile_id,
      erro: body.erro,
    });
    auditConnection(
      requestId,
      ctx,
      completed.channelSessionId,
      completed.webhookRegistrado,
      "volta_da_meta",
    );
    return ok(toResponse(completed), { requestId, headers });
  } catch (error) {
    if (error instanceof OneClickConnectionError) {
      return fail(error.code, t(error.message), error.status, {
        requestId,
        headers,
        details: error.details,
      });
    }
    const planLimit = translatePlanLimit(error, authz.user.idioma);
    if (planLimit) {
      return fail(planLimit.code, planLimit.message, 409, {
        requestId,
        headers,
        details: planLimit.details,
      });
    }
    logger.warn("[channels.partner.um-clique] conexão não concluída", {
      organization_id: orgId,
      acao: body.acao,
      erro: error instanceof Error ? error.message : String(error),
    });
    return fail(
      "upstream_unavailable",
      t("We couldn't complete the connection. Try again."),
      502,
      {
        requestId,
        headers,
      },
    );
  }
}

function toResponse(c: {
  channelSessionId: string;
  phoneNumber: string | null;
  displayName: string;
  webhookRegistrado: boolean;
}) {
  return {
    connected: true,
    channel_session_id: c.channelSessionId,
    phone_number: c.phoneNumber,
    display_name: c.displayName,
    webhook_automatico: c.webhookRegistrado,
  };
}

function auditConnection(
  requestId: string,
  ctx: ConnectionContext,
  channelSessionId: string,
  webhookRegistered: boolean,
  origem: "volta_da_meta" | "perfil_ja_tinha_o_numero",
) {
  void audit({
    action: "channel.connected",
    actorUserId: ctx.userId,
    organizationId: ctx.organizationId,
    resourceType: "channel_session",
    resourceId: channelSessionId,
    requestId,
    metadata: {
      canal: "parceiro",
      modo: "um_clique",
      origem,
      webhook: webhookRegistered ? "registrado" : "falhou",
    },
  });
}
