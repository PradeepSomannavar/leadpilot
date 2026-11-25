/** POST /api/v1/campaigns/preview — how many, who, and who is left out. */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { conferirModeloDaCampanha } from "@/lib/campanhas/modelo-da-conexao";
import { preverAudiencia, type ModeloPreparado } from "@/lib/campanhas/preparacao";
import { previaSchema } from "@/lib/campanhas/schemas";
import { TEXTO_DA_EXCLUSAO } from "@/lib/campanhas/tipos";
import { traduzir } from "@/lib/i18n/dicionario";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest): Promise<Response> {
  // Support guard on a handler that does NOT write: the gate
  // `tests/unit/suporte-cobertura-de-efeitos.test.ts` measures by METHOD, not by …
  const denied = await requireSupportWrite();
  if (denied) return denied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "campaigns" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);

  const parsed = previaSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Choose at least one audience criterion."), 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }

  // Admin client with an explicit organization filter (resolved from the role, never
  // from the body):
  const admin = createAdminClient();
  try {
    // With a template, who is excluded for "missing data" is decided by the VARIABLE MAP
    // — the same check used for saving and preparing.
    let template: ModeloPreparado | undefined;
    if (parsed.data.modelo) {
      const m = parsed.data.modelo;
      const check = await conferirModeloDaCampanha(
        admin,
        {
          organizationId: authz.org.orgId,
          channelSessionId: m.channel_session_id,
          name: m.name,
          language: m.language,
        },
        m.variables,
      );
      if (check.ok) {
        template = { definicao: check.definicao, contrato: check.contrato, variaveis: m.variables };
      }
    }
    const summary = await preverAudiencia(admin, {
      organizationId: authz.org.orgId,
      filtro: parsed.data.audience_filter,
      // For email, the body is the email body: variables (`{{nome}}`) come from here,
      // as with WhatsApp — what changes is the required address (#3441).
      corpo: parsed.data.message_body,
      agora: new Date(),
      campanhaId: parsed.data.campaign_id,
      ...(template ? { modelo: template } : {}),
      ...(parsed.data.canal === "email" ? { canal: "email" as const } : {}),
    });
    return ok(
      {
        ...summary,
        // The reason goes with the sentence: the screen says "12 asked not to
        // receive", not "12 opt_out".
        legenda: TEXTO_DA_EXCLUSAO,
      },
      { requestId },
    );
  } catch (err) {
    // The actual error text surfaces (Rule #1): "operation failed" would make the
    // operator guess which filter is wrong.
    return fail("internal_error", err instanceof Error ? err.message : String(err), 500, {
      requestId,
    });
  }
}
