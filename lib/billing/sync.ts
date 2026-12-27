import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";
import type { AuditAction } from "@/lib/audit/actions";
import { invalidateOrganization } from "@/lib/auth/short-lived-cache";
import { noticeText, type NoticeText } from "@/lib/billing/notices";
import { gracePeriodDays } from "@/lib/billing/settings";
import { firstPaymentPending } from "@/lib/billing/contratacao";
import { sendNoticeToAdmins } from "@/lib/billing/emails";
import { applyReading } from "@/lib/billing/state";
import { NO_PLAN_SWITCH } from "@/lib/billing/prorata";
import {
  NO_PLAN_SWITCH_DB,
  NOTICE_TO_DB,
  READ_ERROR_TO_DB,
  SUB_STATUS_TO_DB,
  mapPlanValuesFromDb,
  mapSubValuesFromDb,
} from "@/lib/billing/db-columns";
import { adapter as adaptadorPadrao } from "@/lib/billing/providers";
import {
  ProviderError,
  toReadError,
  type BillingAdapter,
  type BillingProvider,
  type Status,
} from "@/lib/billing/providers/contract";
import { decideDunning, type DunningAction } from "@/lib/billing/dunning";
import type { DunningNotice, ReadError, SubscriptionState, Currency } from "@/lib/billing/vocabulary";
import { normalizeLanguage } from "@/lib/i18n/idiomas";
import { logger } from "@/lib/logger";
import type { SuspensionType } from "@/lib/organization/operante";

export interface BillingDependencies {
  adaptador?: (id: BillingProvider) => BillingAdapter;
  agora?: () => Date;
  tolerancia?: () => Promise<number>;
  enviarAviso?: typeof sendNoticeToAdmins;
}

export type SyncResult =
  | { tipo: "isenta" }
  | { tipo: "sem_provedor"; acao: DunningAction["tipo"] }
  | { tipo: "aplicada"; estado: SubscriptionState; mudou: boolean; acao: DunningAction["tipo"] }
  | { tipo: "descartada" }
  | { tipo: "falhou"; erro: ReadError; transitorio: boolean };

const COLUMNS =
  "organization_id, plano_id:plan_id, plano_agendado_id:scheduled_plan_id, estado:status, trial_ate:trial_ends_at, provedor:provider, provedor_cliente_id:provider_customer_id, provedor_assinatura_id:provider_subscription_id, " +
  "vencida_desde:past_due_since, proximo_vencimento:next_due_at, cancela_no_fim:cancel_at_period_end, prazo_extra_ate:grace_until, ultimo_aviso:last_notice, ultimo_aviso_em:last_notice_at, relida_em:last_provider_read_at, " +
  "link_de_pagamento:payment_link, assinaturas_vivas:live_subscription_count, checkout_url, checkout_expira_em:checkout_expires_at, checkout_sessao_id:checkout_session_id, periodo_pago_desde:paid_period_started_at, " +
  "plano_troca_pendente_id:pending_change_plan_id, troca_id:change_id, troca_status:change_status, troca_pagamento_ref:change_payment_ref, troca_reserva_ate:change_reserved_until, pagamento_inicial_pendente:initial_payment_pending, updated_at";

interface Row {
  checkout_url: string | null;
  checkout_expira_em: string | null;
  checkout_sessao_id: string | null;
  periodo_pago_desde: string | null;
  plano_troca_pendente_id: string | null;
  troca_id: string | null;
  troca_status: string | null;
  troca_pagamento_ref: string | null;
  troca_reserva_ate: string | null;
  pagamento_inicial_pendente: boolean;
  organization_id: string;
  plano_id: string;
  plano_agendado_id: string | null;
  estado: SubscriptionState;
  trial_ate: string | null;
  provedor: BillingProvider | null;
  provedor_cliente_id: string | null;
  provedor_assinatura_id: string | null;
  vencida_desde: string | null;
  proximo_vencimento: string | null;
  cancela_no_fim: boolean;
  prazo_extra_ate: string | null;
  ultimo_aviso: DunningNotice | null;
  ultimo_aviso_em: string | null;
  relida_em: string | null;
  link_de_pagamento: string | null;
  assinaturas_vivas: number;
  updated_at: string;
}

