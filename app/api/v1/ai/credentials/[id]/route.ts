import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * PATCH  /api/v1/ai/credentials/:id (admin) — rotates the key IN PLACE
 * DELETE /api/v1/ai/credentials/:id (admin)
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import type { ProvedorComChave } from "@/lib/ai/pontos/provedores";
import { rotacionarCredencial } from "@/lib/ai/credenciais/guardar";
import { PROVEDOR_POR_ASSINATURA } from "@/lib/ai/pontos/provedores";
import { gravarConfigDoJev, lerConfigDoJev } from "@/lib/ai/decisao/config";
import { credencialEmUsoPeloJev } from "@/lib/ai/decisao/credencial";
import { ORIGENS_DO_JEV, provedorDaCredencial } from "@/lib/ai/decisao/origem";
import { logger } from "@/lib/logger";
import {
  versoesCongeladas,
  versoesQueBloqueiam,
  type VersaoQueBloqueia,
  type VersaoVinculada,
} from "@/lib/ai/credenciais/uso";
import { createAdminClient } from "@/lib/supabase/admin";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

const SAFE_COLUMNS =
  "id, organization_id, provider, label, api_key_last4, validated_at, validation_error, models_available, is_active, created_by, created_at, updated_at";

// The same format as POST: provider does NOT enter — switching providers isn't rotating the
// key, it's another credential (the screen groups by provider). At least one field.
const patchSchema = z
  .object({
    api_key: z.string().trim().min(8).max(2048).optional(),
    label: z.string().trim().min(1).max(80).optional(),
  })
  .refine((v) => v.api_key !== undefined || v.label !== undefined, {
    message: "Enter the new key or the label.",
  });

/** How many names fit in the sentence before it becomes "and N more". */
const NAME_LIMIT = 5;

function versionName(v: VersaoQueBloqueia): string {
  if (!v.agentName) return `versão ${v.versionNumber ?? "no number"}`;
  return v.versionNumber != null ? `${v.agentName} v${v.versionNumber}` : v.agentName;
}

/**
 * The refusal sentence. It says WHERE the use is (agent + version) and what the way out
 * IS — not the one that would be nice to exist.
 */
