/**
 * POST /api/v1/admin/cobranca/conexao — the ONLY writer for the billing provider
 * and credentials (reseller billing spec §7a, §10).
 */
import { randomUUID } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import {
  falhaDaEscritaDePlatformAdmin,
  requirePlatformAdminEscrita,
  type PlatformAdminContext,
} from "@/lib/auth/requirePlatformAdmin";
import { chaveDoProvedor, provedorDaInstalacao, segredoDoWebhook } from "@/lib/cobranca/configuracao";
import { avisarTrocaDeChave } from "@/lib/cobranca/emails";
import { adaptador, modoDoProvedor } from "@/lib/cobranca/provedores";
import { baseDeTesteDaCobranca } from "@/lib/cobranca/provedores/base-de-teste";
import { ErroDoProvedor } from "@/lib/cobranca/provedores/contrato";
import { aplicarRegua } from "@/lib/cobranca/sincronizar";
import { urlDoWebhookDaCobranca } from "@/lib/cobranca/url";
import { PROVEDORES_DE_COBRANCA, type ProvedorDeCobranca } from "@/lib/cobranca/vocabulario";
import { encryptKey } from "@/lib/crypto/aes_gcm";
import { env } from "@/lib/env";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { estadoParaTela, gravarPelaTela, voltarAoAmbiente } from "@/lib/instalacao/config";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const bodySchema = z.strictObject({
  provedor: z.enum(PROVEDORES_DE_COBRANCA),
  chave: z.string().trim().min(10).max(300),
  confirmar_publicacao: z.boolean().optional(),
});

/** Where each provider credential is stored (encrypted; the screen sees only the last 4). */
const CREDENTIALS: Record<ProvedorDeCobranca, { chave: string; segredo: string }> = {
  stripe: { chave: "STRIPE_SECRET_KEY", segredo: "STRIPE_WEBHOOK_SECRET" },
  asaas: { chave: "ASAAS_API_KEY", segredo: "ASAAS_WEBHOOK_TOKEN" },
};

type MotivoDaRecusa = "chave_invalida" | "sem_permissao" | "provedor_fora" | "modo_divergente";
const MOTIVO_DA_RECUSA: Record<ProvedorDeCobranca, Record<MotivoDaRecusa, string>> = {
  stripe: {
    chave_invalida: "The provider didn't accept this key. Check that you copied the whole secret key.",
    sem_permissao:
      "This key isn't allowed to charge. Use the secret key, or a restricted one with access to customers, subscriptions, invoices, checkout, portal and notifications (webhooks).",
    provedor_fora: "The payment provider didn't respond. Try again in a few minutes.",
    modo_divergente: "With the test address on, only the test key works (sk_test_ or rk_test_).",
  },
  asaas: {
    chave_invalida: "Asaas didn't accept this key. Check that you copied the whole API key (it starts with $aact_).",
    sem_permissao: "This Asaas key isn't allowed to charge. Generate a new key in Asaas, under Integrations › API Keys.",
    provedor_fora: "Asaas didn't respond. Try again in a few minutes.",
    modo_divergente: "With the test address on, only the Asaas sandbox key works ($aact_hmlg_).",
  },
};

const DAY_MS = 86_400_000;

