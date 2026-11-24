/** GET /api/v1/webhooks/cadencia-pixel/:token — the open tracking pixel. */
import type { NextRequest } from "next/server";

import { cadenciasLigadas } from "@/lib/cadencias/modulo";
import { registrarFalhaDeToken, tokenFailureLimited } from "@/lib/auth/rate-limit";
import { verifyCadenciaLink } from "@/lib/cadencias/token";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

// 1x1 transparent GIF, the smallest payload every email client recognizes.
const PIXEL_GIF = Buffer.from(
  "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBTAA7",
  "base64",
);

function pixelResponse(): Response {
  return new Response(PIXEL_GIF, {
    status: 200,
    headers: {
      "Content-Type": "image/gif",
      "Content-Length": String(PIXEL_GIF.length),
      // Every email client must fetch again on each open — a cache
      // of days would hide the 2nd, 3rd... open by the SAME recipient.
      "Cache-Control": "no-store, max-age=0",
    },
  });
}

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ token: string }> },
): Promise<Response> {
  const { token } = await ctx.params;
  if (await tokenFailureLimited(token)) return pixelResponse();
  const payload = verifyCadenciaLink(token, "abertura");
  if (!payload) { await registrarFalhaDeToken(token); return pixelResponse(); }

  const admin = createAdminClient();
  try {
    if (!(await cadenciasLigadas(admin, payload.organization_id))) return pixelResponse();
    const { data: enrollment, error: readError } = await admin.from("email_cadence_enrollments")
      .select("id, rastreio_consentido").eq("id", payload.enrollment_id)
      .eq("organization_id", payload.organization_id).maybeSingle();
    if (readError || enrollment?.rastreio_consentido !== true) return pixelResponse();
    const { error: rpcError } = await admin.rpc("fn_cadencia_registrar_abertura", {
      p_enrollment_id: payload.enrollment_id,
      p_organization_id: payload.organization_id,
      p_passo_id: payload.passo_id,
    });
    if (rpcError) {
      logger.error("[cadencia-pixel] incremento falhou", {
        codigo: "cadencia_open_write_failed",
        enrollment_id: payload.enrollment_id,
      });
      return pixelResponse();
    }

    // The RPC records the count and the event in the same transaction, only with current consent.
  } catch {
    // A failure here must NEVER show up for the email client — the pixel is
    // invisible by nature. The log is the only net.
    logger.error("[cadencia-pixel] falhou", {
      codigo: "cadencia_public_handler_failed",
    });
  }

  return pixelResponse();
}
