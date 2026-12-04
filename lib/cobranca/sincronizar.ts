import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";
import type { AuditAction } from "@/lib/audit/actions";
import { invalidateOrganization } from "@/lib/auth/cache-curto";
import { textoDoAviso, type TextoDoAviso } from "@/lib/cobranca/avisos";
import { toleranciaDias } from "@/lib/cobranca/configuracao";
import { primeiroPagamentoPendente } from "@/lib/cobranca/contratacao";
import { enviarAvisoAosAdmins } from "@/lib/cobranca/emails";
import { aplicarLeitura } from "@/lib/cobranca/estado";
import { SEM_TROCA } from "@/lib/cobranca/prorata";
import { adaptador as adaptadorPadrao } from "@/lib/cobranca/provedores";
import {
  ErroDoProvedor,
  paraErroDeLeitura,
  type AdaptadorDeCobranca,
  type ProvedorDeCobranca,
  type Situacao,
} from "@/lib/cobranca/provedores/contrato";
import { decidirRegua, type AcaoDaRegua } from "@/lib/cobranca/regua";
import type { AvisoDaRegua, ErroDeLeitura, EstadoDaAssinatura, Moeda } from "@/lib/cobranca/vocabulario";
import { normalizarIdioma } from "@/lib/i18n/idiomas";
import { logger } from "@/lib/logger";
import type { TipoDeSuspensao } from "@/lib/organizacao/operante";

export interface DependenciasDaCobranca {
  adaptador?: (id: ProvedorDeCobranca) => AdaptadorDeCobranca;
  agora?: () => Date;
  tolerancia?: () => Promise<number>;
  enviarAviso?: typeof enviarAvisoAosAdmins;
}

export type ResultadoDaSincronizacao =
  | { tipo: "isenta" }
  | { tipo: "sem_provedor"; acao: AcaoDaRegua["tipo"] }
  | { tipo: "aplicada"; estado: EstadoDaAssinatura; mudou: boolean; acao: AcaoDaRegua["tipo"] }
  | { tipo: "descartada" }
  | { tipo: "falhou"; erro: ErroDeLeitura; transitorio: boolean };

const COLUMNS =
  "organization_id, plano_id, plano_agendado_id, estado, trial_ate, provedor, provedor_cliente_id, provedor_assinatura_id, " +
  "vencida_desde, proximo_vencimento, cancela_no_fim, prazo_extra_ate, ultimo_aviso, ultimo_aviso_em, relida_em, " +
  "link_de_pagamento, assinaturas_vivas, checkout_url, checkout_expira_em, checkout_sessao_id, periodo_pago_desde, " +
  "plano_troca_pendente_id, troca_id, troca_status, troca_pagamento_ref, troca_reserva_ate, pagamento_inicial_pendente, updated_at";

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
  estado: EstadoDaAssinatura;
  trial_ate: string | null;
  provedor: ProvedorDeCobranca | null;
  provedor_cliente_id: string | null;
  provedor_assinatura_id: string | null;
  vencida_desde: string | null;
  proximo_vencimento: string | null;
  cancela_no_fim: boolean;
  prazo_extra_ate: string | null;
  ultimo_aviso: AvisoDaRegua | null;
  ultimo_aviso_em: string | null;
  relida_em: string | null;
  link_de_pagamento: string | null;
  assinaturas_vivas: number;
  updated_at: string;
}

const SUSPENSION_OF_BILLING: TipoDeSuspensao = "cobranca";
const REASON_OF_SUSPENSION = "Non-payment";
const inData = (v: string | null) => (v === null ? null : new Date(v));
const inText = (d: Date | null) => (d === null ? null : d.toISOString());