export async function POST(req: NextRequest) {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  let ctx: PlatformAdminContext;
  try {
    ctx = await requirePlatformAdminEscrita();
  } catch (err) {
    return falhaDaEscritaDePlatformAdmin(err, requestId);
  }
  const admin = createAdminClient();
  if (!(await moduloLigado(admin, "cobranca"))) return fail("not_found", "Not found", 404, { requestId });

  const body = bodySchema.safeParse(await req.json().catch(() => null));
  if (!body.success) {
    return fail("validation_failed", "Enter the provider and the secret key.", 400, { requestId, details: body.error.flatten() });
  }
  const { provedor: provider, chave: key, confirmar_publicacao: confirmPublish } = body.data;
  const names = CREDENTIALS[provider];
  // Legacy Asaas key, still valid but without an environment marker: sandbox
  // and production cannot be distinguished.
  if (provider === "asaas" && /^\$aact_(?!prod_|hmlg_)/.test(key)) {
    return fail(
      "chave_recusada",
      "This Asaas key is in the old format, without the test or production marker. Generate a new key in Asaas, under Integrations › API Keys, and paste it here.",
      422,
      { requestId, details: { motivo: "chave_formato_antigo" } },
    );
  }

  const url = urlDoWebhookDaCobranca(env.NEXT_PUBLIC_APP_URL ?? "", provider, baseDeTesteDaCobranca() !== null);
  if (!url) {
    return fail("url_publica_invalida", "Your system must be at a public https address to receive payment notifications.", 422, { requestId });
  }
  try {
    encryptKey("sonda-da-cifra");
  } catch {
    return fail(
      "unavailable",
      "Set the server encryption key (AI_CRED_AES_KEY) before connecting: without it the billing key can't be stored.",
      503,
      { requestId },
    );
  }

  const readResults = await countProviderSubscriptions(admin);
  if (readResults === "erro") return fail("internal_error", "Couldn't check the subscriptions.", 500, { requestId });
  const { contagem: count, umCliente: sampleCustomer } = readResults;
  const current = await provedorDaInstalacao();
  const payingOnCurrentProvider = current === null ? 0 : (count.get(`${current}:producao`) ?? 0);
  if (current !== null && current !== provider && payingOnCurrentProvider > 0) {
    return fail(
      "provedor_com_assinaturas",
      "There are companies really paying through the current provider. Switching providers would leave those subscriptions unreadable.",
      409,
      { requestId, details: { assinaturas_de_producao: payingOnCurrentProvider } },
    );
  }

  const ad = adaptador(provider, { chave: async () => key });
  let keyTest: Awaited<ReturnType<typeof ad.testarChave>>;
  try {
    keyTest = await ad.testarChave();
  } catch (e) {
    return providerFailure(e, requestId);
  }
  if (!keyTest.ok) return fail("chave_recusada", MOTIVO_DA_RECUSA[provider][keyTest.motivo], 422, { requestId, details: { motivo: keyTest.motivo } });
  const payingSubscriptions = count.get(`${provider}:producao`) ?? 0;
  if (keyTest.modo === "teste" && payingSubscriptions > 0) {
    return fail(
      "provedor_com_assinaturas",
      "There are companies really paying with the production key. A test key would leave those subscriptions unreadable.",
      409,
      { requestId, details: { assinaturas_de_producao: payingSubscriptions } },
    );
  }
  // Key from a DIFFERENT account at the same provider, in the same mode as existing subscribers:
  const sameMode = count.get(`${provider}:${keyTest.modo}`) ?? 0;
  const knownCustomer = sampleCustomer.get(`${provider}:${keyTest.modo}`);
  if (sameMode > 0 && knownCustomer !== undefined) {
    let exists: boolean;
    try {
      exists = await ad.clienteExiste(knownCustomer);
    } catch (e) {
      return providerFailure(e, requestId);
    }
    if (!exists) {
      void audit({
        actorUserId: ctx.user.id, actingAsPlatformAdmin: true, bypassedRls: true, resourceType: "platform_config", requestId,
        action: "cobranca.provedor_conectado",
        metadata: { provedor: provider, modo: keyTest.modo, resultado: "recusada_outra_conta", last4_novo: key.slice(-4) },
      });
      return fail(
        "chave_de_outra_conta",
        `This key belongs to another account. The ${sameMode} companies that already subscribed are on the current account and would become unreadable. Use the key from the same account.`,
        409,
        { requestId, details: { assinaturas: sameMode } },
      );
    }
  }
  const testSubscriptions = count.get(`${provider}:teste`) ?? 0;
  if (keyTest.modo === "producao" && testSubscriptions > 0 && confirmPublish !== true) {
    return fail(
      "publicacao_requer_confirmacao",
      "Companies that subscribed in test mode go back to the free trial when you publish.",
      409,
      { requestId, details: { assinaturas_de_teste: testSubscriptions } },
    );
  }

  let preparation: Awaited<ReturnType<typeof ad.prepararWebhook>>;
  try {
    preparation = await ad.prepararWebhook(url, ctx.user.email ?? "");
  } catch (e) {
    return providerFailure(e, requestId);
  }
  // Asaas without the webhook API: the adapter generated the token; the owner
  // registers it manually with the URL and events returned in the response ONCE.
  const { segredo: newSecret, automatico: automatic, webhook } =
    "segredo" in preparation
      ? { segredo: preparation.segredo, automatico: preparation, webhook: "automatico" as const }
      : { segredo: preparation.manual.segredo, automatico: null, webhook: { manual: preparation.manual } };

  const previousLast4 = (await estadoParaTela(names.chave, true)).last4;
  // Read BEFORE saving: on publish, the old test key deletes the test-mode webhook.
  const previousMode = await modoDoProvedor(provider);
  const oldKey = await chaveDoProvedor(provider);
  const previousKey = previousMode === "teste" && keyTest.modo === "producao" ? oldKey : null;
  // Read BEFORE saving: if a write fails, completed writes are restored.
  const gravacoes = [
    [names.chave, key, true, oldKey],
    [names.segredo, newSecret, true, await segredoDoWebhook(provider)],
    ["COBRANCA_PROVEDOR", provider, false, current],
  ] as const;
  const completedWrites: Array<(typeof gravacoes)[number]> = [];
  for (const g of gravacoes) {
    const [configName, value, isSecret] = g;
    const saved = await gravarPelaTela(configName, value, { ehSegredo: isSecret, ator: ctx.user.id });
    if (!saved.ok) {
      logger.error("cobranca.conexao_nao_gravada", { chave: configName, motivo: saved.motivo });
      // A new key with the old secret would read webhooks from the wrong account: undo completed writes.
      let restored = true;
      for (const [n, , secret, before] of completedWrites) {
        const rollback = before === null ? await voltarAoAmbiente(n) : await gravarPelaTela(n, before, { ehSegredo: secret, ator: ctx.user.id });
        if (!rollback.ok) {
          restored = false;
          logger.error("cobranca.conexao_nao_restaurada", { chave: n, motivo: rollback.motivo });
        }
      }
      // If rollback failed, the credential CHANGED outside the happy path: audit it and notify owners (the §7a "If this wasn't you").
      if (!restored) {
        void audit({ actorUserId: ctx.user.id, actingAsPlatformAdmin: true, bypassedRls: true, resourceType: "platform_config", requestId,
          action: "cobranca.provedor_conectado",
          metadata: { provedor: provider, modo: keyTest.modo, resultado: "gravacao_incompleta", last4_antigo: previousLast4, last4_novo: key.slice(-4) } });
        await avisarTrocaDeChave(admin, { antigo: previousLast4, novo: key.slice(-4) });
      }
      // With everything restored, the old credential and restored secret remain active: remove only the new one.
      await automatic?.desfazer().catch((e: unknown) =>
        logger.warn("cobranca.webhook_novo_nao_desfeito", { codigo: e instanceof ErroDoProvedor ? e.codigo : "desconhecido" }),
      );
      return fail(
        "internal_error",
        restored
          ? "The provider accepted the key, but it couldn't be stored. Nothing changed; connect again."
          : "The provider accepted the key, but it was only partly stored and the previous one couldn't be restored. Connect again now.",
        500,
        { requestId },
      );
    }
    completedWrites.push(g);
  }
  // If deleting old webhooks fails, they remain (rejected with 401 and counted
  // in Overview) until the next connection removes them.
  if (automatic) {
    await automatic.confirmar().catch((e: unknown) =>
      logger.warn("cobranca.webhook_antigo_nao_apagado", { codigo: e instanceof ErroDoProvedor ? e.codigo : "desconhecido" }),
    );
  } else {
    // Manual: an existing Asaas webhook at this URL (previously automatic or
    // manually registered) uses the OLD token and would loop on 401 until …
    await ad.removerWebhooks(url).catch((e: unknown) =>
      logger.warn("cobranca.webhook_manual_antigo_nao_apagado", { codigo: e instanceof ErroDoProvedor ? e.codigo : "desconhecido" }),
    );
  }
  if (previousKey !== null) {
    await adaptador(provider, { chave: async () => previousKey })
      .removerWebhooks(url)
      .catch((e: unknown) =>
        logger.warn("cobranca.webhook_de_teste_nao_apagado", { codigo: e instanceof ErroDoProvedor ? e.codigo : "desconhecido" }),
      );
  }

  // The credential has changed: audit and notify owners HERE, before publishing, which can fail.
  const actor = { actorUserId: ctx.user.id, actingAsPlatformAdmin: true, bypassedRls: true, resourceType: "platform_config", requestId };
  void audit({
    ...actor,
    action: "cobranca.provedor_conectado",
    metadata: { provedor: provider, modo: keyTest.modo, last4_antigo: previousLast4, last4_novo: key.slice(-4), webhook: automatic ? "automatico" : "manual" },
  });
  await avisarTrocaDeChave(admin, { antigo: previousLast4, novo: key.slice(-4) });

  const publication = { convertidas: 0 };
  if (keyTest.modo === "producao" && testSubscriptions > 0) {
    try {
      await publish(admin, provider, publication);
    } catch (e) {
      logger.error("cobranca.publicacao_incompleta", { erro: e instanceof Error ? e.message : "desconhecido" });
      // Converted subscriptions really changed: audit the 500 too, including the count.
      void audit({ ...actor, action: "cobranca.modo_publicado", metadata: { provedor: provider, convertidas: publication.convertidas, resultado: "publicacao_incompleta" } });
      return fail("internal_error", "The key was connected, but not all test companies went back to the free trial. Connect again to finish.", 500, { requestId });
    }
  }

  const published = publication.convertidas;
  if (published > 0) void audit({ ...actor, action: "cobranca.modo_publicado", metadata: { provedor: provider, convertidas: published } });
  // In the manual branch, the body contains the webhook token in plaintext, shown ONCE: do not cache.
  return ok({ modo: keyTest.modo, webhook, publicadas: published }, { requestId, headers: { "cache-control": "no-store, max-age=0" } });
}

