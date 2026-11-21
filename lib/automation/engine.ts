import type { ServiceBoundary } from "@/lib/atendimento/fronteira";
/**
 * Motor de regras: consome eventos-gatilho do event_log e executa as
 * automation_rules ativas do tenant. Registrado no registry via engine.handler.
 */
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

/** Os gatilhos que o trigger do banco grava com `entity_kind='lead'` (#1528). */
const GATILHOS_DO_TRIGGER = new Set<string>(GATILHOS_DO_TRIGGER_DE_LEAD);

/** A entidade que a REGRA enxerga — nem sempre a que está gravada na linha. */
function entidadeDoEvento(row: Pick<EventRow, "event_type" | "entity_kind">): string {
  if (row.entity_kind === "lead" && GATILHOS_DO_TRIGGER.has(row.event_type)) return "crm_lead";
  return row.entity_kind;
}

interface RuleRow {
  id: string;
  name: string;
  conditions: Conditions;
  actions: Array<{ type: string; config?: Record<string, unknown> }>;
  trigger_config?: Record<string, unknown> | null;
}

/** QUAL DAS DUAS RÉGUAS DE CONTATO BARROU a regra neste evento (#2974). */
type MotivoDoBloqueio = "uma_vez_por_contato" | "intervalo_por_contato";

