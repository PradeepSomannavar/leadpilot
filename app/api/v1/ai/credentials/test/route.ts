import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { validateProviderKey } from "@/lib/ai/provider-validators";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

/** POST /api/v1/ai/credentials/test — A CONECTIVIDADE, ANTES DE SALVAR (#1642). */
const testSchema = z.object({
  base_url: z.string().trim().min(1).max(500),
  api_key: z.string().trim().min(8).max(2048),
});

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "ai_credentials" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return fail("invalid_request", t("Invalid JSON body."), 400, { requestId });
  }

  const parsed = testSchema.safeParse(rawBody);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid fields."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }

  const resultado = await validateProviderKey("custom", parsed.data.api_key, parsed.data.base_url);

  return ok(
    resultado.ok
      ? { ok: true, models: resultado.models, error: null }
      : { ok: false, models: [], error: resultado.error },
    { requestId },
  );
}
