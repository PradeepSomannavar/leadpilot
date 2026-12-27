import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * PATCH  /api/v1/webhook-sources/[id] — updates fields (including is_active — the UI switch).
 * DELETE /api/v1/webhook-sources/[id] — removes the source.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail, noContent } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { changeAuthorship } from "@/lib/operations/authorship";
import { updateWebhookSourceSchema } from "@/lib/schemas";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { optionWithoutSignature } from "@/lib/webhooks/subscription-authorization";
import { decryptWebhookSecret, encryptWebhookSecret } from "@/lib/webhooks/secrets";
import { pageForToken } from "@/lib/leads/lead-ads/replies-in-meta";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

/** Message for each option that requires a signature (#2316). */
const UNSIGNED_OPTION_TEXT = {
  ai: "Configure the source signature before authorizing AI. To remove the signature, first turn off AI authorization.",
  update_lead:
    "Set up the source signature before letting the integration update the card. To remove the signature, first turn off updating by external_id.",
  reuse_lead:
    "Set up the source signature before reusing the contact's open card. To remove the signature, first turn off reusing the open card.",
} as const;

interface RouteCtx {
  params: Promise<{ id: string }>;
}

export async function PATCH(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;
  const authz = await requireRole("manager", { requestId, resource: "webhook_sources" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { user, org: activeOrg } = authz;

  let raw: unknown = {};
  try {
    raw = await req.json();
  } catch {
    raw = {};
  }
  const parsed = updateWebhookSourceSchema.safeParse(raw);
  if (!parsed.success) {
    return fail("invalid_request", t("Invalid data."), 400, {
      requestId,
      details: parsed.error.flatten(),
    });
  }

  const supabase = await createClient();
  const { data: existing, error: fetchErr } = await supabase
    .from("webhook_sources")
    .select(
      "id, authorize_ai_on_capture, update_existing_lead_on_capture, reuse_open_lead_on_capture, secret_encrypted, meta_page_id, meta_page_token_encrypted, meta_lead_retrieval",
    )
    .eq("id", id)
    .eq("organization_id", activeOrg.orgId)
    .maybeSingle();
  if (fetchErr) return fail("internal_error", fetchErr.message, 500, { requestId });
  if (!existing) return fail("not_found", t("Source not found."), 404, { requestId });

  // The rest of the source (name, pipeline, stage, options) still belongs
  // to the `manager`. This section covers CREDENTIALS and ROUTING:
  const updatesPageCredential =
    parsed.data.meta_page_id !== undefined ||
    parsed.data.meta_page_token !== undefined ||
    parsed.data.meta_lead_retrieval !== undefined;
  if (updatesPageCredential) {
    const authzAdmin = await requireRole("admin", { requestId, resource: "webhook_sources" });
    if (!authzAdmin.ok) return authzAdmin.response;
  }

  // Options requiring proof of origin (#2316, #3101) are rejected in the same
  // place, each with its own message:
  const optionRequiringSignature = optionWithoutSignature(existing, parsed.data);
  if (optionRequiringSignature) {
    return fail(
      "signature_required",
      t(UNSIGNED_OPTION_TEXT[optionRequiringSignature]),
      422,
      { requestId },
    );
  }

  // The plaintext input secret becomes secret_encrypted (migration 0041); the plaintext
  // column no longer exists. `secret: null` removes the secret from the source.
  const { secret: patchedSecret, meta_page_token: patchedPageToken, ...restPatch } = parsed.data;

  // FETCHING CANNOT BE ENABLED WITHOUT A TOKEN. The option promises to fetch answers;
  // without credentials it would only produce one `sem_token_da_pagina` per lead.
  const fetchingWouldBeEnabled = restPatch.meta_lead_retrieval ?? (existing.meta_lead_retrieval === true);
  const tokenWouldBeStored =
    patchedPageToken === undefined
      ? existing.meta_page_token_encrypted !== null
      : patchedPageToken !== null;
  if (fetchingWouldBeEnabled && !tokenWouldBeStored) {
    return fail(
      "token_required",
      t(
        "Paste the page token before turning on lead fetching. Without it, the filled-form notification arrives without name, phone and email and no lead comes in.",
      ),
      422,
      { requestId },
    );
  }

  // Leads are routed by page (the `webhooks/meta-lead-ads` route), so declaring a
  // page without proof would send the owner's notifications to this source …
  const tokenChanges = patchedPageToken !== undefined;
  const pageChanges = restPatch.meta_page_id !== undefined;
  if (tokenChanges || pageChanges) {
    const resultingPage = pageChanges ? (restPatch.meta_page_id ?? null) : (existing.meta_page_id as string | null);
    const needsRead = tokenChanges ? patchedPageToken !== null : resultingPage !== null;
    if (needsRead) {
      const plaintextToken = tokenChanges
        ? patchedPageToken
        : existing.meta_page_token_encrypted
          ? await decryptWebhookSecret(createAdminClient(), existing.meta_page_token_encrypted as string)
          : null;
      if (!plaintextToken) {
        return fail(
          "token_required",
          t("Paste the page token before linking the page: that's how we check the page belongs to this source."),
          422,
          { requestId },
        );
      }
      const readRecord = await pageForToken(plaintextToken);
      if (!readRecord.ok) {
        return fail(
          "page_token_unverified",
          t("We couldn't confirm this token with Meta. Check that you copied the whole page token and that it's still valid."),
          422,
          { requestId, details: { motivo: readRecord.motivo, detalhe: readRecord.detalhe ?? null } },
        );
      }
      if (resultingPage !== null && resultingPage !== readRecord.pageId) {
        return fail(
          "page_mismatch",
          t("The pasted token belongs to another page. Leave the page field blank to use the token's page, or paste this page's token."),
          422,
          { requestId, details: { pagina_do_token: readRecord.pageId } },
        );
      }
      if (resultingPage === null) restPatch.meta_page_id = readRecord.pageId;
    } else if (resultingPage !== null) {
      return fail(
        "token_required",
        t("To remove the token, also remove the page: without the token, there's no way to check that the page belongs to this source."),
        422,
        { requestId },
      );
    }
  }
  // Include authorship with EVERY write, using the same helper as the agent:
  const patch: Record<string, unknown> = {
    ...restPatch,
    updated_at: new Date().toISOString(),
    ...changeAuthorship({ type: "user", id: user.id, role: activeOrg.role }),
  };
  if (patchedSecret !== undefined) {
    if (patchedSecret === null) {
      patch.secret_encrypted = null;
    } else {
      const enc = await encryptWebhookSecret(createAdminClient(), patchedSecret);
      if (enc === null) {
        return fail(
          "encryption_unavailable",
          t("Couldn't securely save the secret: this installation's encryption key isn't active. Whoever administers the server can fix it by running update.sh, which generates and activates the key."),
          422,
          { requestId },
        );
      }
      patch.secret_encrypted = enc;
    }
  }

  // Use the SAME encryption for the page token, and reject for the SAME reason:
  // without a master key, return 422 and direct the operator to run update.sh. Never store plaintext.
  if (patchedPageToken !== undefined) {
    if (patchedPageToken === null) {
      patch.meta_page_token_encrypted = null;
    } else {
      const enc = await encryptWebhookSecret(createAdminClient(), patchedPageToken);
      if (enc === null) {
        return fail(
          "encryption_unavailable",
          t(
            "Couldn't store the page token securely: this installation's encryption key isn't active. Whoever administers the server fixes it by running update.sh, which generates and activates the key.",
          ),
          422,
          { requestId },
        );
      }
      patch.meta_page_token_encrypted = enc;
    }
  }

  // The page, token, and fetching setting can change only through the SERVER client:
  const writeClient = updatesPageCredential ? createAdminClient() : supabase;
  const { data: updated, error: updErr } = await writeClient
    .from("webhook_sources")
    .update(patch)
    .eq("id", id)
    .eq("organization_id", activeOrg.orgId)
    .select("*")
    .single();
  if (updErr) {
    // Page already claimed by another source (`uniq_webhook_sources_meta_page`,
    // migration 9320). This is 409, not 500:
    if (updErr.code === "23505" && restPatch.meta_page_id !== undefined && restPatch.meta_page_id !== null) {
      return fail(
        "conflict",
        t(
          "This page is already linked to another lead source. Turn it off there before turning it on here — two destinations for the same page would write the lead into the wrong company.",
        ),
        409,
        { requestId },
      );
    }
    return fail("internal_error", updErr.message, 500, { requestId });
  }

  void audit({
    action: "webhook.source_updated",
    actorUserId: user.id,
    organizationId: activeOrg.orgId,
    resourceType: "webhook_source",
    resourceId: id,
    requestId,
    // Never record the secret value in the audit log, only the fact that it changed.
    metadata: {
      ...restPatch,
      ...(patchedSecret !== undefined ? { secret_changed: true } : {}),
      ...(patchedPageToken !== undefined ? { meta_page_token_changed: true } : {}),
    },
  });

  // `meta_page_token_encrypted` is never returned. Reads report its presence
  // (`has_meta_page_token`), as they already do for the source secret.
  const {
    secret_encrypted: encAfter,
    meta_page_token_encrypted: pageTokenAfter,
    ...updatedPublic
  } = updated as Record<string, unknown>;
  return ok(
    {
      ...updatedPublic,
      has_secret: encAfter !== null,
      has_meta_page_token: pageTokenAfter !== null && pageTokenAfter !== undefined,
    },
    { requestId },
  );
}

export async function DELETE(_req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;
  const authz = await requireRole("manager", { requestId, resource: "webhook_sources" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { user, org: activeOrg } = authz;

  const supabase = await createClient();
  const { data: existing, error: fetchErr } = await supabase
    .from("webhook_sources")
    .select("id")
    .eq("id", id)
    .eq("organization_id", activeOrg.orgId)
    .maybeSingle();
  if (fetchErr) return fail("internal_error", fetchErr.message, 500, { requestId });
  if (!existing) return fail("not_found", t("Source not found."), 404, { requestId });

  const { error: deleteError } = await supabase.from("webhook_sources").delete().eq("id", id);
  if (deleteError) return fail("internal_error", deleteError.message, 500, { requestId });

  void audit({
    action: "webhook.source_deleted",
    actorUserId: user.id,
    organizationId: activeOrg.orgId,
    resourceType: "webhook_source",
    resourceId: id,
    requestId,
  });

  return noContent(requestId);
}