const SUSPENSION_OF_BILLING: SuspensionType = "cobranca";
const REASON_OF_SUSPENSION = "Non-payment";
const inData = (v: string | null) => (v === null ? null : new Date(v));
const inText = (d: Date | null) => (d === null ? null : d.toISOString());

async function readRow(admin: SupabaseClient, orgId: string): Promise<Row | null> {
  const { data, error } = await admin.from("billing_subscriptions").select(COLUMNS).eq("organization_id", orgId).maybeSingle();
  if (error) throw new Error(`cobranca: reading the subscription failed (${error.code ?? "sem_codigo"})`);
  return data ? (mapSubValuesFromDb(data as unknown as Record<string, unknown>) as unknown as Row) : null;
}

function auditLocal(action: AuditAction, orgId: string, metadata: Record<string, unknown>): void {
  void audit({
    action,
    actorUserId: null,
    organizationId: orgId,
    bypassedRls: true,
    resourceType: "cobranca_assinatura",
    resourceId: orgId,
    metadata,
  });
}

export async function synchronize(
  admin: SupabaseClient,
  orgId: string,
  deps: BillingDependencies = {},
): Promise<SyncResult> {
  const now = deps.agora ?? (() => new Date());
  let first = await readRow(admin, orgId);
  if (!first) return { tipo: "isenta" };
  if (first.provedor === null || first.provedor_cliente_id === null) {
    return { tipo: "sem_provedor", acao: await applyDunning(admin, orgId, deps) };
  }
  const provider = first.provedor;
  const customer = first.provedor_cliente_id;

  if (first.troca_status === "aguardando_pagamento" && first.troca_id && first.troca_pagamento_ref && first.plano_troca_pendente_id && first.provedor_assinatura_id) {
    const instant = now();
    const expired = first.troca_reserva_ate !== null && Date.parse(first.troca_reserva_ate) <= instant.getTime();
    try {
      const adapter = (deps.adaptador ?? adaptadorPadrao)(provider);
      const payment = await adapter.lerPagamentoProporcional(first.troca_pagamento_ref);
      if (payment === "pago") {
        const { data: targetRaw, error: errorTarget } = await admin.from("billing_plans").select("id, nome:name, preco_cents:price_cents, moeda:currency, intervalo:billing_interval").eq("id", first.plano_troca_pendente_id).maybeSingle();
        if (errorTarget || !targetRaw) throw new Error("prorated upgrade plan unavailable");
        const target = mapPlanValuesFromDb(targetRaw as unknown as Record<string, unknown>) as unknown as { id: string; nome: string; preco_cents: number; moeda: string; intervalo: "mes" | "ano" };
        let priceUpdated = true;
        try {
          await adapter.trocarPlano({ assinaturaRef: first.provedor_assinatura_id, plano: {
            id: target.id, nome: target.nome, precoCents: target.preco_cents, moeda: target.moeda as Currency, intervalo: target.intervalo,
          } });
        } catch (e) {
          if (!(e instanceof ProviderError) || e.transitorio || e.codigo === "pagamento_do_periodo_pendente") throw e;
          priceUpdated = false;
        }
        const plan = expired
          ? { scheduled_plan_id: first.plano_troca_pendente_id }
          : { plan_id: first.plano_troca_pendente_id, scheduled_plan_id: null };
        const { data: recording, error: errorRecording } = await admin.from("billing_subscriptions").update({
          ...plan, ...NO_PLAN_SWITCH_DB, updated_at: instant.toISOString(),
        }).eq("organization_id", orgId).eq("change_id", first.troca_id).eq("change_status", "awaiting_payment").select("organization_id").maybeSingle();
        if (errorRecording) throw new Error(`paid upgrade not saved (${errorRecording.code ?? "sem_codigo"})`);
        if (recording) {
          auditLocal("cobranca.plano_trocado", orgId, {
            de: first.plano_id, para: first.plano_troca_pendente_id,
            quando: expired ? "upgrade_proporcional_pago_fora_do_prazo" : "upgrade_proporcional_pago",
            ...(priceUpdated ? {} : { preco_no_provedor: "recusado" }),
          });
        }
        first = await readRow(admin, orgId);
        if (!first) return { tipo: "isenta" };
      } else if (payment === "encerrado" || expired) {
        if (payment === "pendente") await adapter.expirarSessao(first.troca_pagamento_ref);
        await admin.from("billing_subscriptions").update(NO_PLAN_SWITCH_DB).eq("organization_id", orgId).eq("change_id", first.troca_id);
      }
    } catch (e) {
      logger.warn("cobranca.upgrade_proporcional_pendente", { organization_id: orgId, codigo: e instanceof ProviderError ? e.codigo : "falha_interna" });
    }
  }

  const readIn = now();
  let statusLocal: Status;
  try {
    statusLocal = await (deps.adaptador ?? adaptadorPadrao)(provider).lerSituacao({ clienteRef: customer });
  } catch (e) {
    const errorLocal = toReadError(e);
    const { error } = await admin
      .from("billing_subscriptions")
      .update({ last_error: READ_ERROR_TO_DB[errorLocal] ?? errorLocal, last_error_at: readIn.toISOString() })
      .eq("organization_id", orgId)
      .eq("provider_customer_id", customer);
    logger.warn("cobranca.leitura_falhou", {
      organization_id: orgId,
      erro: errorLocal,
      status: e instanceof ProviderError ? e.status : null,
      codigo: e instanceof ProviderError ? e.codigo : "fora_do_adaptador",
      erro_gravado: !error,
    });
    return { tipo: "falhou", erro: errorLocal, transitorio: errorLocal === "provedor_fora" };
  }

  let row: Row | null = first;
  for (let attempt = 1; ; attempt += 1) {
    if (!row || row.provedor !== provider || row.provedor_cliente_id !== customer) return { tipo: "descartada" };
    const r = applyReading(
      {
        estado: row.estado,
        planoId: row.plano_id,
        planoAgendadoId: row.plano_agendado_id,
        trialAte: inData(row.trial_ate),
        vencidaDesde: inData(row.vencida_desde),
        proximoVencimento: inData(row.proximo_vencimento),
        provedorAssinaturaId: row.provedor_assinatura_id,
      },
      statusLocal,
      readIn,
    );
    const fields: Record<string, unknown> = {
      status: SUB_STATUS_TO_DB[r.estado] ?? r.estado,
      past_due_since: inText(r.vencidaDesde),
      next_due_at: inText(r.proximoVencimento),
      paid_period_started_at: statusLocal.periodoPagoDesde?.toISOString() ?? null,
      cancel_at_period_end: r.cancelaNoFim,
      provider_subscription_id: r.provedorAssinaturaId,
      live_subscription_count: r.assinaturasVivas,
      last_provider_read_at: readIn.toISOString(),
      ...(row.pagamento_inicial_pendente && statusLocal.existe ? { initial_payment_pending: false } : {}),
      last_error: r.ultimoErro === null ? null : (READ_ERROR_TO_DB[r.ultimoErro] ?? r.ultimoErro),
      last_error_at: r.ultimoErro === null ? null : readIn.toISOString(),
      payment_link: statusLocal.linkDePagamento,
      updated_at: readIn.toISOString(),
      ...(r.planoAplicado ? { plan_id: r.planoId, scheduled_plan_id: r.planoAgendadoId } : {}),
      ...(r.descartarAgendado ? { scheduled_plan_id: null } : {}),
      ...(r.zerarAviso ? { last_notice: null, last_notice_at: null } : {}),
      ...(r.limparCheckout && !reservationInProgress(row, readIn)
        ? { checkout_url: null, checkout_expires_at: null, checkout_session_id: null }
        : {}),
    };
    const { data: applied, error } = await admin
      .from("billing_subscriptions")
      .update(fields)
      .eq("organization_id", orgId)
      .eq("updated_at", row.updated_at)
      .or(`last_provider_read_at.is.null,last_provider_read_at.lt."${readIn.toISOString()}"`)
      .select("organization_id")
      .maybeSingle();
    if (error) throw new Error(`cobranca: saving the reading failed (${error.code ?? "sem_codigo"})`);
    if (applied) {
      if (r.mudouEstado) {
        auditLocal("cobranca.estado_mudou", orgId, { de: row.estado, para: r.estado, status_bruto: statusLocal.statusBruto });
      }
      if (r.planoAplicado) {
        auditLocal("cobranca.plano_trocado", orgId, { de: row.plano_id, para: r.planoId, quando: "aplicado" });
      }
      if (r.zerarAviso) await closeNoticesOfSchedule(admin, orgId);
      await checkPrice(admin, orgId, {
        provedor: provider,
        planoId: r.planoAgendadoId ?? r.planoId,
        precoDoProvedor: statusLocal.precoCents,
        assinaturaRef: statusLocal.assinaturaRef,
      });
      return { tipo: "aplicada", estado: r.estado, mudou: r.mudouEstado, acao: await applyDunning(admin, orgId, deps) };
    }
    if (attempt === 2) return { tipo: "descartada" };
    row = await readRow(admin, orgId);
  }
}

