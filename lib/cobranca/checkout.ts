import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";
import { provedorDaInstalacao } from "@/lib/cobranca/configuracao";
import { documentoDoPagador, exigeDocumento } from "@/lib/cobranca/documento";
import { limiteDoProvedorPorOrg, recusaDoProvedor } from "@/lib/cobranca/falhas";
import { adaptador, modoDoProvedor } from "@/lib/cobranca/provedores";
import { ErroDoProvedor } from "@/lib/cobranca/provedores/contrato";
import { desistirDoAjuste } from "@/lib/cobranca/troca";
import type { EstadoDaAssinatura, Intervalo, Moeda, ProvedorDeCobranca } from "@/lib/cobranca/vocabulario";
import { logger } from "@/lib/logger";

const RESERVATION_MS = 2 * 60_000;
const VALIDITY_DEFAULT_MS = 24 * 3_600_000;

interface Read {
  plano_id: string;
  estado: EstadoDaAssinatura;
  trial_ate: string | null;
  provedor: ProvedorDeCobranca | null;
  provedor_cliente_id: string | null;
  checkout_url: string | null;
  checkout_expira_em: string | null;
  troca_id: string | null;
  troca_status: string | null;
  troca_pagamento_ref: string | null;
  troca_reserva_ate: string | null;
}

export type ResultadoDoCheckout =
  | { ok: true; url: string }
  | { ok: false; status: number; code: string; message: string; details?: unknown; headers?: Record<string, string> };