function providerFailure(e: unknown, requestId: string) {
  // The adapter may throw ZodError/TypeError (invalid response shape or URL): never return a raw 500.
  if (!(e instanceof ErroDoProvedor)) {
    logger.error("cobranca.provedor_resposta_inesperada", { erro: e instanceof Error ? e.name : "desconhecido" });
    return fail("provedor_recusou", "The payment provider responded with something unexpected. Check the key and try again.", 502, { requestId });
  }
  if (e.codigo === "resource_missing" || e.codigo === "idempotency_error") {
    return fail("provedor_recusou", "The provider didn't find the requested resource or refused the repeated request. Check that the key is from the right account and try again.", 502, { requestId });
  }
  return e.transitorio
    ? fail("provedor_indisponivel", "The payment provider didn't respond. Nothing was saved; try again.", 503, { requestId })
    : fail("provedor_recusou", "The payment provider refused the request. Check the account and the key's permissions.", 502, { requestId });
}

/**
 * `${provedor}:${modo}` → row count and one customer from each group (to check
 * for a key from another account). Subscriptions with a provider may still be paid.
 */
async function countProviderSubscriptions(
  admin: SupabaseClient,
): Promise<{ contagem: Map<string, number>; umCliente: Map<string, string> } | "erro"> {
  const { data, error } = await admin
    .from("cobranca_assinaturas")
    .select("provedor, modo, provedor_cliente_id")
    .not("provedor", "is", null);
  if (error) return "erro";
  const count = new Map<string, number>();
  const sampleCustomer = new Map<string, string>();
  for (const l of (data ?? []) as Array<{ provedor: string; modo: string | null; provedor_cliente_id: string | null }>) {
    const k = `${l.provedor}:${l.modo}`;
    count.set(k, (count.get(k) ?? 0) + 1);
    if (l.provedor_cliente_id && !sampleCustomer.has(k)) sampleCustomer.set(k, l.provedor_cliente_id);
  }
  return { contagem: count, umCliente: sampleCustomer };
}

