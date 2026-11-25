import { requireSupportWrite } from "@/lib/impersonate/support";
/** GET/PUT /api/v1/ai/guardrail-layers — the checks that are the organization's choice. */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { roleAtLeast } from "@/lib/auth/types";
import { CAMADAS_CONFIGURAVEIS, padraoDasCamadasNoAmbiente } from "@/lib/agent-engine/guardrails/camadas-da-org";
import { createClient } from "@/lib/supabase/server";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const authz = await requireRole("manager", { resource: "ai_guardrail_layers" });
  if (!authz.ok) return authz.response;
  const { org } = authz;

  const db = await createClient();
  const { data, error } = await db
    .from("org_guardrail_layers")
    .select("layer, enabled")
    .eq("organization_id", org.orgId);

  if (error) return fail("read_failed", error.message, 500);

  const chosen = new Map((data ?? []).map((r) => [r.layer as string, r.enabled as boolean]));
  // The default as the WORKER builds it — see `padraoDasCamadasNoAmbiente`. The screen uses
  // this only to say where the decision comes from when the organization hasn't chosen.
  const defaults = padraoDasCamadasNoAmbiente();

  return ok({
    camadas: CAMADAS_CONFIGURAVEIS.map((layer) => ({
      layer,
      /** `null` = the organization hasn't chosen; the environment applies. */
      escolha: chosen.get(layer) ?? null,
      padraoDoAmbiente: defaults[layer] ?? false,
      efetivo: chosen.get(layer) ?? defaults[layer] ?? false,
    })),
    podeEditar: roleAtLeast(org.role, "admin"),
  });
}

const putBody = z.object({
  // Only the layers that HAVE a choice. A value outside the list isn't "unknown":
  // it's someone trying to turn off through the API what the screen doesn't offer.
  layer: z.enum(CAMADAS_CONFIGURAVEIS),
  enabled: z.boolean(),
});

export async function PUT(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const authz = await requireRole("admin", { resource: "ai_guardrail_layers" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { user, org } = authz;

  const parsed = putBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("invalid_body", t("invalid body"), 422, { details: parsed.error.issues });
  }
  const body = parsed.data;

  const db = await createClient();
  const { data: saved, error } = await db
    .from("org_guardrail_layers")
    .upsert(
      {
        organization_id: org.orgId,
        layer: body.layer,
        enabled: body.enabled,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "organization_id,layer" },
    )
    .select("layer, enabled")
    .maybeSingle();

  if (error) return fail("save_failed", error.message, 500);
  if (!saved) {
    // An upsert that matches zero rows returns success in PostgREST — the screen would say
    // "saved" with nothing written. Same care as the providers route.
    return fail("save_failed", t("nothing was saved — check the organization's permissions"), 500);
  }

  void audit({
    action: "ai.guardrail_layer_changed",
    organizationId: org.orgId,
    actorUserId: user.id,
    resourceType: "org_guardrail_layers",
    // The key is (organization, layer) — there's no uuid to reference, and sending the
    // layer name in a uuid column is the defect that already cost two trails of …
    resourceId: null,
    metadata: { layer: body.layer, enabled: body.enabled },
  });

  return ok(saved);
}
