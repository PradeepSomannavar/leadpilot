/** Captures the Google identifier passed by the landing page button. */
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { lerIdentificadoresGoogle } from "@/lib/plataformas-de-anuncio/google/identificadores";
import { normalizarMetadadosGoogle } from "@/lib/plataformas-de-anuncio/google/metadados-da-campanha";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { criarClickRef } from "@/lib/plataformas-de-anuncio/google/captura-de-clique";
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
  const params = z
    .object({
      org: z
        .string()
        .min(1)
        .max(100)
        .regex(/^[a-zA-Z0-9_-]+$/),
    })
    .safeParse(await ctx.params);
  if (!params.success) return paginaDeSaida(null);
  const { org } = params.data;

  const ip = clientIp(req);
  if (ip !== null) {
    const limit = await checkRateLimit(`google-lp:${org}:${ip}`, PER_IP_LIMIT, WINDOW_SECONDS);
    if (!limit.allowed) {
      // 429 without marketing text: someone exceeding this limit on an ad
      // click is abusing the endpoint, not using it legitimately.
      return comIdDaRequisicao(new NextResponse(null, {
        status: 429,
        headers: { "Retry-After": String(WINDOW_SECONDS) },
      }), req);
    }
  }

  const search = new URL(req.url).searchParams;
  const ids = lerIdentificadoresGoogle(
    Object.fromEntries(
      ["gclid", "gbraid", "wbraid"].flatMap((key) =>
        search.get(key) ? [[key, search.get(key)!]] : [],
      ),
    ),
  );

  const admin = createAdminClient();

  const { data: organization, error: orgError } = await admin
    .from("organizations")
    .select("id")
    .eq("slug", org)
    .maybeSingle();

  if (orgError) {
    logger.error("[anuncios.google.landing] leitura da organização falhou", {
      org,
      detalhe: orgError.message,
    });
  }
  const organizationId = (organization as { id: string } | null)?.id ?? null;
  if (!organizationId) return paginaDeSaida(null);

  const config = await lerConfigDaLanding(admin, "google_ads_landing_pages", organizationId);
  if (!config) return paginaDeSaida(null);

  // Without a valid identifier, preserve WhatsApp access without attribution.
  if (!ids) {
    logger.warn("[anuncios.google.landing] hit sem identificador Google válido", { org });
    return paginaDeSaida(whatsAppUrl(config.whatsappE164, textoSemRef(config.messageTemplate)));
  }

  const queryRaw = normalizarMetadadosGoogle(Object.fromEntries(search.entries()));
  const created = await criarClickRef(admin, organizationId, ids, queryRaw);
  if (!created) {
    // A click write failure uses the same rule: the person does not pay for
    // our error; only attribution is lost.
    return paginaDeSaida(whatsAppUrl(config.whatsappE164, textoSemRef(config.messageTemplate)));
  }

  const message = config.messageTemplate.replaceAll("{token}", created.token);
  return paginaDeSaida(whatsAppUrl(config.whatsappE164, message));
}
