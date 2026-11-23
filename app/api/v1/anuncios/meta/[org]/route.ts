/**
 * GET /api/v1/anuncios/meta/[org] — captures UTMs and sends the person to
 * WhatsApp with a short ref in the message.
 */
import { NextResponse, type NextRequest } from "next/server";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { normalizarUtm } from "@/lib/leads/origem-do-site";
import { criarClickRef } from "@/lib/plataformas-de-anuncio/captura-de-clique";
import { lerConfigDaLanding } from "@/lib/plataformas-de-anuncio/landing-config";
import {
  clientIp,
  paginaDeSaida,
  textoSemRef,
  whatsAppUrl,
} from "@/lib/plataformas-de-anuncio/pagina-de-captura";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { comIdDaRequisicao } from "@/lib/api/wrappers";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ org: string }>;
}

const PER_IP_LIMIT = 30;
const WINDOW_SECONDS = 60;

export async function GET(req: NextRequest, ctx: RouteContext): Promise<Response> {
  const { org } = await ctx.params;

  const ip = clientIp(req);
  if (ip !== null) {
    const limit = await checkRateLimit(`meta-lp:${org}:${ip}`, PER_IP_LIMIT, WINDOW_SECONDS);
    if (!limit.allowed) {
      // 429 without marketing text: exceeding this limit on a real click is abuse,
      // not legitimate use.
      return comIdDaRequisicao(new NextResponse(null, { status: 429, headers: { "Retry-After": String(WINDOW_SECONDS) } }), req);
    }
  }

  const parameters = new URL(req.url).searchParams;
  // SAME normalization as `[dk1:]`: fixed list of keys and a cap per value.
  const utm = normalizarUtm(Object.fromEntries(parameters.entries()));

  const admin = createAdminClient();

  const { data: organization, error: orgError } = await admin
    .from("organizations")
    .select("id")
    .eq("slug", org)
    .maybeSingle();

  if (orgError) {
    logger.error("[anuncios.meta.landing] leitura da organização falhou", {
      org,
      detalhe: orgError.message,
    });
  }
  const organizationId = (organization as { id: string } | null)?.id ?? null;
  if (!organizationId) return paginaDeSaida(null);

  const config = await lerConfigDaLanding(admin, "meta_ads_landing_pages", organizationId);
  if (!config) return paginaDeSaida(null);

  // Without UTMs there is nothing to store, and a ref that points nowhere
  // only clutters the lead's message.
  if (Object.keys(utm).length === 0) {
    logger.warn("[anuncios.meta.landing] hit sem UTM", { org });
    return paginaDeSaida(whatsAppUrl(config.whatsappE164, textoSemRef(config.messageTemplate)));
  }

  const created = await criarClickRef(admin, "meta_ads_click_refs", organizationId, {
    utm,
    query_raw: utm,
  });
  if (!created) {
    // A write failure uses the same rule: the person does not pay for our
    // error; only attribution is lost.
    return paginaDeSaida(whatsAppUrl(config.whatsappE164, textoSemRef(config.messageTemplate)));
  }

  const message = config.messageTemplate.replaceAll("{token}", created.token);
  return paginaDeSaida(whatsAppUrl(config.whatsappE164, message));
}