function describeBlock(versions: VersaoQueBloqueia[]): string {
  const n = versions.length;
  const names = versions.slice(0, NAME_LIMIT).map(versionName);
  const remaining = n - names.length;
  const list = remaining > 0 ? `${names.join(", ")} and ${remaining} more` : names.join(", ");
  const subject = n === 1 ? "1 agent version" : `${n} agent versions`;
  const opening = `This key is in use by ${subject} (${list}).`;

  const frozen = versoesCongeladas(versions);

  if (frozen.length === 0) {
    const action =
      n === 1 ? "Point that version to another key" : "Point those versions to another key";
    const damage =
      n === 1
        ? "deleting the version would destroy the agent and its history"
        : "deleting the versions would destroy the agents and their history";
    return `${opening} ${action} before deleting — ${damage}.`;
  }

  const which = frozen.slice(0, NAME_LIMIT).map(versionName);
  const more = frozen.length - which.length;
  const where = more > 0 ? `${which.join(", ")} and ${more} more` : which.join(", ");
  const howMany =
    frozen.length === 1
      ? n === 1
        ? "It's already out of draft"
        : "1 of them is already out of draft"
      : `${frozen.length} of them are already out of draft`;
  const excerpt = frozen.length < n ? ` (${where})` : "";

  return (
    `${opening} ${howMany}${excerpt}: a version out of draft is frozen — the database refuses even to change its key (immutability trigger), so there's no way to repoint or delete it without losing the history. This credential can't be deleted while that ${(frozen.length < n ? "history exists. Repointing the draft version doesn't unlock the deletion. " : "history exists. ")}The way out is "Edit credential": the new key (or just the label) goes into the SAME credential, the versions' link stays valid and the next conversation already uses the new key. If the key leaked, revoke it in the provider's dashboard.`
  );
}

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;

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

  const parsed = patchSchema.safeParse(rawBody);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid fields."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }
  const input = parsed.data;

  const admin = createAdminClient();

  // The org comes from the cookie/role (`requireRole`), never from the body — and the filter in the
  // fetch confirms the id belongs to it before any write.
  const { data: cred, error: fetchErr } = await admin
    .from("ai_provider_credentials")
    .select("id, organization_id, provider, label, api_key_last4")
    .eq("id", id)
    .maybeSingle();

  if (fetchErr) {
    return fail("internal_error", "Error querying credential.", 500, { requestId });
  }
  if (!cred || cred.organization_id !== activeOrg.orgId) {
    return fail("not_found", t("Credential not found."), 404, { requestId });
  }

  // THE SUBSCRIPTION LOGIN BRANCH (#1672, item 3): this row stores the
  // company account's token pair, and the place to swap it is the …
  if (cred.provider === PROVEDOR_POR_ASSINATURA && input.api_key !== undefined) {
    return fail(
      "validation_failed",
      t(
        "This credential stores the company's subscription login, not an API key. Use Connect or Disconnect on the Credentials screen.",
      ),
      422,
      { requestId },
    );
  }

  const result = await rotacionarCredencial({
    admin,
    orgId: activeOrg.orgId,
    userId: authUser.id,
    credentialId: id,
    provider: cred.provider as ProvedorComChave,
    ...(input.api_key !== undefined ? { apiKey: input.api_key } : {}),
    ...(input.label !== undefined ? { label: input.label } : {}),
    requestId,
  });

  if (!result.ok) {
    if (result.motivo === "label_em_uso") {
      return fail(
        "label_already_used",
        t("A key from this provider with this name already exists. Give it a different name."),
        409,
        { requestId },
      );
    }
    if (result.motivo === "nao_encontrada") {
      return fail("not_found", t("Credential not found."), 404, { requestId });
    }
    return fail("internal_error", "Error updating credential.", 500, { requestId });
  }

  // As in POST: the response comes from the safe view, which never exposes an encrypted field.
  const { data: updated } = await admin
    .from("ai_provider_credentials_safe")
    .select(SAFE_COLUMNS)
    .eq("id", id)
    .single();

  return ok(updated, { requestId });
}

