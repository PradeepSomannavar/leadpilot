import { requireSupportWrite } from "@/lib/impersonate/support";
/** GET /api/v1/ai/credentials — lists the active org's credentials (manager+). */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { guardarCredencial, MENSAGEM_ASSINATURA_SO_PELO_LOGIN } from "@/lib/ai/credenciais/guardar";
import { IDS_COM_CHAVE } from "@/lib/ai/pontos/provedores";
import { IDS_DE_SERVICO } from "@/lib/ai/pontos/provedores-de-servico";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

const SAFE_COLUMNS =
  "id, organization_id, provider, label, api_key_last4, base_url, validated_at, validation_error, models_available, is_active, created_by, created_at, updated_at";

const createSchema = z.object({
  // Derived from `lib/ai/pontos/provedores.ts`, the single list since migration
  // 0127.
  provider: z.enum([...IDS_COM_CHAVE, ...IDS_DE_SERVICO]),
  label: z.string().trim().min(1).max(80),
  api_key: z.string().trim().min(8).max(2048),
  /**
   * Only the custom provider (#1642): the address of the OpenAI-compatible
   * API that will RECEIVE the key.
   */
  base_url: z.string().trim().max(500).optional(),
});

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "ai_credentials" });
  if (!authz.ok) return authz.response;
  const { org: activeOrg } = authz;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("ai_provider_credentials_safe")
    .select(SAFE_COLUMNS)
    .eq("organization_id", activeOrg.orgId)
    .order("created_at", { ascending: false });

  if (error) {
    return fail("internal_error", "Error listing credentials.", 500, { requestId });
  }
  return ok(data ?? [], { requestId });
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "ai_credentials" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { user: authUser, org: activeOrg } = authz;

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return fail("invalid_request", t("Invalid JSON body."), 400, { requestId });
  }

  const parsed = createSchema.safeParse(rawBody);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid fields."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }
  const input = parsed.data;
  const provider = input.provider;

  // Trailing slash removed before saving, as `lib/webhooks/url-publica.ts`
  // decided for the same format: `base + "/" + path` would become `.../v1//models`.
  const baseUrl = (input.base_url ?? "").trim().replace(/\/+$/, "");
  if (provider === "custom" && baseUrl === "") {
    return fail(
      "validation_failed",
      t("Enter the custom provider's address (base URL)."),
      422,
      { requestId },
    );
  }
  if (baseUrl !== "" && !/^https?:\/\//i.test(baseUrl)) {
    return fail(
      "validation_failed",
      t("The address (base URL) needs to start with http:// or https://."),
      422,
      { requestId },
    );
  }
  // The four native ones stay 100% the same: their endpoint is intrinsic, and
  // saving an address next to an OpenAI key would be configuration that the …
  if (provider !== "custom" && baseUrl !== "") {
    return fail(
      "validation_failed",
      t("Only the custom provider accepts its own address (base URL)."),
      422,
      { requestId },
    );
  }

  // The core — encrypt, save, audit and validate in the background — lives in
  // `lib/ai/credenciais/guardar.ts` because the wizard needs exactly the same …
  const stored = await guardarCredencial({
    admin: createAdminClient(),
    orgId: activeOrg.orgId,
    userId: authUser.id,
    provider,
    label: input.label,
    apiKey: input.api_key,
    baseUrl: baseUrl === "" ? undefined : baseUrl,
    requestId,
  });

  if (!stored.ok) {
    if (stored.motivo === "label_em_uso") {
      return fail(
        "label_already_used",
        t("A key from this provider with this name already exists. Give it a different name."),
        409,
        { requestId },
      );
    }
    if (stored.motivo === "assinatura_so_pelo_login") {
      return fail("validation_failed", t(MENSAGEM_ASSINATURA_SO_PELO_LOGIN), 422, { requestId });
    }
    return fail("internal_error", "Error creating credential.", 500, { requestId });
  }

  // The response keeps coming from the safe view: it's what guarantees that no
  // encrypted field crosses the HTTP boundary.
  const { data: created } = await createAdminClient()
    .from("ai_provider_credentials_safe")
    .select(SAFE_COLUMNS)
    .eq("id", stored.id)
    .single();

  return ok(created, { status: 201, requestId });
}