/** Hidrata o contexto avaliado pelas condições/ações a partir do entity do evento. */
export async function buildContext(admin: SupabaseClient, row: EventRow): Promise<Record<string, unknown>> {
  const context: Record<string, unknown> = { event: row.payload };
  // Admin client bypassa RLS — todo lookup filtra organization_id do evento
  // (doutrina multi-tenant; um FK cross-org corrompido nunca vaza pro contexto).
  const org = row.organization_id;
  // O idioma e o fuso da EMPRESA vão no contexto porque o interpolador é função
  // pura (#4339):
  const { data: organizacao } = await admin
    .from("organizations")
    .select("locale, timezone")
    .eq("id", org)
    .maybeSingle();
  anexarOpcoesDoRender(context, {
    idioma: (organizacao as { locale?: string | null } | null)?.locale,
    fuso: (organizacao as { timezone?: string | null } | null)?.timezone,
  });
  // `lead` ≡ `crm_lead` para os gatilhos do trigger do banco (#1528):
  const entidade = entidadeDoEvento(row);
  if (entidade === "crm_lead") {
    // O id vem da linha (o `fn_log_event` grava `entity_id` = payload.lead_id);
    // o payload é o fallback para fixtures e para o Reenviar.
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
      // O rótulo das opções (#3605): o card guarda `paris-franca`, e é a
      // DEFINIÇÃO do funil que diz o que o cliente deve ler.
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
      // O contato sai do COMPROMISSO, não do payload: quem escreve a regra vai
      // querer `contact.name` no texto da mensagem, e a linha do banco é a …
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
      // Até aqui o evento de mensagem hidratava só `contact`, e a regra de
      // "mensagem recebida" não tinha card nenhum para mover:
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

/**
 * Grava a linha do adiamento — a única evidência de que a regra casou e está
 * esperando.
 */
async function registrarAdiamento(
  admin: SupabaseClient,
  row: EventRow,
  rule: RuleRow,
  actionType: string,
  retryAt: string,
  puladasPelaAgenda: Map<string, string | null>,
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
          ...(puladasPelaAgenda.size ? { pular_por_agenda: Object.fromEntries(puladasPelaAgenda) } : {}),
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

/** AS DECISÕES DE PULAR CONGELADAS NAS ESPERAS DESTE EVENTO. */
async function pulosCongeladosNoEvento(
  admin: SupabaseClient,
  row: EventRow,
): Promise<{ pulos: Map<string, string | null> } | { error: string }> {
  let query = admin
    .from("automation_rule_runs")
    .select("actions_result")
    .eq("organization_id", row.organization_id)
    .eq("event_id", row.id)
    .eq("status", "adiado");
  // Nenhum run é mais velho que o evento; o limite deixa o índice por (org, created_at) trabalhar.
  if (row.created_at) query = query.gte("created_at", row.created_at);
  const { data, error } = await query;
  if (error) return { error: error.message };
  const pulos = new Map<string, string | null>();
  for (const run of (data ?? []) as Array<{ actions_result: Array<{ detail?: { pular_por_agenda?: unknown } }> | null }>) {
    const marca = run.actions_result?.[0]?.detail?.pular_por_agenda;
    if (!marca || typeof marca !== "object") continue;
    for (const [regra, compromisso] of Object.entries(marca)) {
      pulos.set(regra, typeof compromisso === "string" ? compromisso : null);
    }
  }
  return { pulos };
}

/** A regra tem um passo que escolheu "não enviar" quando há compromisso (#3813). */
function regraPulaPelaAgenda(rule: RuleRow): boolean {
  return (rule.actions ?? []).some((action) => lerEscolhaNoEnvio(action.config) === "nao_enviar");
}

/** O contato do evento, quando ele existe — direto ou via conversa. */
async function contatoDoEvento(
  admin: SupabaseClient,
  row: EventRow,
): Promise<string | null> {
  const direto = typeof row.payload.contact_id === "string" ? row.payload.contact_id : null;
  if (direto) return direto;
  const conversa =
    typeof row.payload.conversation_id === "string" ? row.payload.conversation_id : null;
  if (!conversa) return null;
  const { data } = await admin
    .from("conversations")
    .select("contact_id")
    .eq("id", conversa)
    .eq("organization_id", row.organization_id)
    .maybeSingle();
  return (data as { contact_id?: string } | null)?.contact_id ?? null;
}

/** A REGRA PEDIU "NO MÁXIMO UMA VEZ POR CONTATO"? (#2974) */
export function regraRodaUmaVezPorContato(rule: Pick<RuleRow, "trigger_config">): boolean {
  return rule.trigger_config?.uma_vez_por_contato === true;
}

/** O INTERVALO MÍNIMO POR CONTATO (#2974, fatia 2). */
export function intervaloPorContatoHoras(
  rule: Pick<RuleRow, "trigger_config">,
): number | null {
  return horasDoIntervaloNaConfig(rule.trigger_config);
}

/**
 * O contato hidratado no CONTEXTO — o do lead do evento, do compromisso, do
 * aniversário.
 */
function contatoDoContexto(context: Record<string, unknown>): string | null {
  const id = (context.contact as { id?: unknown } | undefined)?.id;
  return typeof id === "string" ? id : null;
}

/** O ESTADO PERSISTIDO: esta regra já tem execução registrada para este contato? */
async function regraJaRodouParaOCntato(
  admin: SupabaseClient,
  organizationId: string,
  ruleId: string,
  contactId: string,
): Promise<boolean> {
  const { data, error } = await admin
    .from("automation_rule_runs")
    // `limit(1)` + lista, NUNCA `maybeSingle()`: um contato pode ter VÁRIAS
    // linhas desta regra (cada mensagem dele que casou deixa uma, inclusive a
    // da própria decisão de bloqueio), e o `maybeSingle` do PostgREST responde
    // ERRO quando há mais de uma — erro que, no fail-open, voltaria a rodar a
    // regra que deveria estar bloqueada.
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

/** O INTERVALO MÍNIMO: esta regra já rodou para este contato nas últimas N horas? */
async function regraRodouNasUltimasHoras(
  admin: SupabaseClient,
  organizationId: string,
  ruleId: string,
  contactId: string,
  horas: number,
): Promise<boolean> {
  const desde = new Date(Date.now() - horas * 60 * 60 * 1000).toISOString();
  const { data, error } = await admin
    .from("automation_rule_runs")
    // `limit(1)` + lista pelo mesmo motivo da consulta de uma-vez: o
    // `maybeSingle` do PostgREST responde ERRO quando há mais de uma linha, e
    // no fail-open isso devolveria "não rodou" para o caso que ele existe para
    // barrar.
    .select("id")
    .eq("organization_id", organizationId)
    .eq("rule_id", ruleId)
    .eq("contact_id", contactId)
    .in("status", ["success", "partial"])
    .gte("created_at", desde)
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

/** A RESERVA NO BANCO — a chave (regra, contato) tomada ANTES de executar (#2974). */
async function reservarExecucaoPorContato(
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
  // Lista vazia = a chave já era de outro dreno (foi `on conflict do nothing`),
  // e o `maybeSingle` traduz isso em `data` nulo. Ninguém executa duas vezes.
  return data !== null;
}

/** A DECISÃO DE NÃO RODAR, gravada com a razão (#2974). */
async function registrarBloqueioPorLimite(
  admin: SupabaseClient,
  row: EventRow,
  rule: RuleRow,
  contactId: string,
  motivo: MotivoDoBloqueio,
): Promise<void> {
  const results: ActionResultDetail[] = (rule.actions ?? []).map((action) => ({
    type: action.type,
    status: "skipped" as const,
    error: motivo,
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

/** O estado do run a partir do desfecho de cada ação. */
export function statusDoRun(
  results: readonly ActionResultDetail[],
): "success" | "partial" | "failed" | "adiado" {
  const naoEnviadas = results.filter((r) => r.status === "failed" || r.status === "skipped").length;
  const adiados = results.filter((r) => r.status === "postponed").length;
  return naoEnviadas > 0
    ? naoEnviadas === results.length
      ? "failed"
      : "partial"
    : adiados > 0
      ? "adiado"
      : "success";
}

/** Verdadeiro quando o evento é de um contato pessoal (spec 21, caminho 8). */
async function eventoEhDeContatoPessoal(
  admin: SupabaseClient,
  row: EventRow,
): Promise<boolean> {
  try {
    const contatoId = await contatoDoEvento(admin, row);
    if (!contatoId) return false;
    const { data } = await admin
      .from("contacts")
      .select("is_personal")
      .eq("id", contatoId)
      .eq("organization_id", row.organization_id)
      .maybeSingle();
    return (data as { is_personal?: boolean } | null)?.is_personal === true;
  } catch {
    return false;
  }
}

/** O desfecho gravado no evento consumido quando a LEITURA barrou por contato. */
function detailDoBloqueio(motivos: readonly MotivoDoBloqueio[]): string {
  if (!motivos.length) return "no_match";
  return motivos.includes("intervalo_por_contato") ? "intervalo_por_contato" : "uma_vez_por_contato";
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
  if (expectedKind && entidadeDoEvento(row) !== expectedKind) {

    return { consumer_key: AUTOMATION_CONSUMER_KEY, status: "skipped", detail: "entity_kind_mismatch" };
  }

  // Contato pessoal (spec 21, caminho 8): evento de pessoal não casa com regra
  // nenhuma — nem webhook externo sai por ele.
  if (await eventoEhDeContatoPessoal(admin, row)) {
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
  const todas = (rules ?? []) as unknown as RuleRow[];
  if (!todas.length) {
    return { consumer_key: AUTOMATION_CONSUMER_KEY, status: "ok", detail: "no_rules" };
  }

  // ═══ EVENTO DIRIGIDO: A REGRA QUE O RELÓGIO APONTOU ═══
  const regraApontada = regraDoEvento(row.payload);
  const matched = regraApontada ? todas.filter((r) => r.id === regraApontada) : todas;
  if (!matched.length) {
    return { consumer_key: AUTOMATION_CONSUMER_KEY, status: "ok", detail: "no_rules" };
  }

  const context = await buildContext(admin, row);
  // O pré-check acima só acha o contato pelo payload (`contact_id`/`conversation_id`).
  if ((context.contact as { is_personal?: boolean } | undefined)?.is_personal === true) {
    return { consumer_key: AUTOMATION_CONSUMER_KEY, status: "skipped", detail: "contato_pessoal" };
  }
  const lead = context.lead as
    | { source_metadata?: Record<string, unknown> | null }
    | undefined;
  const webhookSourceId = lead?.source_metadata?.webhook_source_id;

  // ═══ "NO MÁXIMO UMA VEZ POR CONTATO" (#2974) ═══
  const contatoIdDoEvento = (await contatoDoEvento(admin, row)) ?? contatoDoContexto(context);

  // ═══ OS FATOS DO CONTATO, UMA LEITURA POR AVALIAÇÃO (#3814) ═══
  const fatosDoContato =
    contatoIdDoEvento && matched.some((rule) => usaFatosDoContato(rule.conditions ?? []))
      ? await carregarFatosDoContato(admin, row.organization_id, contatoIdDoEvento)
      : null;

  // A pergunta ao banco é feita UMA vez por regra, antes do filtro (o filtro é
  // síncrono e não pode esperar): quem já rodou para este contato está aqui.
  const motivoDoBloqueio = new Map<string, MotivoDoBloqueio>();
  for (const rule of matched) {
    if (!contatoIdDoEvento) continue;
    const horas = intervaloPorContatoHoras(rule);
    if (horas !== null) {
      if (await regraRodouNasUltimasHoras(admin, row.organization_id, rule.id, contatoIdDoEvento, horas)) {
        motivoDoBloqueio.set(rule.id, "intervalo_por_contato");
      }
      continue;
    }
    if (!regraRodaUmaVezPorContato(rule)) continue;
    if (await regraJaRodouParaOCntato(admin, row.organization_id, rule.id, contatoIdDoEvento)) {
      motivoDoBloqueio.set(rule.id, "uma_vez_por_contato");
    }
  }

  const barradasPeloLimite: Array<{ rule: RuleRow; motivo: MotivoDoBloqueio }> = [];
  const applicable = matched.filter((rule) => {
    const configuredSourceId = rule.trigger_config?.webhook_source_id;
    if (
      row.event_type === "lead.created" &&
      typeof configuredSourceId === "string" &&
      configuredSourceId !== webhookSourceId
    ) {
      return false;
    }
    if (!evaluateConditions(rule.conditions ?? [], context, fatosDoContato)) return false;
    const temLimite =
      regraRodaUmaVezPorContato(rule) || intervaloPorContatoHoras(rule) !== null;
    if (temLimite && !contatoIdDoEvento) {
      // FAIL-OPEN: sem contato resolvível a regra segue como hoje e o run
      // grava `contact_id` nulo — que é o rastro de que a conferência não …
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
    const motivo = motivoDoBloqueio.get(rule.id);
    if (motivo) {
      barradasPeloLimite.push({ rule, motivo });
      return false;
    }
    return true;
  });

  // A decisão fica REGISTRADA, ainda que nada tenha rodado: quem montou a regra
  // precisa ver na aba Atividade que ela pulou este contato de propósito.
  for (const { rule, motivo } of barradasPeloLimite) {
    if (contatoIdDoEvento) await registrarBloqueioPorLimite(admin, row, rule, contatoIdDoEvento, motivo);
  }

  if (!applicable.length) {
    return {
      consumer_key: AUTOMATION_CONSUMER_KEY,
      status: "ok",
      detail: detailDoBloqueio(barradasPeloLimite.map((b) => b.motivo)),
    };
  }

  // Pré-checagem de postpone (throttle etc.): all-or-nothing ANTES de executar
  // qualquer ação — reexecução parcial no retry seria pior que atraso.
  let adiamento: { rule: RuleRow; actionType: string; until: string } | null = null;
  const puladasPelaAgenda = new Map<string, string | null>();
  for (const rule of applicable) {
    if (adiamento && !regraPulaPelaAgenda(rule)) continue;
    let adiouAPropria = false;
    for (const action of rule.actions ?? []) {
      // A ação parada no assistido não roda agora: não pode adiar o evento inteiro.
      if (acaoFicaParada(row, action)) continue;
      const executor = getAction(action.type);
      if (!executor?.postponeUntil) continue;
      const until = await executor.postponeUntil(
        {
          admin, serviceBoundaries, organizationId: row.organization_id, ruleId: rule.id, ruleName: rule.name, event: row, context, requestId: row.id,
          anotarPuloPelaAgenda: (appointmentId) => puladasPelaAgenda.set(rule.id, appointmentId),
        },
        action.config ?? {},
      );
      if (until) {
        adiouAPropria = true;
        adiamento ??= { rule, actionType: action.type, until };
        break;
      }
    }
    if (adiouAPropria) puladasPelaAgenda.delete(rule.id);
  }
  if (adiamento) {
    // A ESPERA É UM ESTADO, e um estado que ninguém vê é indistinguível de
    // morte.
    await registrarAdiamento(admin, row, adiamento.rule, adiamento.actionType, adiamento.until, puladasPelaAgenda);
    return { consumer_key: AUTOMATION_CONSUMER_KEY, status: "retry", retry_at: adiamento.until };
  }

  // Só a regra `nao_enviar` pode ter decisão congelada; sem ela, nenhuma leitura
  // a mais.
  let pulosCongelados = new Map<string, string | null>();
  if (applicable.some(regraPulaPelaAgenda)) {
    const lidos = await pulosCongeladosNoEvento(admin, row);
    if ("error" in lidos) return { consumer_key: AUTOMATION_CONSUMER_KEY, status: "error", detail: lidos.error };
    pulosCongelados = lidos.pulos;
  }

  // ═══ A RESERVA ANTES DE EXECUTAR (#2974) ═══
  const barradasPelaReserva: RuleRow[] = [];
  if (contatoIdDoEvento) {
    for (const rule of applicable) {
      // O INTERVALO não tem reserva, e é de propósito: a chave da tabela de
      // reservas não se solta (é isso que faz "uma vez" valer), enquanto a do …
      if (intervaloPorContatoHoras(rule) !== null) continue;
      if (!regraRodaUmaVezPorContato(rule)) continue;
      if (!(await reservarExecucaoPorContato(admin, row, rule, contatoIdDoEvento))) {
        barradasPelaReserva.push(rule);
      }
    }
    for (const rule of barradasPelaReserva) {
      await registrarBloqueioPorLimite(admin, row, rule, contatoIdDoEvento, "uma_vez_por_contato");
    }
  }

  const paraExecutar = applicable.filter((rule) => !barradasPelaReserva.includes(rule));
  if (!paraExecutar.length) {
    // Toda regra que casou perdeu a corrida pela chave do contato. O desfecho é o
    // MESMO do bloqueio decidido na leitura (`detail:
    return {
      consumer_key: AUTOMATION_CONSUMER_KEY,
      status: "ok",
      detail: "uma_vez_por_contato",
    };
  }

  for (const rule of paraExecutar) {
    const results: ActionResultDetail[] = [];
    // O índice é o da lista INTEIRA — a posição do resultado em
    // `actions_result` e parte do id da entrega do webhook (#1529).
    for (const [indiceDaAcao, action] of (rule.actions ?? []).entries()) {
      const executor = getAction(action.type);
      if (!executor) {
        results.push({ type: action.type, status: "failed", error: "unknown_action" });
        continue;
      }
      // Defesa em profundidade do veto de #1528: a regra pode ter chegado por
      // outra porta que não o schema (SQL, import).
      if (acoesQueFechamLaco(row.event_type, [action]).length) {
        results.push({ type: action.type, status: "skipped", error: "acao_fecharia_laco" });
        continue;
      }
      // Doc 301 = B: a IA mexeu no modo assistido, e o que fala com o cliente
      // espera alguém disparar pela Central (`parada-no-assistido.ts`).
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
              actionIndex: indiceDaAcao,
              ruleActions: rule.actions ?? [],
              puloCongeladoPelaAgenda: pulosCongelados.has(rule.id)
                ? { appointment_id: pulosCongelados.get(rule.id) ?? null }
                : undefined,
            },
            action.config ?? {},
          ),
        );
      } catch (err) {
        results.push(falhaDeExecucaoParaRecibo(action.type, err));
      }
    }

    // ═══ O AGREGADOR TAMBÉM PRECISA DIZER A VERDADE ═══
    const status = statusDoRun(results);
    const { data: runRow, error: runErr } = await admin
      .from("automation_rule_runs")
      .insert({
        organization_id: row.organization_id,
        rule_id: rule.id,
        event_id: row.id,
        // O contato da execução (#2974): é esta linha que barra a segunda
        // passagem do MESMO contato por esta regra.
        contact_id: contatoIdDoEvento,
        status,
        actions_result: resultadosParaRecibo(results),
      })
      .select("id")
      .maybeSingle();
    if (runErr) logger.error("[automation.engine] run insert failed", { error: runErr.message });

    const paradas = results.filter((r) => r.error === MOTIVO_PARADA_NO_ASSISTIDO).map((r) => r.type);
    if (paradas.length && runRow?.id) {
      await avisarAcoesParadas(admin, {
        organizationId: row.organization_id,
        ruleName: rule.name,
        runId: runRow.id as string,
        tipos: paradas,
      });
    }

    // Audit só em falha/partial (spec §9) — não inflar audit em toda run.
    if (status !== "success") {
      void audit({
        action: "automation.rule_executed",
        organizationId: row.organization_id,
        resourceType: "automation_rule_run",
        resourceId: runRow?.id ?? null,
        metadata: { rule_id: rule.id, status, event_type: row.event_type },
      });
    }

    // run_count sem RPC de increment: read-modify-write é aceitável aqui
    // (contador informativo de UI, não invariante).
    const { data: cur } = await admin.from("automation_rules").select("run_count").eq("id", rule.id).maybeSingle();
    await admin
      .from("automation_rules")
      .update({ last_run_at: new Date().toISOString(), run_count: (cur?.run_count ?? 0) + 1 })
      .eq("id", rule.id);
  }

  return { consumer_key: AUTOMATION_CONSUMER_KEY, status: "ok" };
}
