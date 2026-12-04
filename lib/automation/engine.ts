import type { ServiceBoundary } from "@/lib/atendimento/fronteira";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { EventRow, HandlerResult } from "@/lib/event-log/dispatcher";
import { evaluateConditions, usaFatosDoContato, type Conditions } from "@/lib/automation/conditions";
import { carregarFatosDoContato } from "@/lib/automation/fatos-do-contato";
import { hidratarCamposDoFunil } from "@/lib/automation/campos-do-render";
import { anexarOpcoesDoRender } from "@/lib/automation/opcoes-do-render";
import { getAction } from "@/lib/automation/actions";
import { acaoFicaParada, avisarAcoesParadas, MOTIVO_PARADA_NO_ASSISTIDO } from "@/lib/automation/parada-no-assistido";
import { falhaDeExecucaoParaRecibo, resultadosParaRecibo } from "@/lib/automation/resultado-para-recibo";
import { horasDoIntervaloNaConfig } from "@/lib/automation/limite-por-contato";
import type { ActionResultDetail } from "@/lib/automation/types";
import { audit } from "@/lib/audit";
import { regraDoEvento } from "@/lib/automation/gatilho-de-data-do-funil";
import {
  acoesQueFechamLaco,
  ENTIDADE_ESPERADA_POR_GATILHO,
  GATILHOS_DO_TRIGGER_DE_LEAD,
} from "@/lib/schemas/webhooks";
import { logger } from "@/lib/logger";
import { lerEscolhaNoEnvio } from "@/lib/agenda/escolha-no-envio";
import { ocultarProvaMetaNaResposta } from "@/lib/leads/prova-meta-lead-submitted";

export const AUTOMATION_CONSUMER_KEY = "automation-rules";

const EXPECTED_ENTITY_KIND: Record<string, string> = ENTIDADE_ESPERADA_POR_GATILHO;


const TRIGGERS_OF_TRIGGER = new Set<string>(GATILHOS_DO_TRIGGER_DE_LEAD);


function entityOfEvent(row: Pick<EventRow, "event_type" | "entity_kind">): string {
  if (row.entity_kind === "lead" && TRIGGERS_OF_TRIGGER.has(row.event_type)) return "crm_lead";
  return row.entity_kind;
}

interface RuleRow {
  id: string;
  name: string;
  conditions: Conditions;
  actions: Array<{ type: string; config?: Record<string, unknown> }>;
  trigger_config?: Record<string, unknown> | null;
}


type BlockReason = "uma_vez_por_contato" | "intervalo_por_contato";