export async function DELETE(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;

  const authz = await requireRole("admin", { requestId, resource: "ai_credentials" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { user: authUser, org: activeOrg } = authz;

  const admin = createAdminClient();

  const { data: cred, error: fetchErr } = await admin
    .from("ai_provider_credentials")
    .select("id, organization_id, provider, label, api_key_last4")
    .eq("id", id)
    .maybeSingle();

  if (fetchErr) {
    return fail("internal_error", "Error querying credential.", 500, { requestId });
  }
  if (!cred || cred.organization_id !== activeOrg.orgId) {
    return fail("not_found", t("Credential not found."), 404, { requestId });
  }

  // What the `ON DELETE RESTRICT` FK sees: ANY version that points to the
  // credential — draft, superseded, from an archived agent.
  const { data: linked, error: linkErr } = await admin
    .from("ai_agent_versions")
    .select(
      "id, credential_id, version_number, status, ai_agents!ai_agent_versions_agent_id_fkey!inner(id, name, archived_at, published_version_id)",
    )
    .eq("credential_id", id)
    .eq("organization_id", activeOrg.orgId);

  if (linkErr) {
    return fail("internal_error", "Error verifying credential usage.", 500, { requestId });
  }

  const blocking = versoesQueBloqueiam((linked ?? []) as unknown as VersaoVinculada[])[id] ?? [];

  if (blocking.length > 0) {
    return fail("credential_in_use", t(describeBlock(blocking)), 409, {
      requestId,
      details: {
        count: blocking.length,
        // How many no longer accept repointing (published/superseded):
        immutable_count: versoesCongeladas(blocking).length,
        versions: blocking.map((v) => ({
          version_id: v.versionId,
          version_number: v.versionNumber,
          status: v.status,
          agent_name: v.agentName,
        })),
      },
    });
  }

  const { error: deleteError } = await admin
    .from("ai_provider_credentials")
    .delete()
    .eq("id", id)
    .eq("organization_id", activeOrg.orgId);

  if (deleteError) {
    if (deleteError.code === "23503") {
      // Race: a version started using the key between the check and the delete.
      // It no longer says "remove versions" — it repeats the right path.
      return fail(
        "credential_in_use",
        t(
          "An agent version just started using this key. Reload the page and try again — if the use is intentional, the way out is Edit credential, which keeps the versions already using this key valid.",
        ),
        409,
        { requestId },
      );
    }
    return fail("internal_error", "Error deleting credential.", 500, { requestId });
  }

  await audit({
    action: "ai.credential_deleted",
    actorUserId: authUser.id,
    organizationId: activeOrg.orgId,
    resourceType: "ai_provider_credential",
    resourceId: id,
    requestId,
    metadata: { provider: cred.provider, label: cred.label, last4: cred.api_key_last4 },
  });

  const jevTurnedOff =
    ORIGENS_DO_JEV.some((o) => provedorDaCredencial(o) === cred.provider)
      ? await turnOffJevIfLeftWithoutKey({
          admin,
          provedorExcluido: cred.provider,
          orgId: activeOrg.orgId,
          actorUserId: authUser.id,
          requestId,
        })
      : false;

  return ok({ id, deleted: true, jev_desligado: jevTurnedOff }, { requestId });
}

/**
 * Jev's key doesn't block deletion (no agent version points to
 * it), but without a capable key Jev measures nothing.
 */
async function turnOffJevIfLeftWithoutKey(p: {
  admin: ReturnType<typeof createAdminClient>;
  provedorExcluido: string;
  orgId: string;
  actorUserId: string;
  requestId: string;
}): Promise<boolean> {
  const [orgRes, credsRes] = await Promise.all([
    p.admin.from("organizations").select("settings").eq("id", p.orgId).maybeSingle(),
    p.admin
      .from("ai_provider_credentials")
      .select("provider, is_active, validated_at, created_at")
      .eq("organization_id", p.orgId)
      .eq("provider", p.provedorExcluido)
      .eq("is_active", true),
  ]);
  if (orgRes.error || credsRes.error) {
    logger.warn("jev: não deu para conferir se a chave excluída era a última", {
      requestId: p.requestId,
      organizationId: p.orgId,
    });
    return false;
  }
  const config = lerConfigDoJev(orgRes.data?.settings);
  if (!config.ligado) return false;
  // The deleted key only weighs if it's from the provider the Jev ORIGIN consumes: the
  // old TypeSafe of whoever answers for OpenRouter turns nothing off.
  if (provedorDaCredencial(config.origem) !== p.provedorExcluido) return false;
  if (credencialEmUsoPeloJev(credsRes.data ?? [], config.origem) !== null) return false;

  const stored = await gravarConfigDoJev({
    admin: p.admin,
    orgId: p.orgId,
    actorUserId: p.actorUserId,
    mudanca: { ligado: false },
  });
  if (!stored.ok) {
    logger.warn("jev: a última chave foi excluída e o interruptor não foi desligado", {
      requestId: p.requestId,
      organizationId: p.orgId,
      motivo: stored.motivo,
    });
    return false;
  }

  await audit({
    action: "ai.jev.desligado",
    organizationId: p.orgId,
    actorUserId: p.actorUserId,
    resourceType: "organization",
    resourceId: p.orgId,
    requestId: p.requestId,
    metadata: { modo: stored.config.modo, motivo: "chave_excluida" },
  });
  return true;
}
