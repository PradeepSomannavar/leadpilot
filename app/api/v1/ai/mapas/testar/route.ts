import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * "Test" the Maps key: geocodes a fixed public point (`PONTO_DE_TESTE`) and
 * says what Google answered.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { translate } from "@/lib/i18n/dicionario";
import { mapsKeySchema, readMapsKey, testMapsKey } from "@/lib/mapas/credencial";
import { TEST_POINT, approximateAddressText } from "@/lib/mapas/geocodificacao";
import { createAdminClient } from "@/lib/supabase/admin";

const postSchema = z.object({ api_key: mapsKeySchema.optional() }).strict();

export async function POST(req: NextRequest): Promise<Response> {
  // Writes nothing, but spends the organization's key quota: temporary support
  // doesn't fire a paid call on its behalf.
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "ai_maps" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);

  let bruto: unknown = {};
  try {
    const text = await req.text();
    if (text.trim()) bruto = JSON.parse(text);
  } catch {
    return fail("invalid_request", t("Invalid JSON body."), 400, { requestId });
  }
  const parsed = postSchema.safeParse(bruto);
  if (!parsed.success) {
    return fail("validation_failed", t("This doesn't look like a Google key: check that you copied the whole key."), 422, {
      requestId,
    });
  }

  const admin = createAdminClient();
  const apiKey = parsed.data.api_key ?? (await readMapsKey(admin, authz.org.orgId));
  if (!apiKey) {
    return fail("validation_failed", t("Paste a key to test, or save one first."), 422, { requestId });
  }

  const r = await testMapsKey(admin, authz.org.orgId, apiKey, TEST_POINT);
  if (r.ok) {
    return ok({ ok: true, endereco: approximateAddressText(r.endereco) }, { requestId });
  }
  return ok({ ok: false, motivo: r.motivo, detalhe: r.detalhe ?? null }, { requestId });
}