async function readRow(admin: SupabaseClient, orgId: string): Promise<Row | null> {
  const { data, error } = await admin.from("cobranca_assinaturas").select(COLUMNS).eq("organization_id", orgId).maybeSingle();
  if (error) throw new Error(`cobranca: reading the subscription failed (${error.code ?? "sem_codigo"})`);
  return (data as Row | null) ?? null;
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

export async function sincronizar(
  admin: SupabaseClient,
  orgId: string,
  deps: DependenciasDaCobranca = {},
): Promise<ResultadoDaSincronizacao> {
  const now = deps.agora ?? (() => new Date());
  let first = await readRow(admin, orgId);
  if (!first) return { tipo: "isenta" };
  if (first.provedor === null || first.provedor_cliente_id === null) {
    return { tipo: "sem_provedor", acao: await aplicarRegua(admin, orgId, deps) };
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
        const { data: target, error: errorTarget } = await admin.from("cobranca_planos").select("id, nome, preco_cents, moeda, intervalo").eq("id", first.plano_troca_pendente_id).maybeSingle();
        if (errorTarget || !target) throw new Error("prorated upgrade plan unavailable");
        let priceUpdated = true;
        try {
          await adapter.trocarPlano({ assinaturaRef: first.provedor_assinatura_id, plano: {
            id: target.id, nome: target.nome, precoCents: target.preco_cents, moeda: target.moeda as Moeda, intervalo: target.intervalo,
          } });
        } catch (e) {
          if (!(e instanceof ErroDoProvedor) || e.transitorio || e.codigo === "pagamento_do_periodo_pendente") throw e;
          priceUpdated = false;
        }
        const plan = expired
          ? { plano_agendado_id: first.plano_troca_pendente_id }
          : { plano_id: first.plano_troca_pendente_id, plano_agendado_id: null };
        const { data: recording, error: errorRecording } = await admin.from("cobranca_assinaturas").update({
          ...plan, ...SEM_TROCA, updated_at: instant.toISOString(),
        }).eq("organization_id", orgId).eq("troca_id", first.troca_id).eq("troca_status", "aguardando_pagamento").select("organization_id").maybeSingle();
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
        await admin.from("cobranca_assinaturas").update(SEM_TROCA).eq("organization_id", orgId).eq("troca_id", first.troca_id);
      }
    } catch (e) {
      logger.warn("cobranca.upgrade_proporcional_pendente", { organization_id: orgId, codigo: e instanceof ErroDoProvedor ? e.codigo : "falha_interna" });
    }
  }

  const readIn = now();
  let statusLocal: Situacao;
  try {
    statusLocal = await (deps.adaptador ?? adaptadorPadrao)(provider).lerSituacao({ clienteRef: customer });
  } catch (e) {
    const errorLocal = paraErroDeLeitura(e);
    const { error } = await admin
      .from("cobranca_assinaturas")
      .update({ ultimo_erro: errorLocal, ultimo_erro_em: readIn.toISOString() })
      .eq("organization_id", orgId)
      .eq("provedor_cliente_id", customer);
    logger.warn("cobranca.leitura_falhou", {
      organization_id: orgId,
      erro: errorLocal,
      status: e instanceof ErroDoProvedor ? e.status : null,
      codigo: e instanceof ErroDoProvedor ? e.codigo : "fora_do_adaptador",
      erro_gravado: !error,
    });
    return { tipo: "falhou", erro: errorLocal, transitorio: errorLocal === "provedor_fora" };
  }

  let row: Row | null = first;
  for (let attempt = 1; ; attempt += 1) {
    if (!row || row.provedor !== provider || row.provedor_cliente_id !== customer) return { tipo: "descartada" };
    const r = aplicarLeitura(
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
      estado: r.estado,
      vencida_desde: inText(r.vencidaDesde),
      proximo_vencimento: inText(r.proximoVencimento),
      periodo_pago_desde: statusLocal.periodoPagoDesde?.toISOString() ?? null,
      cancela_no_fim: r.cancelaNoFim,
      provedor_assinatura_id: r.provedorAssinaturaId,
      assinaturas_vivas: r.assinaturasVivas,
      relida_em: readIn.toISOString(),
      ...(row.pagamento_inicial_pendente && statusLocal.existe ? { pagamento_inicial_pendente: false } : {}),
      ultimo_erro: r.ultimoErro,
      ultimo_erro_em: r.ultimoErro === null ? null : readIn.toISOString(),
      link_de_pagamento: statusLocal.linkDePagamento,
      updated_at: readIn.toISOString(),
      ...(r.planoAplicado ? { plano_id: r.planoId, plano_agendado_id: r.planoAgendadoId } : {}),
      ...(r.descartarAgendado ? { plano_agendado_id: null } : {}),
      ...(r.zerarAviso ? { ultimo_aviso: null, ultimo_aviso_em: null } : {}),
      ...(r.limparCheckout && !reservationInProgress(row, readIn)
        ? { checkout_url: null, checkout_expira_em: null, checkout_sessao_id: null }
        : {}),
    };
    const { data: applied, error } = await admin
      .from("cobranca_assinaturas")
      .update(fields)
      .eq("organization_id", orgId)
      .eq("updated_at", row.updated_at)
      .or(`relida_em.is.null,relida_em.lt."${readIn.toISOString()}"`)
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
      return { tipo: "aplicada", estado: r.estado, mudou: r.mudouEstado, acao: await aplicarRegua(admin, orgId, deps) };
    }
    if (attempt === 2) return { tipo: "descartada" };
    row = await readRow(admin, orgId);
  }
}