async function checkPrice(
  admin: SupabaseClient,
  orgId: string,
  p: { provedor: BillingProvider; planoId: string; precoDoProvedor: number | null; assinaturaRef: string | null },
): Promise<void> {
  if (p.precoDoProvedor === null) return;
  const { data, error } = await admin.from("billing_plans").select("preco_cents:price_cents").eq("id", p.planoId).maybeSingle();
  if (error || !data) return;
  const priceOfPlan = (data as { preco_cents: number }).preco_cents;
  if (priceOfPlan === p.precoDoProvedor) return;
  auditLocal("cobranca.preco_divergente", orgId, {
    plano_id: p.planoId,
    preco_plano_cents: priceOfPlan,
    preco_provedor_cents: p.precoDoProvedor,
    provedor: p.provedor,
    assinatura_ref: p.assinaturaRef,
  });
}

async function closeNoticesOfSchedule(admin: SupabaseClient, orgId: string): Promise<void> {
  const { error } = await admin
    .from("agent_inbox_items")
    .update({ status: "resolved", resolved_at: new Date().toISOString() })
    .eq("organization_id", orgId)
    .eq("kind", "cobranca")
    .is("ref_kind", null)
    .eq("status", "open");
  if (error) logger.warn("cobranca.avisos_nao_fechados", { organization_id: orgId, codigo: error.code ?? null });
}