export async function buildContext(admin: SupabaseClient, row: EventRow): Promise<Record<string, unknown>> {
  const context: Record<string, unknown> = { event: row.payload };


  // Admin client bypassa RLS — todo lookup filtra organization_id do evento
  // (doutrina multi-tenant; um FK cross-org corrompido nunca vaza pro contexto).
  const org = row.organization_id;


  const { data: organization } = await admin
    .from("organizations")
    .select("locale, timezone")
    .eq("id", org)
    .maybeSingle();
  anexarOpcoesDoRender(context, {
    idioma: (organization as { locale?: string | null } | null)?.locale,
    fuso: (organization as { timezone?: string | null } | null)?.timezone,
  });

  const entity = entityOfEvent(row);
  if (entity === "crm_lead") {


    const payloadLeadId = typeof row.payload?.lead_id === "string" ? row.payload.lead_id : null;
    const leadId = row.entity_id ?? payloadLeadId;
    const { data: lead } = leadId
      ? await admin
          .from("crm_leads")
          .select("*")
          .eq("id", leadId)
          .eq("organization_id", org)
          .maybeSingle()
      : { data: null };
    if (lead) {
      context.lead = ocultarProvaMetaNaResposta(lead as Record<string, unknown>);
      if (lead.contact_id) {
        const { data: contact } = await admin
          .from("contacts")
          .select("*")
          .eq("id", lead.contact_id)
          .eq("organization_id", org)
          .maybeSingle();
        if (contact) context.contact = contact;
      }


      await hidratarCamposDoFunil(context, admin, org);
    }
  } else if (row.entity_kind === "contact" && row.entity_id) {
    const { data: contact } = await admin
      .from("contacts")
      .select("*")
      .eq("id", row.entity_id)
      .eq("organization_id", org)
      .maybeSingle();
    if (contact) context.contact = contact;
  } else if (row.entity_kind === "calendar_appointment" && row.entity_id) {
    const { data: appointment } = await admin
      .from("calendar_appointments")
      .select("*")
      .eq("id", row.entity_id)
      .eq("organization_id", org)
      .maybeSingle();
    if (appointment) {
      context.appointment = appointment;


      if (appointment.contact_id) {
        const { data: contact } = await admin
          .from("contacts")
          .select("*")
          .eq("id", appointment.contact_id)
          .eq("organization_id", org)
          .maybeSingle();
        if (contact) context.contact = contact;
      }
    }
  } else if (row.entity_kind === "message" && row.entity_id) {
    const contactId = row.payload.contact_id as string | undefined;
    if (contactId) {
      const { data: contact } = await admin
        .from("contacts")
        .select("*")
        .eq("id", contactId)
        .eq("organization_id", org)
        .maybeSingle();
      if (contact) context.contact = contact;


      const { data: lead } = await admin
        .from("crm_leads")
        .select("*")
        .eq("organization_id", org)
        .eq("contact_id", contactId)
        .eq("status", "open")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (lead) context.lead = ocultarProvaMetaNaResposta(lead as Record<string, unknown>);
    }
  }
  return context;
}


async function registerPostponement(
  admin: SupabaseClient,
  row: EventRow,
  rule: RuleRow,
  actionType: string,
  retryAt: string,
  skippedViaCalendar: Map<string, string | null>,
): Promise<void> {
  const { error } = await admin.from("automation_rule_runs").insert({
    organization_id: row.organization_id,
    rule_id: rule.id,
    event_id: row.id,
    status: "adiado",
    actions_result: [
      {
        type: actionType,
        status: "postponed",
        detail: {
          reason: "fora_da_janela_de_envio",
          retry_at: retryAt,
          explicacao:
            "The rule matched and is waiting for the number's sending window to reopen — nothing was attempted yet.",
          ...(skippedViaCalendar.size ? { pular_por_agenda: Object.fromEntries(skippedViaCalendar) } : {}),
        },
      },
    ],
  });
  if (error) {
    logger.error("[automation.engine] não foi possível registrar o adiamento", {
      rule_id: rule.id,
      organization_id: row.organization_id,
      error: error.message,
    });
  }
}


async function skipsFrozenInEvent(
  admin: SupabaseClient,
  row: EventRow,
): Promise<{ pulos: Map<string, string | null> } | { error: string }> {
  let query = admin
    .from("automation_rule_runs")
    .select("actions_result")
    .eq("organization_id", row.organization_id)
    .eq("event_id", row.id)
    .eq("status", "adiado");

  if (row.created_at) query = query.gte("created_at", row.created_at);
  const { data, error } = await query;
  if (error) return { error: error.message };
  const skips = new Map<string, string | null>();
  for (const run of (data ?? []) as Array<{ actions_result: Array<{ detail?: { pular_por_agenda?: unknown } }> | null }>) {
    const brand = run.actions_result?.[0]?.detail?.pular_por_agenda;
    if (!brand || typeof brand !== "object") continue;
    for (const [ruleLocal, appointmentLocal] of Object.entries(brand)) {
      skips.set(ruleLocal, typeof appointmentLocal === "string" ? appointmentLocal : null);
    }
  }
  return { pulos: skips };
}


function ruleSkipsViaCalendar(rule: RuleRow): boolean {
  return (rule.actions ?? []).some((action) => lerEscolhaNoEnvio(action.config) === "nao_enviar");
}


