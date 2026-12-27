import type { SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";

import { adapter as adaptadorPadrao } from "@/lib/billing/providers";
import { ProviderError, type BillingAdapter } from "@/lib/billing/providers/contract";
import { planOverage, readOrganizationUsage } from "@/lib/billing/usage";
import { calculateProration, NO_PLAN_SWITCH } from "@/lib/billing/prorata";
import { NO_PLAN_SWITCH_DB, mapPlanValuesFromDb, mapSubValuesFromDb } from "@/lib/billing/db-columns";
import { companyDashboardUrl } from "@/lib/billing/url";
import type { SubscriptionState, Interval, Currency, BillingProvider } from "@/lib/billing/vocabulary";

export type PlanSwitchResult =
  | {
      ok: true;
      changed: boolean;
      quando: "imediato" | "agendado" | "nenhum" | "pagamento_pendente";
      planoId: string;
      planoAgendadoId: string | null;
      valeAPartirDe: string | null;
      de: string;
      urlPagamento?: string;
    }
  | { ok: false; status: number; code: string; message: string; details?: unknown };

interface Current {
  plano_id: string;
  plano_agendado_id: string | null;
  estado: SubscriptionState;
  trial_ate: string | null;
  provedor: BillingProvider | null;
  provedor_cliente_id: string | null;
  provedor_assinatura_id: string | null;
  proximo_vencimento: string | null;
  checkout_url: string | null;
  checkout_expira_em: string | null;
  checkout_sessao_id: string | null;
  periodo_pago_desde: string | null;
  troca_id: string | null;
  plano_troca_pendente_id: string | null;
  troca_status: string | null;
  troca_pagamento_ref: string | null;
  troca_pagamento_url: string | null;
  troca_reserva_ate: string | null;
}
interface Plan {
  id: string;
  nome: string;
  preco_cents: number;
  moeda: Currency;
  intervalo: Interval;
  max_assentos: number | null;
  max_canais: number | null;
  arquivado_em: string | null;
  oferecido_ao_cliente: boolean;
}

const IN_DEBT: readonly SubscriptionState[] = ["em_atraso", "cancelada"];

const rejection = (status: number, code: string, message: string, details?: unknown): PlanSwitchResult => ({
  ok: false, status, code, message, ...(details === undefined ? {} : { details }),
});

async function clearSessionExpired(admin: SupabaseClient, orgId: string, sessionId: string, now: Date): Promise<void> {
  try {
    await admin
      .from("billing_subscriptions")
      .update({ checkout_url: null, checkout_expires_at: null, checkout_session_id: null, updated_at: now.toISOString() })
      .eq("organization_id", orgId)
      .eq("checkout_session_id", sessionId);
  } catch {
    // A recusa seguinte já diz que nada mudou; não jogue 500 por cima dela.
  }
}

async function readPlanComplete(admin: SupabaseClient, id: string): Promise<Plan | null | "erro"> {
  const { data, error } = await admin
    .from("billing_plans")
    .select("id, nome:name, preco_cents:price_cents, moeda:currency, intervalo:billing_interval, max_assentos:max_seats, max_canais:max_channels, arquivado_em:archived_at, oferecido_ao_cliente:offered_to_customer")
    .eq("id", id)
    .maybeSingle();
  if (error) return "erro";
  return data ? (mapPlanValuesFromDb(data as unknown as Record<string, unknown>) as unknown as Plan) : null;
}

export async function abandonProration(
  admin: SupabaseClient,
  orgId: string,
  current: Pick<Current, "provedor" | "troca_id" | "troca_status" | "troca_pagamento_ref" | "troca_reserva_ate">,
  adapterOf: (id: BillingProvider) => BillingAdapter,
  nowLocal: Date,
): Promise<PlanSwitchResult | null> {
  if (current.troca_status === "criando" && current.troca_reserva_ate && Date.parse(current.troca_reserva_ate) > nowLocal.getTime()) {
    return rejection(409, "troca_em_preparo", "We're preparing the prorated adjustment. Wait a few seconds and try again.");
  }
  if (current.troca_status === "aguardando_pagamento" && current.troca_pagamento_ref && current.provedor) {
    const ad = adapterOf(current.provedor);
    try {
      const payment = await ad.lerPagamentoProporcional(current.troca_pagamento_ref);
      if (payment === "pago") {
        return rejection(409, "troca_pendente", "The prorated adjustment has already been paid and the new plan is being applied. Try again in a few minutes.");
      }
      if (payment === "pendente") await ad.expirarSessao(current.troca_pagamento_ref);
    } catch (e) {
      if (!(e instanceof ProviderError)) throw e;
      return e.transitorio
        ? rejection(503, "provedor_indisponivel", "The payment provider didn't respond. The change wasn't made; try again.")
        : rejection(409, "troca_pendente", "Complete or wait for the prorated charge before requesting another plan change.");
    }
  }
  const { data, error } = await admin.from("billing_subscriptions").update({ ...NO_PLAN_SWITCH_DB, updated_at: nowLocal.toISOString() })
    .eq("organization_id", orgId).eq("change_id", current.troca_id).select("organization_id").maybeSingle();
  if (error) return rejection(500, "internal_error", "Couldn't change the plan.");
  if (!data) return rejection(409, "state_conflict", "The subscription changed while you were changing the plan. Reload and try again.");
  Object.assign(current, NO_PLAN_SWITCH);
  return null;
}

export async function switchOrganizationPlan(
  admin: SupabaseClient,
  orgId: string,
  planId: string,
  deps: { adaptador?: (id: BillingProvider) => BillingAdapter; agora?: () => Date; origem?: "empresa" | "dono" } = {},
): Promise<PlanSwitchResult> {
  const nowLocal2 = (deps.agora ?? (() => new Date()))();
  const { data: read, error } = await admin
    .from("billing_subscriptions")
    .select("plano_id:plan_id, plano_agendado_id:scheduled_plan_id, estado:status, trial_ate:trial_ends_at, provedor:provider, provedor_cliente_id:provider_customer_id, provedor_assinatura_id:provider_subscription_id, proximo_vencimento:next_due_at, periodo_pago_desde:paid_period_started_at, checkout_url, checkout_expira_em:checkout_expires_at, checkout_sessao_id:checkout_session_id, troca_id:change_id, plano_troca_pendente_id:pending_change_plan_id, troca_status:change_status, troca_pagamento_ref:change_payment_ref, troca_pagamento_url:change_payment_url, troca_reserva_ate:change_reserved_until")
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) return rejection(500, "internal_error", "We couldn't read the subscription.");
  const currentLocal = read ? (mapSubValuesFromDb(read as unknown as Record<string, unknown>) as unknown as Current) : null;
  if (!currentLocal) return rejection(404, "not_found", "This company has no subscription (it's exempt).");

  const nothing = (when: "nenhum" | "agendado"): PlanSwitchResult => ({
    ok: true, changed: false, quando: when, planoId: currentLocal.plano_id, planoAgendadoId: currentLocal.plano_agendado_id,
    valeAPartirDe: when === "agendado" ? currentLocal.proximo_vencimento : null, de: currentLocal.plano_id,
  });
  if (planId === currentLocal.plano_id && currentLocal.plano_agendado_id === null) return nothing("nenhum");
  if (planId === currentLocal.plano_agendado_id) return nothing("agendado");
  const source = deps.origem ?? "empresa";
  const adapterOfLocal = deps.adaptador ?? adaptadorPadrao;
  if (IN_DEBT.includes(currentLocal.estado)) return rejection(409, "pagamento_pendente", "Settle the payment before changing plans.");
  const inTest = currentLocal.estado === "trial" && currentLocal.trial_ate !== null && Date.parse(currentLocal.trial_ate) > nowLocal2.getTime();
  if (!inTest && !currentLocal.provedor) {
    return rejection(409, "pagamento_pendente", "The free trial ended and there's no payment. The plan change applies after subscribing.");
  }

  const [newLocal, old] = await Promise.all([readPlanComplete(admin, planId), readPlanComplete(admin, currentLocal.plano_id)]);
  if (newLocal === "erro" || old === "erro") return rejection(500, "internal_error", "Couldn't read the plan.");
  const undoing = newLocal !== null && newLocal.id === currentLocal.plano_id;
  if (!newLocal || !old || (!undoing && (newLocal.arquivado_em !== null || newLocal.intervalo !== old.intervalo))) {
    return rejection(422, "plano_invalido", "Choose an active plan with the same billing interval.");
  }
  if (!undoing && newLocal.moeda !== old.moeda) {
    return rejection(422, "plano_invalido", "Choose a plan in the same currency as the current subscription.");
  }
  const linkInOpen = currentLocal.checkout_url !== null && currentLocal.checkout_expira_em !== null && Date.parse(currentLocal.checkout_expira_em) > nowLocal2.getTime();
  const blocks = !undoing && inTest && currentLocal.provedor !== null && currentLocal.provedor_assinatura_id === null && linkInOpen;
  const sessionAExpire = blocks && currentLocal.provedor !== null && currentLocal.checkout_sessao_id !== null
    ? { provedor: currentLocal.provedor, id: currentLocal.checkout_sessao_id }
    : null;
  if (blocks && sessionAExpire === null) {
    return rejection(409, "checkout_em_aberto", "There's an open payment link with the current plan. Complete the payment or wait for the link to expire to change plans.");
  }
  if (!undoing) {
    if (source === "empresa" && !newLocal.oferecido_ao_cliente) {
      return rejection(422, "plano_invalido", "This plan isn't available for switching. Talk to whoever administers the system.");
    }
    const usage = await readOrganizationUsage(admin, orgId);
    if (!usage) return rejection(500, "internal_error", "Couldn't measure the company's usage.");
    const excess = planOverage(usage, newLocal);
    if (Object.keys(excess).length > 0) {
      return rejection(409, "plan_limit_reached", "The current usage doesn't fit in the chosen plan.", { excedente: excess });
    }
  }

  if (currentLocal.troca_id && (planId !== currentLocal.plano_troca_pendente_id || source === "dono")) {
    const withdrawal = await abandonProration(admin, orgId, currentLocal, adapterOfLocal, nowLocal2);
    if (withdrawal) return withdrawal;
  }

  const providerOfChange = currentLocal.provedor && currentLocal.provedor_assinatura_id ? { provedor: currentLocal.provedor, ref: currentLocal.provedor_assinatura_id } : null;
  const onProvider = (p: Plan) =>
    adapterOfLocal(providerOfChange!.provedor).trocarPlano({
      assinaturaRef: providerOfChange!.ref,
      plano: { id: p.id, nome: p.nome, precoCents: p.preco_cents, moeda: p.moeda, intervalo: p.intervalo },
    });
  const reconcile = async (): Promise<boolean> => {
    let target = currentLocal.plano_agendado_id ?? currentLocal.plano_id;
    const { data: reread } = await admin
      .from("billing_subscriptions").select("plano_id:plan_id, plano_agendado_id:scheduled_plan_id").eq("organization_id", orgId).maybeSingle();
    if (reread) target = (reread as Current).plano_agendado_id ?? (reread as Current).plano_id;
    const p = await readPlanComplete(admin, target);
    if (!p || p === "erro") return false;
    try { await onProvider(p); return true; } catch { return false; }
  };
  const diverged = "The price at the payment provider may differ from the recorded plan; check with whoever administers the system.";

  if (sessionAExpire !== null) {
    try {
      await adapterOfLocal(sessionAExpire.provedor).expirarSessao(sessionAExpire.id);
    } catch (e) {
      if (!(e instanceof ProviderError)) throw e;
      if (e.transitorio) {
        return rejection(503, "provedor_indisponivel", "The payment provider didn't respond. The change wasn't made; try again.");
      }
      return rejection(409, "checkout_em_aberto", "There's an open payment link with the current plan. Complete the payment or wait for the link to expire to change plans.");
    }
  }

  if (!inTest && source === "empresa" && newLocal.preco_cents > old.preco_cents && providerOfChange) {
    if (linkInOpen) {
      return rejection(
        409,
        "pagamento_do_periodo_pendente",
        'The current monthly fee hasn\'t been paid yet. Pay in "Pay now" and change plans after the payment is confirmed (Pix: minutes; bank slip: up to 1 business day).',
      );
    }
    if (currentLocal.plano_troca_pendente_id === newLocal.id && currentLocal.troca_status === "aguardando_pagamento" && currentLocal.troca_pagamento_ref) {
      const stateOfPayment = await adapterOfLocal(providerOfChange.provedor).lerPagamentoProporcional(currentLocal.troca_pagamento_ref);
      const expired = currentLocal.troca_reserva_ate !== null && Date.parse(currentLocal.troca_reserva_ate) <= nowLocal2.getTime();
      if (stateOfPayment === "pago" || (stateOfPayment === "pendente" && !expired)) {
        return { ok: true, changed: false, quando: "pagamento_pendente", planoId: currentLocal.plano_id, planoAgendadoId: null, valeAPartirDe: null, de: currentLocal.plano_id, urlPagamento: currentLocal.troca_pagamento_url ?? undefined };
      }
      const withdrawalLocal = await abandonProration(admin, orgId, currentLocal, adapterOfLocal, nowLocal2);
      if (withdrawalLocal) return withdrawalLocal;
    }
    if (currentLocal.troca_status === "criando" && currentLocal.troca_reserva_ate && Date.parse(currentLocal.troca_reserva_ate) > nowLocal2.getTime()) return rejection(409, "troca_em_preparo", "We're preparing the prorated adjustment. Wait a few seconds and try again.");
    if (currentLocal.troca_status === "criando" && currentLocal.troca_id) {
      await admin.from("billing_subscriptions").update(NO_PLAN_SWITCH_DB).eq("organization_id", orgId).eq("change_id", currentLocal.troca_id);
    }
    if (!currentLocal.provedor_cliente_id) return rejection(409, "periodo_indisponivel", "Couldn't identify the customer at the provider. Refresh the subscription and try again.");
    const valueCents = calculateProration({
      precoAtualCents: old.preco_cents,
      precoNovoCents: newLocal.preco_cents,
      periodoPagoDesde: currentLocal.periodo_pago_desde ? new Date(currentLocal.periodo_pago_desde) : null,
      proximoVencimento: currentLocal.proximo_vencimento ? new Date(currentLocal.proximo_vencimento) : null,
      agora: nowLocal2,
    });
    if (valueCents === null) return rejection(409, "periodo_indisponivel", "We couldn't calculate the paid period. Refresh the subscription and try again.");
    if (valueCents > 0) {
      const id = randomUUID();
      const { data: reservation, error: errorReservation } = await admin.from("billing_subscriptions").update({
        change_id: id, pending_change_plan_id: newLocal.id, change_amount_cents: valueCents,
        change_status: "creating", change_payment_ref: null, change_payment_url: null,
        change_reserved_until: new Date(nowLocal2.getTime() + 120_000).toISOString(), updated_at: nowLocal2.toISOString(),
      }).eq("organization_id", orgId).eq("plan_id", currentLocal.plano_id).is("change_id", null).select("organization_id").maybeSingle();
      if (errorReservation || !reservation) return rejection(409, "troca_em_preparo", "The subscription changed while you were requesting the change. Refresh the page and try again.");
      try {
        const paymentLocal = await adapterOfLocal(providerOfChange.provedor).iniciarAjusteProporcional({
          clienteRef: currentLocal.provedor_cliente_id, orgId, plano: { id: newLocal.id, nome: newLocal.nome, precoCents: newLocal.preco_cents, moeda: newLocal.moeda, intervalo: newLocal.intervalo },
          valorCents: valueCents, chaveIdempotencia: id, urlDeVolta: companyDashboardUrl(),
        });
        const { data: paymentStored, error: errorOnSavePayment } = await admin
          .from("billing_subscriptions")
          .update({ change_status: "awaiting_payment", change_payment_ref: paymentLocal.pagamentoRef,
            change_payment_url: paymentLocal.url, change_reserved_until: currentLocal.proximo_vencimento, updated_at: nowLocal2.toISOString() })
          .eq("organization_id", orgId).eq("change_id", id).eq("change_status", "creating")
          .select("organization_id").maybeSingle();
        if (errorOnSavePayment || !paymentStored) {
          try { await adapterOfLocal(providerOfChange.provedor).expirarSessao(paymentLocal.pagamentoRef); } catch { /* melhor esforço */ }
          await admin.from("billing_subscriptions").update(NO_PLAN_SWITCH_DB).eq("organization_id", orgId).eq("change_id", id);
          return rejection(500, "pagamento_nao_registrado", "The charge was started, but we couldn't record the payment. Try again; if there's an open charge, contact support.");
        }
        return { ok: true, changed: false, quando: "pagamento_pendente", planoId: currentLocal.plano_id, planoAgendadoId: null, valeAPartirDe: null, de: currentLocal.plano_id, urlPagamento: paymentLocal.url };
      } catch (e) {
        await admin.from("billing_subscriptions").update(NO_PLAN_SWITCH_DB).eq("organization_id", orgId).eq("change_id", id);
        if (e instanceof ProviderError) return rejection(e.transitorio ? 503 : 502, e.transitorio ? "provedor_indisponivel" : "provedor_recusou", "Couldn't generate the prorated charge. Try again.");
        throw e;
      }
    }
  }

  if (providerOfChange) {
    try {
      await onProvider(newLocal);
    } catch (e) {
      if (!(e instanceof ProviderError)) throw e;
      if (e.codigo === "pagamento_do_periodo_pendente") {
        return rejection(
          409,
          "pagamento_do_periodo_pendente",
          'The current monthly fee hasn\'t been paid yet. Pay in "Pay now" and change plans after the payment is confirmed (Pix: minutes; bank slip: up to 1 business day).',
        );
      }
      if (e.transitorio) {
        const ok = await reconcile();
        return rejection(503, "provedor_indisponivel", ok
          ? "The payment provider didn't respond. The change wasn't made; try again."
          : `The payment provider didn't respond and the change couldn't be confirmed. ${diverged}`);
      }
      return rejection(502, "provedor_recusou", "The payment provider refused the change.");
    }
  } else if (!inTest) {
    return rejection(409, "state_conflict", "The subscription hasn't been created at the provider yet. Complete the payment before changing.");
  }

  const fields = inTest
    ? {
        plan_id: newLocal.id,
        scheduled_plan_id: null,
        updated_at: nowLocal2.toISOString(),
        ...(currentLocal.checkout_url && !providerOfChange ? { checkout_url: null, checkout_expires_at: null, checkout_session_id: null } : {}),
      }
    : { scheduled_plan_id: newLocal.id === currentLocal.plano_id ? null : newLocal.id, updated_at: nowLocal2.toISOString() };
  let request = admin.from("billing_subscriptions").update(fields).eq("organization_id", orgId).eq("plan_id", currentLocal.plano_id);
  request = currentLocal.plano_agendado_id ? request.eq("scheduled_plan_id", currentLocal.plano_agendado_id) : request.is("scheduled_plan_id", null);
  request = currentLocal.provedor ? request.eq("provider", currentLocal.provedor) : request.is("provider", null);
  if (inTest) {
    request = currentLocal.checkout_expira_em ? request.eq("checkout_expires_at", currentLocal.checkout_expira_em) : request.is("checkout_expires_at", null);
  }
  const { data: stored, error: errorOfRecording } = await request.select("organization_id").maybeSingle();
  if (errorOfRecording || !stored) {
    if (sessionAExpire) await clearSessionExpired(admin, orgId, sessionAExpire.id, nowLocal2);
    const undone = !providerOfChange || (await reconcile());
    const notice = undone ? "" : ` ${diverged}`;
    return errorOfRecording
      ? rejection(500, "internal_error", `Couldn't change the plan.${notice}`)
      : rejection(409, "state_conflict", `The subscription changed while you were changing the plan. Reload and try again.${notice}`);
  }

  return inTest
    ? { ok: true, changed: true, quando: "imediato", planoId: newLocal.id, planoAgendadoId: null, valeAPartirDe: null, de: currentLocal.plano_id }
    : {
        ok: true, changed: true, quando: "agendado", planoId: currentLocal.plano_id,
        planoAgendadoId: newLocal.id === currentLocal.plano_id ? null : newLocal.id, valeAPartirDe: currentLocal.proximo_vencimento, de: currentLocal.plano_id,
      };
}