async function registerNotice(
  admin: SupabaseClient,
  orgId: string,
  notice: DunningNotice,
  since: Date | null,
  text: NoticeText,
): Promise<boolean> {
  const { data, error } = await admin.rpc("fn_billing_record_notice", {
    p_org: orgId,
    p_aviso: NOTICE_TO_DB[notice] ?? notice,
    p_desde: inText(since),
    p_titulo: text.titulo,
    p_corpo: text.corpo,
    p_severidade: text.severidade,
  });
  if (error) throw new Error(`cobranca: notification not recorded (${error.code ?? "sem_codigo"})`);
  return data === true;
}

const changedLocal = (data: unknown) => (data as { changed?: unknown } | null)?.changed === true;

export async function applyDunning(
  admin: SupabaseClient,
  orgId: string,
  deps: BillingDependencies = {},
): Promise<DunningAction["tipo"]> {
  const nowLocal = (deps.agora ?? (() => new Date()))();
  const rowLocal = await readRow(admin, orgId);
  if (!rowLocal) return "nada";
  const { data: orgRead, error: errorOfOrg } = await admin
    .from("organizations")
    .select("status, suspended_kind, locale, timezone")
    .eq("id", orgId)
    .maybeSingle();
  if (errorOfOrg) throw new Error(`cobranca: reading the company failed (${errorOfOrg.code ?? "sem_codigo"})`);
  const org = orgRead as { status: string; suspended_kind: string | null; locale: string | null; timezone: string | null } | null;
  if (!org) return "nada";

  const decision = decideDunning(
    {
      estado: rowLocal.estado,
      temProvedor: rowLocal.provedor !== null,
      cancelaNoFim: rowLocal.cancela_no_fim,
      assinaturasVivas: rowLocal.assinaturas_vivas,
      trialAte: inData(rowLocal.trial_ate),
      vencidaDesde: inData(rowLocal.vencida_desde),
      proximoVencimento: inData(rowLocal.proximo_vencimento),
      prazoExtraAte: inData(rowLocal.prazo_extra_ate),
      ultimoAviso: rowLocal.ultimo_aviso,
      ultimoAvisoEm: inData(rowLocal.ultimo_aviso_em),
      relidaEm: inData(rowLocal.relida_em),
      entradaPendente: firstPaymentPending(rowLocal),
    },
    { status: org.status, suspendedKind: org.suspended_kind },
    nowLocal,
    await (deps.tolerancia ?? gracePeriodDays)(),
  );

  if (decision.estado !== rowLocal.estado || decision.gravarVencidaDesde !== null) {
    const { data: saved, error } = await admin
      .from("billing_subscriptions")
      .update({
        status: SUB_STATUS_TO_DB[decision.estado] ?? decision.estado,
        ...(decision.gravarVencidaDesde ? { past_due_since: decision.gravarVencidaDesde.toISOString() } : {}),
        updated_at: nowLocal.toISOString(),
      })
      .eq("organization_id", orgId)
      .eq("status", SUB_STATUS_TO_DB[rowLocal.estado] ?? rowLocal.estado)
      .select("organization_id")
      .maybeSingle();
    if (error) throw new Error(`cobranca: time transition not saved (${error.code ?? "sem_codigo"})`);
    if (!saved) return "nada";
    if (decision.estado !== rowLocal.estado) {
      auditLocal("cobranca.estado_mudou", orgId, { de: rowLocal.estado, para: decision.estado, status_bruto: "regua:fim_do_teste" });
    }
  }

  const language = normalizeLanguage(org.locale);
  const context = { idioma: language, fuso: org.timezone };
  const send = deps.enviarAviso ?? sendNoticeToAdmins;
  const actionLocal = decision.acao;
  switch (actionLocal.tipo) {
    case "nada":
      return "nada";
    case "reativar": {
      const { data, error } = await admin.rpc("fn_reactivate_organization", {
        p_org: orgId,
        p_kind_exigido: SUSPENSION_OF_BILLING,
        p_ator: null,
      });
      if (error) throw new Error(`cobranca: reactivation failed (${error.code ?? "sem_codigo"})`);
      invalidateOrganization(orgId);
      if (!changedLocal(data)) return "nada";
      auditLocal("cobranca.org_reativada", orgId, { motivo: "pagamento_confirmado" });
      await send(admin, { id: orgId, idioma: language }, noticeText("liberada", { ...context, data: null, origem: "atraso" }), null);
      return "reativar";
    }
    case "suspender": {
      const { data, error } = await admin.rpc("fn_billing_suspend_if_overdue", {
        p_org: orgId,
        p_motivo: REASON_OF_SUSPENSION,
      });
      if (error) throw new Error(`cobranca: suspension failed (${error.code ?? "sem_codigo"})`);
      invalidateOrganization(orgId);
      if (!changedLocal(data)) return "nada";
      auditLocal("cobranca.org_suspensa", orgId, { debito_desde: actionLocal.debitoDesde.toISOString() });
      const textLocal = noticeText("suspensa", { ...context, data: null, origem: actionLocal.origem });
      if (await registerNotice(admin, orgId, "suspensa", actionLocal.debitoDesde, textLocal)) {
        await send(admin, { id: orgId, idioma: language }, textLocal, rowLocal.link_de_pagamento);
      }
      return "suspender";
    }
    case "avisar": {
      const textLocal2 = noticeText(actionLocal.aviso, { ...context, data: actionLocal.data, origem: actionLocal.origem });
      if (!(await registerNotice(admin, orgId, actionLocal.aviso, actionLocal.debitoDesde, textLocal2))) return "nada";
      await send(admin, { id: orgId, idioma: language }, textLocal2, rowLocal.link_de_pagamento);
      return "avisar";
    }
    case "cancelar_no_provedor": {
      if (rowLocal.provedor === null || rowLocal.provedor_assinatura_id === null) return "nada";
      await (deps.adaptador ?? adaptadorPadrao)(rowLocal.provedor).cancelarNoFim(rowLocal.provedor_assinatura_id);
      const { error } = await admin
        .from("billing_subscriptions")
        .update({ cancel_at_period_end: true, updated_at: nowLocal.toISOString() })
        .eq("organization_id", orgId);
      if (error) throw new Error(`cobranca: cancellation not saved (${error.code ?? "sem_codigo"})`);
      auditLocal("cobranca.assinatura_cancelada", orgId, { motivo: "org_redigida" });
      return "cancelar_no_provedor";
    }
  }
}

function reservationInProgress(rowLocal2: Row, nowLocal2: Date): boolean {
  return rowLocal2.checkout_url === null && rowLocal2.checkout_expira_em !== null && new Date(rowLocal2.checkout_expira_em).getTime() > nowLocal2.getTime();
}