async function contactOfEvent(
  admin: SupabaseClient,
  row: EventRow,
): Promise<string | null> {
  const direct = typeof row.payload.contact_id === "string" ? row.payload.contact_id : null;
  if (direct) return direct;
  const conversation =
    typeof row.payload.conversation_id === "string" ? row.payload.conversation_id : null;
  if (!conversation) return null;
  const { data } = await admin
    .from("conversations")
    .select("contact_id")
    .eq("id", conversation)
    .eq("organization_id", row.organization_id)
    .maybeSingle();
  return (data as { contact_id?: string } | null)?.contact_id ?? null;
}


export function regraRodaUmaVezPorContato(rule: Pick<RuleRow, "trigger_config">): boolean {
  return rule.trigger_config?.uma_vez_por_contato === true;
}


export function intervaloPorContatoHoras(
  rule: Pick<RuleRow, "trigger_config">,
): number | null {
  return horasDoIntervaloNaConfig(rule.trigger_config);
}


function contactOfContext(context: Record<string, unknown>): string | null {
  const id = (context.contact as { id?: unknown } | undefined)?.id;
  return typeof id === "string" ? id : null;
}


async function ruleAlreadyRanForContact(
  admin: SupabaseClient,
  organizationId: string,
  ruleId: string,
  contactId: string,
): Promise<boolean> {
  const { data, error } = await admin
    .from("automation_rule_runs")





    .select("id")
    .eq("organization_id", organizationId)
    .eq("rule_id", ruleId)
    .eq("contact_id", contactId)
    .limit(1);
  if (error) {
    logger.warn(
      "[automation.engine] não foi possível conferir o limite por contato — a regra segue (fail-open)",
      { rule_id: ruleId, organization_id: organizationId, error: error.message },
    );
    return false;
  }
  return Array.isArray(data) && data.length > 0;
}


async function ruleRanInLastHours(
  admin: SupabaseClient,
  organizationId: string,
  ruleId: string,
  contactId: string,
  hours: number,
): Promise<boolean> {
  const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  const { data, error } = await admin
    .from("automation_rule_runs")




    .select("id")
    .eq("organization_id", organizationId)
    .eq("rule_id", ruleId)
    .eq("contact_id", contactId)
    .in("status", ["success", "partial"])
    .gte("created_at", since)
    .limit(1);
  if (error) {
    logger.warn(
      "[automation.engine] não foi possível conferir o intervalo por contato — a regra segue (fail-open)",
      { rule_id: ruleId, organization_id: organizationId, error: error.message },
    );
    return false;
  }
  return Array.isArray(data) && data.length > 0;
}


async function reserveExecutionByContact(
  admin: SupabaseClient,
  row: EventRow,
  rule: RuleRow,
  contactId: string,
): Promise<boolean> {
  const { data, error } = await admin
    .from("automation_rule_contact_claims")
    .upsert(
      {
        organization_id: row.organization_id,
        rule_id: rule.id,
        contact_id: contactId,
        event_id: row.id,
      },
      { onConflict: "organization_id,rule_id,contact_id", ignoreDuplicates: true },
    )
    .select("id")
    .maybeSingle();
  if (error) {
    logger.warn(
      "[automation.engine] não foi possível reservar a execução única do contato — a regra segue (fail-open)",
      { rule_id: rule.id, organization_id: row.organization_id, error: error.message },
    );
    return true;
  }


  return data !== null;
}


async function registerBlockByLimit(
  admin: SupabaseClient,
  row: EventRow,
  rule: RuleRow,
  contactId: string,
  reason: BlockReason,
): Promise<void> {
  const results: ActionResultDetail[] = (rule.actions ?? []).map((action) => ({
    type: action.type,
    status: "skipped" as const,
    error: reason,
  }));
  const { error } = await admin.from("automation_rule_runs").insert({
    organization_id: row.organization_id,
    rule_id: rule.id,
    event_id: row.id,
    contact_id: contactId,
    status: statusDoRun(results),
    actions_result: resultadosParaRecibo(results),
  });
  if (error) {
    logger.error("[automation.engine] não foi possível registrar o bloqueio por contato", {
      rule_id: rule.id,
      organization_id: row.organization_id,
      error: error.message,
    });
  }
}


