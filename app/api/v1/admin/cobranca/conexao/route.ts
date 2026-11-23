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

const corpoSchema = z.strictObject({
  provedor: z.enum(PROVEDORES_DE_COBRANCA),
  chave: z.string().trim().min(10).max(300),
  confirmar_publicacao: z.boolean().optional(),
});

/** Where each provider credential is stored (encrypted; the screen sees only the last 4). */
const CREDENCIAIS: Record<ProvedorDeCobranca, { chave: string; segredo: string }> = {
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

const DIA_MS = 86_400_000;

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

  const corpo = corpoSchema.safeParse(await req.json().catch(() => null));
  if (!corpo.success) {
    return fail("validation_failed", "Enter the provider and the secret key.", 400, { requestId, details: corpo.error.flatten() });
  }
  const { provedor, chave, confirmar_publicacao } = corpo.data;
  const nomes = CREDENCIAIS[provedor];
  // Legacy Asaas key, still valid but without an environment marker: sandbox
  // and production cannot be distinguished.
  if (provedor === "asaas" && /^\$aact_(?!prod_|hmlg_)/.test(chave)) {
    return fail(
      "chave_recusada",
      "This Asaas key is in the old format, without the test or production marker. Generate a new key in Asaas, under Integrations › API Keys, and paste it here.",
      422,
      { requestId, details: { motivo: "chave_formato_antigo" } },
    );
  }

  const url = urlDoWebhookDaCobranca(env.NEXT_PUBLIC_APP_URL ?? "", provedor, baseDeTesteDaCobranca() !== null);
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

  const lidas = await contarAssinaturasComProvedor(admin);
  if (lidas === "erro") return fail("internal_error", "Couldn't check the subscriptions.", 500, { requestId });
  const { contagem, umCliente } = lidas;
  const atual = await provedorDaInstalacao();
  const pagasNoAtual = atual === null ? 0 : (contagem.get(`${atual}:producao`) ?? 0);
  if (atual !== null && atual !== provedor && pagasNoAtual > 0) {
    return fail(
      "provedor_com_assinaturas",
      "There are companies really paying through the current provider. Switching providers would leave those subscriptions unreadable.",
      409,
      { requestId, details: { assinaturas_de_producao: pagasNoAtual } },
    );
  }

  const ad = adaptador(provedor, { chave: async () => chave });
  let teste: Awaited<ReturnType<typeof ad.testarChave>>;
  try {
    teste = await ad.testarChave();
  } catch (e) {
    return falhaDoProvedor(e, requestId);
  }
  if (!teste.ok) return fail("chave_recusada", MOTIVO_DA_RECUSA[provedor][teste.motivo], 422, { requestId, details: { motivo: teste.motivo } });
  const pagas = contagem.get(`${provedor}:producao`) ?? 0;
  if (teste.modo === "teste" && pagas > 0) {
    return fail(
      "provedor_com_assinaturas",
      "There are companies really paying with the production key. A test key would leave those subscriptions unreadable.",
      409,
      { requestId, details: { assinaturas_de_producao: pagas } },
    );
  }
  // Key from a DIFFERENT account at the same provider, in the same mode as existing subscribers:
  const mesmoModo = contagem.get(`${provedor}:${teste.modo}`) ?? 0;
  const clienteConhecido = umCliente.get(`${provedor}:${teste.modo}`);
  if (mesmoModo > 0 && clienteConhecido !== undefined) {
    let existe: boolean;
    try {
      existe = await ad.clienteExiste(clienteConhecido);
    } catch (e) {
      return falhaDoProvedor(e, requestId);
    }
    if (!existe) {
      void audit({
        actorUserId: ctx.user.id, actingAsPlatformAdmin: true, bypassedRls: true, resourceType: "platform_config", requestId,
        action: "cobranca.provedor_conectado",
        metadata: { provedor, modo: teste.modo, resultado: "recusada_outra_conta", last4_novo: chave.slice(-4) },
      });
      return fail(
        "chave_de_outra_conta",
        `This key belongs to another account. The ${mesmoModo} companies that already subscribed are on the current account and would become unreadable. Use the key from the same account.`,
        409,
        { requestId, details: { assinaturas: mesmoModo } },
      );
    }
  }
  const deTeste = contagem.get(`${provedor}:teste`) ?? 0;
  if (teste.modo === "producao" && deTeste > 0 && confirmar_publicacao !== true) {
    return fail(
      "publicacao_requer_confirmacao",
      "Companies that subscribed in test mode go back to the free trial when you publish.",
      409,
      { requestId, details: { assinaturas_de_teste: deTeste } },
    );
  }

  let preparo: Awaited<ReturnType<typeof ad.prepararWebhook>>;
  try {
    preparo = await ad.prepararWebhook(url, ctx.user.email ?? "");
  } catch (e) {
    return falhaDoProvedor(e, requestId);
  }
  // Asaas without the webhook API: the adapter generated the token; the owner
  // registers it manually with the URL and events returned in the response ONCE.
  const { segredo: segredoNovo, automatico, webhook } =
    "segredo" in preparo
      ? { segredo: preparo.segredo, automatico: preparo, webhook: "automatico" as const }
      : { segredo: preparo.manual.segredo, automatico: null, webhook: { manual: preparo.manual } };

  const last4Antigo = (await estadoParaTela(nomes.chave, true)).last4;
  // Read BEFORE saving: on publish, the old test key deletes the test-mode webhook.
  const modoAnterior = await modoDoProvedor(provedor);
  const chaveVelha = await chaveDoProvedor(provedor);
  const chaveAnterior = modoAnterior === "teste" && teste.modo === "producao" ? chaveVelha : null;
  // Read BEFORE saving: if a write fails, completed writes are restored.
  const gravacoes = [
    [nomes.chave, chave, true, chaveVelha],
    [nomes.segredo, segredoNovo, true, await segredoDoWebhook(provedor)],
    ["COBRANCA_PROVEDOR", provedor, false, atual],
  ] as const;
  const gravadas: Array<(typeof gravacoes)[number]> = [];
  for (const g of gravacoes) {
    const [nome, valor, ehSegredo] = g;
    const gravado = await gravarPelaTela(nome, valor, { ehSegredo, ator: ctx.user.id });
    if (!gravado.ok) {
      logger.error("cobranca.conexao_nao_gravada", { chave: nome, motivo: gravado.motivo });
      // A new key with the old secret would read webhooks from the wrong account: undo completed writes.
      let restaurada = true;
      for (const [n, , segredo, antes] of gravadas) {
        const volta = antes === null ? await voltarAoAmbiente(n) : await gravarPelaTela(n, antes, { ehSegredo: segredo, ator: ctx.user.id });
        if (!volta.ok) {
          restaurada = false;
          logger.error("cobranca.conexao_nao_restaurada", { chave: n, motivo: volta.motivo });
        }
      }
      // If rollback failed, the credential CHANGED outside the happy path: audit it and notify owners (the §7a "If this wasn't you").
      if (!restaurada) {
        void audit({ actorUserId: ctx.user.id, actingAsPlatformAdmin: true, bypassedRls: true, resourceType: "platform_config", requestId,
          action: "cobranca.provedor_conectado",
          metadata: { provedor, modo: teste.modo, resultado: "gravacao_incompleta", last4_antigo: last4Antigo, last4_novo: chave.slice(-4) } });
        await avisarTrocaDeChave(admin, { antigo: last4Antigo, novo: chave.slice(-4) });
      }
      // With everything restored, the old credential and restored secret remain active: remove only the new one.
      await automatico?.desfazer().catch((e: unknown) =>
        logger.warn("cobranca.webhook_novo_nao_desfeito", { codigo: e instanceof ErroDoProvedor ? e.codigo : "desconhecido" }),
      );
      return fail(
        "internal_error",
        restaurada
          ? "The provider accepted the key, but it couldn't be stored. Nothing changed; connect again."
          : "The provider accepted the key, but it was only partly stored and the previous one couldn't be restored. Connect again now.",
        500,
        { requestId },
      );
    }
    gravadas.push(g);
  }
  // If deleting old webhooks fails, they remain (rejected with 401 and counted
  // in Overview) until the next connection removes them.
  if (automatico) {
    await automatico.confirmar().catch((e: unknown) =>
      logger.warn("cobranca.webhook_antigo_nao_apagado", { codigo: e instanceof ErroDoProvedor ? e.codigo : "desconhecido" }),
    );
  } else {
    // Manual: an existing Asaas webhook at this URL (previously automatic or
    // manually registered) uses the OLD token and would loop on 401 until …
    await ad.removerWebhooks(url).catch((e: unknown) =>
      logger.warn("cobranca.webhook_manual_antigo_nao_apagado", { codigo: e instanceof ErroDoProvedor ? e.codigo : "desconhecido" }),
    );
  }
  if (chaveAnterior !== null) {
    await adaptador(provedor, { chave: async () => chaveAnterior })
      .removerWebhooks(url)
      .catch((e: unknown) =>
        logger.warn("cobranca.webhook_de_teste_nao_apagado", { codigo: e instanceof ErroDoProvedor ? e.codigo : "desconhecido" }),
      );
  }

  // The credential has changed: audit and notify owners HERE, before publishing, which can fail.
  const quem = { actorUserId: ctx.user.id, actingAsPlatformAdmin: true, bypassedRls: true, resourceType: "platform_config", requestId };
  void audit({
    ...quem,
    action: "cobranca.provedor_conectado",
    metadata: { provedor, modo: teste.modo, last4_antigo: last4Antigo, last4_novo: chave.slice(-4), webhook: automatico ? "automatico" : "manual" },
  });
  await avisarTrocaDeChave(admin, { antigo: last4Antigo, novo: chave.slice(-4) });

  const publicacao = { convertidas: 0 };
  if (teste.modo === "producao" && deTeste > 0) {
    try {
      await publicar(admin, provedor, publicacao);
    } catch (e) {
      logger.error("cobranca.publicacao_incompleta", { erro: e instanceof Error ? e.message : "desconhecido" });
      // Converted subscriptions really changed: audit the 500 too, including the count.
      void audit({ ...quem, action: "cobranca.modo_publicado", metadata: { provedor, convertidas: publicacao.convertidas, resultado: "publicacao_incompleta" } });
      return fail("internal_error", "The key was connected, but not all test companies went back to the free trial. Connect again to finish.", 500, { requestId });
    }
  }

  const publicadas = publicacao.convertidas;
  if (publicadas > 0) void audit({ ...quem, action: "cobranca.modo_publicado", metadata: { provedor, convertidas: publicadas } });
  // In the manual branch, the body contains the webhook token in plaintext, shown ONCE: do not cache.
  return ok({ modo: teste.modo, webhook, publicadas }, { requestId, headers: { "cache-control": "no-store, max-age=0" } });
}

