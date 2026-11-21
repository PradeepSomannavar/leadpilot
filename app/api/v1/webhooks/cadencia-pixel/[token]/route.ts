/** GET /api/v1/webhooks/cadencia-pixel/:token — o pixel de rastreio de abertura. */
import type { NextRequest } from "next/server";

import { cadenciasLigadas } from "@/lib/cadencias/modulo";
import { registrarFalhaDeToken, tokenFailureLimited } from "@/lib/auth/rate-limit";
import { verifyCadenciaLink } from "@/lib/cadencias/token";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

// GIF transparente 1x1, o menor payload que todo cliente de e-mail reconhece.
const PIXEL_GIF = Buffer.from(
  "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBTAA7",
  "base64",
);

function respostaDoPixel(): Response {
  return new Response(PIXEL_GIF, {
    status: 200,
    headers: {
      "Content-Type": "image/gif",
      "Content-Length": String(PIXEL_GIF.length),
      // Todo cliente de e-mail deve buscar de novo a cada abertura — um cache
      // de dias esconderia a 2ª, 3ª... abertura do MESMO destinatário.
      "Cache-Control": "no-store, max-age=0",
    },
  });
}

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ token: string }> },
): Promise<Response> {
  const { token } = await ctx.params;
  if (await tokenFailureLimited(token)) return respostaDoPixel();
  const payload = verifyCadenciaLink(token, "abertura");
  if (!payload) { await registrarFalhaDeToken(token); return respostaDoPixel(); }

  const admin = createAdminClient();
  try {
    if (!(await cadenciasLigadas(admin, payload.organization_id))) return respostaDoPixel();
    const { data: inscricao, error: leituraErro } = await admin.from("email_cadence_enrollments")
      .select("id, rastreio_consentido").eq("id", payload.enrollment_id)
      .eq("organization_id", payload.organization_id).maybeSingle();
    if (leituraErro || inscricao?.rastreio_consentido !== true) return respostaDoPixel();
    const { error: rpcErro } = await admin.rpc("fn_cadencia_registrar_abertura", {
      p_enrollment_id: payload.enrollment_id,
      p_organization_id: payload.organization_id,
      p_passo_id: payload.passo_id,
    });
    if (rpcErro) {
      logger.error("[cadencia-pixel] incremento falhou", {
        codigo: "cadencia_open_write_failed",
        enrollment_id: payload.enrollment_id,
      });
      return respostaDoPixel();
    }

    // A RPC grava contagem e evento na mesma transação, só com consentimento atual.
  } catch {
    // Falha aqui NUNCA pode aparecer pro cliente de e-mail — o pixel é
    // invisível por natureza. O log é a única rede.
    logger.error("[cadencia-pixel] falhou", {
      codigo: "cadencia_public_handler_failed",
    });
  }

  return respostaDoPixel();
}
