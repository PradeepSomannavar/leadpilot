import { requireSupportWrite } from "@/lib/impersonate/support";
/** The organization's MAPS key (Settings › Providers, "Maps" card). */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { translate } from "@/lib/i18n/dicionario";
import {
  mapsKeySchema,
  mapsKeyState,
  saveMapsKey,
  MAPS_PROVIDER,
  removeMapsKey,
} from "@/lib/mapas/credencial";
import { createAdminClient } from "@/lib/supabase/admin";

const putSchema = z.object({ api_key: mapsKeySchema }).strict();

function stateBody(e: Awaited<ReturnType<typeof mapsKeyState>>) {
  return { provider: MAPS_PROVIDER, configurada: e.configurada, ultimos4: e.ultimos4, atualizada_em: e.atualizadaEm };
}

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "ai_maps" });
  if (!authz.ok) return authz.response;
  try {
    const state = await mapsKeyState(createAdminClient(), authz.org.orgId);
    return ok(stateBody(state), { requestId });
  } catch {
    return fail("internal_error", translate("I couldn't read the maps settings.", authz.user.idioma), 500, { requestId });
  }
}

export async function PUT(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "ai_maps" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);

  let bruto: unknown;
  try {
    bruto = await req.json();
  } catch {
    return fail("invalid_request", t("Invalid JSON body."), 400, { requestId });
  }
  const parsed = putSchema.safeParse(bruto);
  if (!parsed.success) {
    return fail("validation_failed", t("This doesn't look like a Google key: check that you copied the whole key."), 422, {
      requestId,
    });
  }

  const admin = createAdminClient();
  const previous = await mapsKeyState(admin, authz.org.orgId).catch(() => null);
  const r = await saveMapsKey(admin, {
    organizationId: authz.org.orgId,
    chave: parsed.data.api_key,
    atorId: authz.user.id,
  });
  if (!r.ok) {
    return fail(
      "internal_error",
      r.erro === "cifra_indisponivel"
        ? t("The server's encryption is unavailable; the key was not saved.")
        : t("I couldn't save the key."),
      500,
      { requestId },
    );
  }

  await audit({
    action: "ai.maps_credential_saved",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "map_provider_credential",
    resourceId: null,
    requestId,
    // WHAT changed, never the value.
    metadata: { provider: MAPS_PROVIDER, last4: r.ultimos4, trocou: Boolean(previous?.configurada) },
  });

  const state = await mapsKeyState(admin, authz.org.orgId);
  return ok(stateBody(state), { requestId });
}

export async function DELETE(): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "ai_maps" });
  if (!authz.ok) return authz.response;

  const admin = createAdminClient();
  let removed: boolean;
  try {
    removed = await removeMapsKey(admin, authz.org.orgId);
  } catch {
    return fail("internal_error", translate("I couldn't remove the key.", authz.user.idioma), 500, { requestId });
  }
  if (removed) {
    await audit({
      action: "ai.maps_credential_removed",
      actorUserId: authz.user.id,
      organizationId: authz.org.orgId,
      resourceType: "map_provider_credential",
      resourceId: null,
      requestId,
      metadata: { provider: MAPS_PROVIDER },
    });
  }
  return ok({ provider: MAPS_PROVIDER, configurada: false, removida: removed }, { requestId });
}