export function statusDoRun(
  results: readonly ActionResultDetail[],
): "success" | "partial" | "failed" | "adiado" {
  const notSent = results.filter((r) => r.status === "failed" || r.status === "skipped").length;
  const adiados = results.filter((r) => r.status === "postponed").length;
  return notSent > 0
    ? notSent === results.length
      ? "failed"
      : "partial"
    : adiados > 0
      ? "adiado"
      : "success";
}


async function eventIsForPersonalContact(
  admin: SupabaseClient,
  row: EventRow,
): Promise<boolean> {
  try {
    const contactIdLocal = await contactOfEvent(admin, row);
    if (!contactIdLocal) return false;
    const { data } = await admin
      .from("contacts")
      .select("is_personal")
      .eq("id", contactIdLocal)
      .eq("organization_id", row.organization_id)
      .maybeSingle();
    return (data as { is_personal?: boolean } | null)?.is_personal === true;
  } catch {
    return false;
  }
}


function detailOfBlock(reasons: readonly BlockReason[]): string {
  if (!reasons.length) return "no_match";
  return reasons.includes("intervalo_por_contato") ? "intervalo_por_contato" : "uma_vez_por_contato";
}

export async function runAutomationForEvent(
  admin: SupabaseClient,
  row: EventRow,
): Promise<HandlerResult> {
  const serviceBoundaries = new Map<string, Promise<ServiceBoundary>>();
  const requestId = row.metadata?.request_id;
  const causedByRule =
    Boolean(row.metadata?.caused_by_rule) || (typeof requestId === "string" && requestId.startsWith("rule:"));
  if (causedByRule) {
    return { consumer_key: AUTOMATION_CONSUMER_KEY, status: "skipped", detail: "caused_by_rule" };
  }

  const expectedKind = EXPECTED_ENTITY_KIND[row.event_type];
  if (expectedKind && entityOfEvent(row) !== expectedKind) {

    return { consumer_key: AUTOMATION_CONSUMER_KEY, status: "skipped", detail: "entity_kind_mismatch" };
  }



  if (await eventIsForPersonalContact(admin, row)) {
    return { consumer_key: AUTOMATION_CONSUMER_KEY, status: "skipped", detail: "contato_pessoal" };
  }

  const { data: rules, error } = await admin
    .from("automation_rules")
    .select("id, name, conditions, actions, trigger_config")
    .eq("organization_id", row.organization_id)
    .eq("trigger_event", row.event_type)
    .eq("is_active", true)
    .order("created_at", { ascending: true });
  if (error) {
    return { consumer_key: AUTOMATION_CONSUMER_KEY, status: "error", detail: error.message };
  }
  const all = (rules ?? []) as unknown as RuleRow[];
  if (!all.length) {
    return { consumer_key: AUTOMATION_CONSUMER_KEY, status: "ok", detail: "no_rules" };
  }


  const referencedRule = regraDoEvento(row.payload);
  const matched = referencedRule ? all.filter((r) => r.id === referencedRule) : all;
  if (!matched.length) {
    return { consumer_key: AUTOMATION_CONSUMER_KEY, status: "ok", detail: "no_rules" };
  }

  const context = await buildContext(admin, row);

  if ((context.contact as { is_personal?: boolean } | undefined)?.is_personal === true) {
    return { consumer_key: AUTOMATION_CONSUMER_KEY, status: "skipped", detail: "contato_pessoal" };
  }
  const lead = context.lead as
    | { source_metadata?: Record<string, unknown> | null }
    | undefined;
  const webhookSourceId = lead?.source_metadata?.webhook_source_id;


  const contactIdOfEvent = (await contactOfEvent(admin, row)) ?? contactOfContext(context);


  const factsOfContact =
    contactIdOfEvent && matched.some((rule) => usaFatosDoContato(rule.conditions ?? []))
      ? await carregarFatosDoContato(admin, row.organization_id, contactIdOfEvent)
      : null;



  const reasonOfBlock = new Map<string, BlockReason>();
  for (const rule of matched) {
    if (!contactIdOfEvent) continue;
    const hours = intervaloPorContatoHoras(rule);
    if (hours !== null) {
      if (await ruleRanInLastHours(admin, row.organization_id, rule.id, contactIdOfEvent, hours)) {
        reasonOfBlock.set(rule.id, "intervalo_por_contato");
      }
      continue;
    }
    if (!regraRodaUmaVezPorContato(rule)) continue;
    if (await ruleAlreadyRanForContact(admin, row.organization_id, rule.id, contactIdOfEvent)) {
      reasonOfBlock.set(rule.id, "uma_vez_por_contato");
    }
  }

  const blockedByLimit: Array<{ rule: RuleRow; motivo: BlockReason }> = [];
  const applicable = matched.filter((rule) => {
    const configuredSourceId = rule.trigger_config?.webhook_source_id;
    if (
      row.event_type === "lead.created" &&
      typeof configuredSourceId === "string" &&
      configuredSourceId !== webhookSourceId
    ) {
      return false;
    }
    if (!evaluateConditions(rule.conditions ?? [], context, factsOfContact)) return false;
    const hasLimit =
      regraRodaUmaVezPorContato(rule) || intervaloPorContatoHoras(rule) !== null;
    if (hasLimit && !contactIdOfEvent) {


      logger.warn(
        "[automation.engine] regra com limite por contato sem contato resolvível — segue como sempre (fail-open)",
        {
          rule_id: rule.id,
          organization_id: row.organization_id,
          event_id: row.id,
          event_type: row.event_type,
        },
      );
      return true;
    }
    const reason = reasonOfBlock.get(rule.id);
    if (reason) {
      blockedByLimit.push({ rule, motivo: reason });
      return false;
    }
    return true;
  });



  for (const { rule, motivo: reason } of blockedByLimit) {
    if (contactIdOfEvent) await registerBlockByLimit(admin, row, rule, contactIdOfEvent, reason);
  }

  if (!applicable.length) {
    return {
      consumer_key: AUTOMATION_CONSUMER_KEY,
      status: "ok",
      detail: detailOfBlock(blockedByLimit.map((b) => b.motivo)),
    };
  }



  let postponement: { rule: RuleRow; actionType: string; until: string } | null = null;
  const skippedViaCalendar = new Map<string, string | null>();
  for (const rule of applicable) {
    if (postponement && !ruleSkipsViaCalendar(rule)) continue;
    let postponedAOwn = false;
    for (const action of rule.actions ?? []) {

      if (acaoFicaParada(row, action)) continue;
      const executor = getAction(action.type);
      if (!executor?.postponeUntil) continue;
      const until = await executor.postponeUntil(
        {
          admin, serviceBoundaries, organizationId: row.organization_id, ruleId: rule.id, ruleName: rule.name, event: row, context, requestId: row.id,
          anotarPuloPelaAgenda: (appointmentId) => skippedViaCalendar.set(rule.id, appointmentId),
        },
        action.config ?? {},
      );
      if (until) {
        postponedAOwn = true;
        postponement ??= { rule, actionType: action.type, until };
        break;
      }
    }
    if (postponedAOwn) skippedViaCalendar.delete(rule.id);
  }
  if (postponement) {


    await registerPostponement(admin, row, postponement.rule, postponement.actionType, postponement.until, skippedViaCalendar);
    return { consumer_key: AUTOMATION_CONSUMER_KEY, status: "retry", retry_at: postponement.until };
  }



  let skipsFrozen = new Map<string, string | null>();
  if (applicable.some(ruleSkipsViaCalendar)) {
    const read = await skipsFrozenInEvent(admin, row);
    if ("error" in read) return { consumer_key: AUTOMATION_CONSUMER_KEY, status: "error", detail: read.error };
    skipsFrozen = read.pulos;
  }


  const blockedViaReservation: RuleRow[] = [];
  if (contactIdOfEvent) {
    for (const rule of applicable) {


      if (intervaloPorContatoHoras(rule) !== null) continue;
      if (!regraRodaUmaVezPorContato(rule)) continue;
      if (!(await reserveExecutionByContact(admin, row, rule, contactIdOfEvent))) {
        blockedViaReservation.push(rule);
      }
    }
    for (const rule of blockedViaReservation) {
      await registerBlockByLimit(admin, row, rule, contactIdOfEvent, "uma_vez_por_contato");
    }
  }

  const toExecute = applicable.filter((rule) => !blockedViaReservation.includes(rule));
  if (!toExecute.length) {


    return {
      consumer_key: AUTOMATION_CONSUMER_KEY,
      status: "ok",
      detail: "uma_vez_por_contato",
    };
  }

  for (const rule of toExecute) {
    const results: ActionResultDetail[] = [];


    for (const [indexOfAction, action] of (rule.actions ?? []).entries()) {
      const executor = getAction(action.type);
      if (!executor) {
        results.push({ type: action.type, status: "failed", error: "unknown_action" });
        continue;
      }


      if (acoesQueFechamLaco(row.event_type, [action]).length) {
        results.push({ type: action.type, status: "skipped", error: "acao_fecharia_laco" });
        continue;
      }


      if (acaoFicaParada(row, action)) {
        results.push({ type: action.type, status: "skipped", error: MOTIVO_PARADA_NO_ASSISTIDO });
        continue;
      }
      try {
        results.push(
          await executor.execute(
            {
              admin,
              serviceBoundaries,
              organizationId: row.organization_id,
              ruleId: rule.id,
              ruleName: rule.name,
              event: row,
              context,
              requestId: row.id,
              actionIndex: indexOfAction,
              ruleActions: rule.actions ?? [],
              puloCongeladoPelaAgenda: skipsFrozen.has(rule.id)
                ? { appointment_id: skipsFrozen.get(rule.id) ?? null }
                : undefined,
            },
            action.config ?? {},
          ),
        );
      } catch (err) {
        results.push(falhaDeExecucaoParaRecibo(action.type, err));
      }
    }


    const status = statusDoRun(results);
    const { data: runRow, error: runErr } = await admin
      .from("automation_rule_runs")
      .insert({
        organization_id: row.organization_id,
        rule_id: rule.id,
        event_id: row.id,


        contact_id: contactIdOfEvent,
        status,
        actions_result: resultadosParaRecibo(results),
      })
      .select("id")
      .maybeSingle();
    if (runErr) logger.error("[automation.engine] run insert failed", { error: runErr.message });

    const stops = results.filter((r) => r.error === MOTIVO_PARADA_NO_ASSISTIDO).map((r) => r.type);
    if (stops.length && runRow?.id) {
      await avisarAcoesParadas(admin, {
        organizationId: row.organization_id,
        ruleName: rule.name,
        runId: runRow.id as string,
        tipos: stops,
      });
    }


    if (status !== "success") {
      void audit({
        action: "automation.rule_executed",
        organizationId: row.organization_id,
        resourceType: "automation_rule_run",
        resourceId: runRow?.id ?? null,
        metadata: { rule_id: rule.id, status, event_type: row.event_type },
      });
    }



    const { data: cur } = await admin.from("automation_rules").select("run_count").eq("id", rule.id).maybeSingle();
    await admin
      .from("automation_rules")
      .update({ last_run_at: new Date().toISOString(), run_count: (cur?.run_count ?? 0) + 1 })
      .eq("id", rule.id);
  }

  return { consumer_key: AUTOMATION_CONSUMER_KEY, status: "ok" };
}