export async function gerarLinkDePagamento(
  admin: SupabaseClient,
  p: {
    orgId: string;
    documentoBruto: string | undefined;
    email: string | null;
    chaveIdempotencia: string;
    urlDeVolta: string;
    actorUserId: string;
    requestId: string;
    /** O dono da instalação agindo sobre a empresa: o audit registra o bypass de RLS. */
    comoDono: boolean;
    planoEsperado?: string;
  },
): Promise<ResultadoDoCheckout> {
  const { orgId } = p;
  const reject = (status: number, code: string, message: string, details?: unknown): ResultadoDoCheckout => ({
    ok: false,
    status,
    code,
    message,
    ...(details === undefined ? {} : { details }),
  });
  const document = p.documentoBruto === undefined ? null : documentoDoPagador(p.documentoBruto);
  if (p.documentoBruto !== undefined && document === null) {
    return reject(422, "documento_invalido", "Check the tax ID (CPF or CNPJ): the digits don't match.");
  }

  const { data, error } = await admin
    .from("cobranca_assinaturas")
    .select("plano_id, estado, trial_ate, provedor, provedor_cliente_id, checkout_url, checkout_expira_em, troca_id, troca_status, troca_pagamento_ref, troca_reserva_ate")
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) return reject(500, "internal_error", "We couldn't read the subscription.");
  const read = data as Read | null;
  if (!read) return reject(404, "not_found", "Your company has no billing plan.");
  if (p.planoEsperado && read.plano_id !== p.planoEsperado) {
    return reject(409, "state_conflict", "The plan changed. Review your choice before continuing to payment.");
  }

  const nowLocal = new Date();
  const expires = read.checkout_expira_em === null ? null : Date.parse(read.checkout_expira_em);
  if (read.checkout_url && expires !== null && expires > nowLocal.getTime()) return { ok: true, url: read.checkout_url };
  if (!read.checkout_url && expires !== null && expires > nowLocal.getTime()) {
    return reject(409, "checkout_em_preparo", "We're already generating your payment link. Wait a few seconds.");
  }
  const provider = read.provedor ?? (await provedorDaInstalacao());
  if (!provider) return reject(409, "provedor_nao_conectado", "The system administrator hasn't connected billing yet.");
  if (exigeDocumento(provider, read.provedor_cliente_id !== null) && document === null) {
    return reject(422, "documento_obrigatorio", "Enter the payer's tax ID (CPF or CNPJ): the payment provider requires it to issue the charge.");
  }
  if (p.email === null && read.provedor_cliente_id === null) {
    return reject(409, "empresa_sem_email", "The company doesn't have an administrator with an email yet. Generate the link after an administrator invitation is accepted.");
  }
  if (!(await limiteDoProvedorPorOrg(orgId))) {
    return {
      ok: false,
      status: 429,
      code: "rate_limited",
      message: "Too many attempts in a row. Wait a minute and try again.",
      headers: { "Retry-After": "60" },
    };
  }

  const reservation = new Date(nowLocal.getTime() + RESERVATION_MS).toISOString();
  const { data: reserved, error: errorOfReservation } = await admin
    .from("cobranca_assinaturas")
    .update({ checkout_url: null, checkout_expira_em: reservation, checkout_sessao_id: null })
    .eq("organization_id", orgId)
    .eq("plano_id", read.plano_id)
    .or(`checkout_expira_em.is.null,checkout_expira_em.lt."${nowLocal.toISOString()}"`)
    .select("organization_id")
    .maybeSingle();
  if (errorOfReservation) return reject(500, "internal_error", "We couldn't reserve the payment.");
  if (!reserved) return reject(409, "checkout_em_preparo", "We're already generating your payment link. Wait a few seconds.");

  try {
    const url = await generateCheckout(admin, orgId, read, provider, {
      reserva: reservation,
      email: p.email ?? "",
      documento: document,
      chaveIdempotencia: p.chaveIdempotencia,
      actorUserId: p.actorUserId,
      requestId: p.requestId,
      urlDeVolta: p.urlDeVolta,
      comoDono: p.comoDono,
    });
    if ("recusa" in url) {
      await releaseReservation(admin, orgId, reservation);
      return url.recusa;
    }
    if ("vivo" in url) {
      await releaseReservation(admin, orgId, reservation);
      if (url.vivo === null) {
        return reject(
          409,
          "sem_link_de_pagamento",
          "There's no open charge to pay right now. Update the card in Manage payment: the next attempt goes out on its own.",
        );
      }
      return reject(409, "pagamento_em_andamento", "You already have a payment in progress. Use the link to complete it.", { link_de_pagamento: url.vivo });
    }
    return { ok: true, url: url.url };
  } catch (e) {
    await releaseReservation(admin, orgId, reservation);
    if (!(e instanceof ErroDoProvedor)) {
      logger.error("cobranca: checkout falhou fora do provedor", {
        requestId: p.requestId,
        organizationId: orgId,
        erro: e instanceof Error ? e.name : "desconhecido",
        motivo: e instanceof Error && e.message.startsWith("cobranca:") ? e.message : null,
        codigo: (e as { code?: unknown } | null)?.code ?? null,
      });
      return reject(500, "internal_error", "We couldn't generate the payment link. Try again in a moment.");
    }
    logger.warn("cobranca: checkout recusado pelo provedor", {
      requestId: p.requestId,
      organizationId: orgId,
      provedor: provider,
      status: e.status,
      codigo: /^[a-z][a-z0-9_]{0,63}$/i.test(e.codigo) ? e.codigo : "codigo_nao_publicavel",
      transitorio: e.transitorio,
    });
    if (e.codigo === "invalid_cpfCnpj") {
      return reject(422, "documento_recusado", "The payment provider didn't accept this tax ID (CPF or CNPJ). Check the number or enter another document.");
    }
    const r = recusaDoProvedor(e);
    return reject(r.status, r.code, r.message);
  }
}

async function releaseReservation(admin: SupabaseClient, orgId: string, reservationLocal: string): Promise<void> {
  try {
    const { error } = await admin
      .from("cobranca_assinaturas")
      .update({ checkout_expira_em: null })
      .eq("organization_id", orgId)
      .eq("checkout_expira_em", reservationLocal)
      .is("checkout_url", null);
    if (error) logger.error("cobranca: reserva do checkout não liberada", { organizationId: orgId, codigo: error.code });
  } catch (e) {
    logger.error("cobranca: reserva do checkout não liberada", { organizationId: orgId, erro: e instanceof Error ? e.name : "desconhecido" });
  }
}

