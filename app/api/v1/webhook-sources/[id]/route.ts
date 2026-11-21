import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * PATCH  /api/v1/webhook-sources/[id] — atualiza campos (inclui is_active — switch da UI).
 * DELETE /api/v1/webhook-sources/[id] — remove a fonte.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail, noContent } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { autoriaDaMudanca } from "@/lib/operacao/autoria";
import { updateWebhookSourceSchema } from "@/lib/schemas";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { opcaoSemAssinatura } from "@/lib/webhooks/assinatura-autorizacao";
import { decryptWebhookSecret, encryptWebhookSecret } from "@/lib/webhooks/secrets";
import { paginaDoToken } from "@/lib/leads/lead-ads/respostas-na-meta";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

/** A frase de cada opção que exige assinatura (#2316). */
const FRASE_DA_OPCAO_SEM_ASSINATURA = {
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
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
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

  // O resto da fonte (nome, funil, etapa, opções) é do `manager`, como sempre
  // foi. O que entra aqui é CREDENCIAL e ROTEAMENTO:
  const tocaCredencialDaPagina =
    parsed.data.meta_page_id !== undefined ||
    parsed.data.meta_page_token !== undefined ||
    parsed.data.meta_lead_retrieval !== undefined;
  if (tocaCredencialDaPagina) {
    const authzAdmin = await requireRole("admin", { requestId, resource: "webhook_sources" });
    if (!authzAdmin.ok) return authzAdmin.response;
  }

  // As opções que dependem de prova de origem (#2316, #3101) recusam pelo mesmo
  // lugar — e cada uma com a própria frase:
  const opcaoQuePedeAssinatura = opcaoSemAssinatura(existing, parsed.data);
  if (opcaoQuePedeAssinatura) {
    return fail(
      "signature_required",
      t(FRASE_DA_OPCAO_SEM_ASSINATURA[opcaoQuePedeAssinatura]),
      422,
      { requestId },
    );
  }

  // secret plaintext do input vira secret_encrypted (migration 0041); a coluna
  // em claro não existe mais. `secret: null` remove o segredo da fonte.
  const { secret: patchedSecret, meta_page_token: patchedPageToken, ...restPatch } = parsed.data;

  // A BUSCA NÃO LIGA SEM TOKEN. A opção promete buscar as respostas; sem
  // credencial ela só produziria um `sem_token_da_pagina` por lead.
  const buscaFicariaLigada = restPatch.meta_lead_retrieval ?? (existing.meta_lead_retrieval === true);
  const tokenFicariaGravado =
    patchedPageToken === undefined
      ? existing.meta_page_token_encrypted !== null
      : patchedPageToken !== null;
  if (buscaFicariaLigada && !tokenFicariaGravado) {
    return fail(
      "token_required",
      t(
        "Paste the page token before turning on lead fetching. Without it, the filled-form notification arrives without name, phone and email and no lead comes in.",
      ),
      422,
      { requestId },
    );
  }

  // O lead é roteado pela página (rota `webhooks/meta-lead-ads`), então uma
  // página declarada sem prova mandaria para esta fonte os avisos de quem é dono …
  const tokenMuda = patchedPageToken !== undefined;
  const paginaMuda = restPatch.meta_page_id !== undefined;
  if (tokenMuda || paginaMuda) {
    const paginaFicaria = paginaMuda ? (restPatch.meta_page_id ?? null) : (existing.meta_page_id as string | null);
    const precisaLer = tokenMuda ? patchedPageToken !== null : paginaFicaria !== null;
    if (precisaLer) {
      const tokenEmClaro = tokenMuda
        ? patchedPageToken
        : existing.meta_page_token_encrypted
          ? await decryptWebhookSecret(createAdminClient(), existing.meta_page_token_encrypted as string)
          : null;
      if (!tokenEmClaro) {
        return fail(
          "token_required",
          t("Paste the page token before linking the page: that's how we check the page belongs to this source."),
          422,
          { requestId },
        );
      }
      const lida = await paginaDoToken(tokenEmClaro);
      if (!lida.ok) {
        return fail(
          "page_token_unverified",
          t("We couldn't confirm this token with Meta. Check that you copied the whole page token and that it's still valid."),
          422,
          { requestId, details: { motivo: lida.motivo, detalhe: lida.detalhe ?? null } },
        );
      }
      if (paginaFicaria !== null && paginaFicaria !== lida.pageId) {
        return fail(
          "page_mismatch",
          t("The pasted token belongs to another page. Leave the page field blank to use the token's page, or paste this page's token."),
          422,
          { requestId, details: { pagina_do_token: lida.pageId } },
        );
      }
      if (paginaFicaria === null) restPatch.meta_page_id = lida.pageId;
    } else if (paginaFicaria !== null) {
      return fail(
        "token_required",
        t("To remove the token, also remove the page: without the token, there's no way to check that the page belongs to this source."),
        422,
        { requestId },
      );
    }
  }
  // A autoria vai junto de TODA escrita, pelo mesmo helper que o agente usa:
  const patch: Record<string, unknown> = {
    ...restPatch,
    updated_at: new Date().toISOString(),
    ...autoriaDaMudanca({ type: "user", id: user.id, role: activeOrg.role }),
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

  // O token da página, pela MESMA cifra e com a MESMA recusa: sem chave mestra,
  // 422 e a frase que manda rodar o update.sh. Nunca texto claro na coluna.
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

  // A página, o token e a busca só mudam pelo cliente do SERVIDOR:
  const escritor = tocaCredencialDaPagina ? createAdminClient() : supabase;
  const { data: updated, error: updErr } = await escritor
    .from("webhook_sources")
    .update(patch)
    .eq("id", id)
    .eq("organization_id", activeOrg.orgId)
    .select("*")
    .single();
  if (updErr) {
    // Página já reivindicada por outra fonte (`uniq_webhook_sources_meta_page`,
    // migration 9320). É 409 e não 500:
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
    // Nunca gravar o valor do secret no audit log — só o fato da troca.
    metadata: {
      ...restPatch,
      ...(patchedSecret !== undefined ? { secret_changed: true } : {}),
      ...(patchedPageToken !== undefined ? { meta_page_token_changed: true } : {}),
    },
  });

  // `meta_page_token_encrypted` nunca volta: a leitura diz que existe
  // (`has_meta_page_token`), como já faz com o segredo da fonte.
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
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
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

  const { error: delErr } = await supabase.from("webhook_sources").delete().eq("id", id);
  if (delErr) return fail("internal_error", delErr.message, 500, { requestId });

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
