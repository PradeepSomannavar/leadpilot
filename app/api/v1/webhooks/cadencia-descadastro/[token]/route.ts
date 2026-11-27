/**
 * /api/v1/webhooks/cadencia-descadastro/:token — unsubscribe link that goes at
 * the end of every cadence email, without a session, same class of public route …
 */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { registrarFalhaDeToken, tokenFailureLimited } from "@/lib/auth/rate-limit";
import { verifyCadenciaLink } from "@/lib/cadencias/token";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const HEADERS = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
const TRY_AGAIN_LATER = "Couldn't process it right now. Try again in a few minutes.";
const NOT_RECORDED = "Couldn't register the unsubscribe through this link. If you keep receiving these emails, reply to one of them asking to be removed.";

/** What `fn_cadencia_descadastrar` returns when it recorded the suppression; null when it did not find the recipient. */
const unsubscribeRecordedSchema = z.object({
  organization_id: z.string().uuid(),
  suprimido_agora: z.boolean(),
  inscricoes_paradas: z.number().int().min(0),
});

function page(body: string, status = 200): Response {
  const html = `<!doctype html>
<html lang="pt-BR">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Descadastro</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:480px;margin:15vh auto;padding:0 24px;color:#1a1a1a;text-align:center}button{font:inherit;min-height:44px;padding:0 24px;cursor:pointer}</style>
</head>
<body>${body}</body></html>`;
  return new Response(html, { status, headers: HEADERS });
}

// No `action`: the form returns to its own URL, and the token is never copied into the HTML.
const FORMULARIO = `<p>Quer parar de receber estes e-mails?</p>
<form method="post"><button type="submit">Confirmar descadastro</button></form>`;

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ token: string }> },
): Promise<Response> {
  const { token } = await ctx.params;
  if (await tokenFailureLimited(token)) return page(`<p>${TRY_AGAIN_LATER}</p>`);
  if (!verifyCadenciaLink(token, "descadastro")) {
    await registrarFalhaDeToken(token);
    return page("<p>Invalid or expired link.</p>");
  }
  return page(FORMULARIO);
}

// Explicit: without it Next answers a HEAD by calling the GET, and then the guarantee
// would depend on the GET never changing. It neither validates nor counts the token.
export async function HEAD(): Promise<Response> {
  return new Response(null, { status: 200, headers: HEADERS });
}

export async function POST(
  _req: NextRequest,
  ctx: { params: Promise<{ token: string }> },
): Promise<Response> {
  const { token } = await ctx.params;
  if (await tokenFailureLimited(token)) return page(`<p>${TRY_AGAIN_LATER}</p>`, 503);
  const payload = verifyCadenciaLink(token, "descadastro");
  if (!payload) {
    await registrarFalhaDeToken(token);
    return page("<p>Invalid or expired link.</p>", 400);
  }

  const admin = createAdminClient();
  try {
    const { data, error } = await admin.rpc("fn_cadencia_descadastrar", {
      p_destinatario_id: payload.destinatario_id,
    });
    if (error) {
      logger.error("[cadencia-descadastro] update falhou", { codigo: "cadencia_unsubscribe_write_failed" });
      return page(`<p>${TRY_AGAIN_LATER}</p>`, 503);
    }
    const recorded = unsubscribeRecordedSchema.safeParse(data);
    if (!recorded.success) {
      logger.warn("[cadencia-descadastro] destinatário não encontrado", { codigo: "cadencia_unsubscribe_recipient_missing" });
      return page(`<p>${NOT_RECORDED}</p>`, 404);
    }

    const { organization_id, suprimido_agora: suppressedNow, inscricoes_paradas: enrollmentsStopped } = recorded.data;
    if (suppressedNow || enrollmentsStopped > 0) {
      await audit({
        action: "lgpd.consent_changed",
        organizationId: organization_id,
        resourceType: "email_cadence_recipient",
        resourceId: payload.destinatario_id,
        bypassedRls: true,
        metadata: { canal: "email_cadencia", consentimento: "revogado", origem: "link_descadastro", inscricoes_paradas: enrollmentsStopped },
      });
    }

    return page("<p>You'll no longer receive these emails. Thank you.</p>");
  } catch {
    logger.error("[cadencia-descadastro] falhou", {
      codigo: "cadencia_public_handler_failed",
    });
    return page(`<p>${TRY_AGAIN_LATER}</p>`, 503);
  }
}