async function checkPrice(
  admin: SupabaseClient,
  orgId: string,
  p: { provedor: ProvedorDeCobranca; planoId: string; precoDoProvedor: number | null; assinaturaRef: string | null },
): Promise<void> {
  if (p.precoDoProvedor === null) return;
  const { data, error } = await admin.from("cobranca_planos").select("preco_cents").eq("id", p.planoId).maybeSingle();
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
  notice: AvisoDaRegua,
  since: Date | null,
  text: TextoDoAviso,
): Promise<boolean> {
  const { data, error } = await admin.rpc("fn_cobranca_registrar_aviso", {
    p_org: orgId,
    p_aviso: notice,
    p_desde: inText(since),
    p_titulo: text.titulo,
    p_corpo: text.corpo,
    p_severidade: text.severidade,
  });
  if (error) throw new Error(`cobranca: notification not recorded (${error.code ?? "sem_codigo"})`);
  return data === true;
}

const changedLocal = (data: unknown) => (data as { changed?: unknown } | null)?.changed === true;

export async function aplicarRegua(
  admin: SupabaseClient,
  orgId: string,
  deps: DependenciasDaCobranca = {},
): Promise<AcaoDaRegua["tipo"]> {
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

  const decision = decidirRegua(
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
      entradaPendente: primeiroPagamentoPendente(rowLocal),
    },
    { status: org.status, suspendedKind: org.suspended_kind },
    nowLocal,
    await (deps.tolerancia ?? toleranciaDias)(),
  );

  if (decision.estado !== rowLocal.estado || decision.gravarVencidaDesde !== null) {
    const { data: saved, error } = await admin
      .from("cobranca_assinaturas")
      .update({
        estado: decision.estado,
        ...(decision.gravarVencidaDesde ? { vencida_desde: decision.gravarVencidaDesde.toISOString() } : {}),
        updated_at: nowLocal.toISOString(),
      })
      .eq("organization_id", orgId)
      .eq("estado", rowLocal.estado)
      .select("organization_id")
      .maybeSingle();
    if (error) throw new Error(`cobranca: time transition not saved (${error.code ?? "sem_codigo"})`);
    if (!saved) return "nada";
    if (decision.estado !== rowLocal.estado) {
      auditLocal("cobranca.estado_mudou", orgId, { de: rowLocal.estado, para: decision.estado, status_bruto: "regua:fim_do_teste" });
    }
  }

  const language = normalizarIdioma(org.locale);
  const context = { idioma: language, fuso: org.timezone };
  const send = deps.enviarAviso ?? enviarAvisoAosAdmins;
  const actionLocal = decision.acao;
  switch (actionLocal.tipo) {
    case "nada":
      return "nada";
    case "reativar": {
      const { data, error } = await admin.rpc("fn_reativar_organizacao", {
        p_org: orgId,
        p_kind_exigido: SUSPENSION_OF_BILLING,
        p_ator: null,
      });
      if (error) throw new Error(`cobranca: reactivation failed (${error.code ?? "sem_codigo"})`);
      invalidateOrganization(orgId);
      if (!changedLocal(data)) return "nada";
      auditLocal("cobranca.org_reativada", orgId, { motivo: "pagamento_confirmado" });
      await send(admin, { id: orgId, idioma: language }, textoDoAviso("liberada", { ...context, data: null, origem: "atraso" }), null);
      return "reativar";
    }
    case "suspender": {
      const { data, error } = await admin.rpc("fn_cobranca_suspender_se_devendo", {
        p_org: orgId,
        p_motivo: REASON_OF_SUSPENSION,
      });
      if (error) throw new Error(`cobranca: suspension failed (${error.code ?? "sem_codigo"})`);
      invalidateOrganization(orgId);
      if (!changedLocal(data)) return "nada";
      auditLocal("cobranca.org_suspensa", orgId, { debito_desde: actionLocal.debitoDesde.toISOString() });
      const textLocal = textoDoAviso("suspensa", { ...context, data: null, origem: actionLocal.origem });
      if (await registerNotice(admin, orgId, "suspensa", actionLocal.debitoDesde, textLocal)) {
        await send(admin, { id: orgId, idioma: language }, textLocal, rowLocal.link_de_pagamento);
      }
      return "suspender";
    }
    case "avisar": {
      const textLocal2 = textoDoAviso(actionLocal.aviso, { ...context, data: actionLocal.data, origem: actionLocal.origem });
      if (!(await registerNotice(admin, orgId, actionLocal.aviso, actionLocal.debitoDesde, textLocal2))) return "nada";
      await send(admin, { id: orgId, idioma: language }, textLocal2, rowLocal.link_de_pagamento);
      return "avisar";
    }
    case "cancelar_no_provedor": {
      if (rowLocal.provedor === null || rowLocal.provedor_assinatura_id === null) return "nada";
      await (deps.adaptador ?? adaptadorPadrao)(rowLocal.provedor).cancelarNoFim(rowLocal.provedor_assinatura_id);
      const { error } = await admin
        .from("cobranca_assinaturas")
        .update({ cancela_no_fim: true, updated_at: nowLocal.toISOString() })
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