/**
 * D-7: test subscribers return to the free trial for the plan's duration; the dunning schedule reactivates suspended companies.
 * Increment `completed` on each conversion so a partial failure still reports how many changed.
 */
async function publish(admin: SupabaseClient, provider: ProvedorDeCobranca, completed: { convertidas: number }): Promise<void> {
  const { data, error } = await admin
    .from("cobranca_assinaturas")
    .select("organization_id, plano_id")
    .eq("provedor", provider)
    .eq("modo", "teste");
  if (error) throw new Error(`unreadable test subscriptions (${error.code ?? "sem_codigo"})`);
  const rows = (data ?? []) as Array<{ organization_id: string; plano_id: string }>;
  if (rows.length === 0) return;
  const { data: plans, error: plansError } = await admin
    .from("cobranca_planos")
    .select("id, trial_dias")
    .in("id", [...new Set(rows.map((l) => l.plano_id))]);
  if (plansError) throw new Error(`unreadable plans (${plansError.code ?? "sem_codigo"})`);
  const days = new Map(((plans ?? []) as Array<{ id: string; trial_dias: number }>).map((p) => [p.id, p.trial_dias]));
  for (const l of rows) {
    const now = new Date();
    const { data: converted, error: conversionError } = await admin
      .from("cobranca_assinaturas")
      .update({
        estado: "trial",
        trial_ate: new Date(now.getTime() + (days.get(l.plano_id) ?? 0) * DAY_MS).toISOString(),
        provedor: null, modo: null, provedor_cliente_id: null, provedor_assinatura_id: null,
        checkout_url: null, checkout_expira_em: null, vencida_desde: null, proximo_vencimento: null,
        ultimo_aviso: null, ultimo_aviso_em: null, link_de_pagamento: null, relida_em: null,
        assinaturas_vivas: 0, cancela_no_fim: false, ultimo_erro: null, ultimo_erro_em: null,
        updated_at: now.toISOString(),
      })
      .eq("organization_id", l.organization_id)
      .eq("modo", "teste")
      .select("organization_id")
      .maybeSingle();
    if (conversionError) throw new Error(`conversion failed (${conversionError.code ?? "sem_codigo"})`);
    if (!converted) continue;
    completed.convertidas += 1;
    await aplicarRegua(admin, l.organization_id);
  }
}