async function generateCheckout(
  admin: SupabaseClient,
  orgId: string,
  readLocal: Read,
  providerLocal: ProvedorDeCobranca,
  who: {
    reserva: string;
    email: string;
    documento: string | null;
    chaveIdempotencia: string;
    actorUserId: string;
    requestId: string;
    urlDeVolta: string;
    comoDono: boolean;
  },
): Promise<{ url: string } | { vivo: string | null } | { recusa: ResultadoDoCheckout }> {
  const ad = adaptador(providerLocal);
  if (readLocal.provedor_cliente_id) {
    const statusLocal = await ad.lerSituacao({ clienteRef: readLocal.provedor_cliente_id });
    if (statusLocal.assinaturasVivas > 0) return { vivo: statusLocal.linkDePagamento };
  }
  if (readLocal.troca_id) {
    const withdrawal = await desistirDoAjuste(admin, orgId, readLocal, () => ad, new Date());
    if (withdrawal && !withdrawal.ok) return { recusa: withdrawal };
  }
  const [org, plan] = await Promise.all([
    admin.from("organizations").select("legal_name, display_name").eq("id", orgId).maybeSingle(),
    admin.from("cobranca_planos").select("id, nome, preco_cents, moeda, intervalo").eq("id", readLocal.plano_id).maybeSingle(),
  ]);
  if (org.error || plan.error || !plan.data) throw new Error("cobranca: unreadable company or plan at checkout");
  const names = org.data as { legal_name: string | null; display_name: string } | null;
  const p = plan.data as { id: string; nome: string; preco_cents: number; moeda: Moeda; intervalo: Intervalo };
  const customerRef =
    readLocal.provedor_cliente_id ??
    (await ad.garantirCliente({ id: orgId, nome: names?.legal_name || names?.display_name || orgId, email: who.email, documento: who.documento }));
  if (providerLocal === "asaas" && readLocal.provedor_cliente_id === null) {
    const { data: withCustomer, error: errorOfCustomer } = await admin
      .from("cobranca_assinaturas")
      .update({ provedor: providerLocal, modo: await modoDoProvedor(providerLocal), provedor_cliente_id: customerRef, updated_at: new Date().toISOString() })
      .eq("organization_id", orgId)
      .eq("checkout_expira_em", who.reserva)
      .is("checkout_url", null)
      .select("organization_id")
      .maybeSingle();
    if (errorOfCustomer || !withCustomer) throw new Error(`cobranca: Asaas customer not saved (${errorOfCustomer?.code ?? "reserva_perdida"})`);
  }
  const start = await ad.iniciarAssinatura({
    clienteRef: customerRef,
    orgId,
    plano: { id: p.id, nome: p.nome, precoCents: p.preco_cents, moeda: p.moeda, intervalo: p.intervalo },
    trialAte: readLocal.estado === "trial" && readLocal.trial_ate ? new Date(readLocal.trial_ate) : null,
    urlDeVolta: who.urlDeVolta,
    chaveIdempotencia: who.chaveIdempotencia,
  });
  const mode = await modoDoProvedor(providerLocal);
  const { data: stored, error } = await admin
    .from("cobranca_assinaturas")
    .update({
      provedor: providerLocal,
      modo: mode,
      provedor_cliente_id: customerRef,
      ...(start.assinaturaRef ? { provedor_assinatura_id: start.assinaturaRef } : {}),
      checkout_url: start.url,
      checkout_expira_em: (start.expiraEm ?? new Date(Date.now() + VALIDITY_DEFAULT_MS)).toISOString(),
      checkout_sessao_id: start.sessaoId ?? null,
      updated_at: new Date().toISOString(),
    })
    .eq("organization_id", orgId)
    .eq("checkout_expira_em", who.reserva)
    .is("checkout_url", null)
    .eq("plano_id", readLocal.plano_id)
    .select("organization_id")
    .maybeSingle();
  if (error || !stored) throw new Error(`cobranca: payment link not saved (${error?.code ?? "reserva_perdida"})`);
  void audit({
    action: "cobranca.checkout_iniciado",
    actorUserId: who.actorUserId,
    ...(who.comoDono ? { actingAsPlatformAdmin: true, bypassedRls: true } : {}),
    organizationId: orgId,
    resourceType: "cobranca_assinatura",
    resourceId: orgId,
    requestId: who.requestId,
    metadata: { provedor: providerLocal, modo: mode, plano_id: p.id },
  });
  return { url: start.url };
}