function falhaDoProvedor(e: unknown, requestId: string) {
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
 * `${provedor}:${modo}` → quantas linhas, e um cliente de cada (a sonda da
 * chave de outra conta). As com provedor são as que alguém ainda pode estar pagando.
 */
async function contarAssinaturasComProvedor(
  admin: SupabaseClient,
): Promise<{ contagem: Map<string, number>; umCliente: Map<string, string> } | "erro"> {
  const { data, error } = await admin
    .from("cobranca_assinaturas")
    .select("provedor, modo, provedor_cliente_id")
    .not("provedor", "is", null);
  if (error) return "erro";
  const contagem = new Map<string, number>();
  const umCliente = new Map<string, string>();
  for (const l of (data ?? []) as Array<{ provedor: string; modo: string | null; provedor_cliente_id: string | null }>) {
    const k = `${l.provedor}:${l.modo}`;
    contagem.set(k, (contagem.get(k) ?? 0) + 1);
    if (l.provedor_cliente_id && !umCliente.has(k)) umCliente.set(k, l.provedor_cliente_id);
  }
  return { contagem, umCliente };
}

/**
 * D-7: quem assinou em teste volta ao teste grátis com os dias do plano; a régua reativa quem estava suspensa.
 * Conta em `feito` a cada conversão, para que uma falha no meio ainda diga quantas mudaram.
 */
async function publicar(admin: SupabaseClient, provedor: ProvedorDeCobranca, feito: { convertidas: number }): Promise<void> {
  const { data, error } = await admin
    .from("cobranca_assinaturas")
    .select("organization_id, plano_id")
    .eq("provedor", provedor)
    .eq("modo", "teste");
  if (error) throw new Error(`unreadable test subscriptions (${error.code ?? "sem_codigo"})`);
  const linhas = (data ?? []) as Array<{ organization_id: string; plano_id: string }>;
  if (linhas.length === 0) return;
  const { data: planos, error: erroDosPlanos } = await admin
    .from("cobranca_planos")
    .select("id, trial_dias")
    .in("id", [...new Set(linhas.map((l) => l.plano_id))]);
  if (erroDosPlanos) throw new Error(`unreadable plans (${erroDosPlanos.code ?? "sem_codigo"})`);
  const dias = new Map(((planos ?? []) as Array<{ id: string; trial_dias: number }>).map((p) => [p.id, p.trial_dias]));
  for (const l of linhas) {
    const agora = new Date();
    const { data: feita, error: erroDaConversao } = await admin
      .from("cobranca_assinaturas")
      .update({
        estado: "trial",
        trial_ate: new Date(agora.getTime() + (dias.get(l.plano_id) ?? 0) * DIA_MS).toISOString(),
        provedor: null, modo: null, provedor_cliente_id: null, provedor_assinatura_id: null,
        checkout_url: null, checkout_expira_em: null, vencida_desde: null, proximo_vencimento: null,
        ultimo_aviso: null, ultimo_aviso_em: null, link_de_pagamento: null, relida_em: null,
        assinaturas_vivas: 0, cancela_no_fim: false, ultimo_erro: null, ultimo_erro_em: null,
        updated_at: agora.toISOString(),
      })
      .eq("organization_id", l.organization_id)
      .eq("modo", "teste")
      .select("organization_id")
      .maybeSingle();
    if (erroDaConversao) throw new Error(`conversion failed (${erroDaConversao.code ?? "sem_codigo"})`);
    if (!feita) continue;
    feito.convertidas += 1;
    await aplicarRegua(admin, l.organization_id);
  }
}
