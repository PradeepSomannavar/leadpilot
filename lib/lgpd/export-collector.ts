
import { createAdminClient } from "@/lib/supabase/admin";
import { isAgentServing } from "@/lib/ai/agents/no-ar";
import {
  controllerArt15,
  type ControllerArt15,
} from "@/lib/legal/art15";
import {
  lawCitation,
  DEFAULT_COUNTRY,
  countryProfile,
  type SupervisoryAuthority,
  type CountryProfile,
} from "@/lib/legal/perfil-do-pais";
import { logger } from "@/lib/logger";
import { textoLegivelDeMencao } from "@/lib/notifications/mentions";
import { readableFields, graphQuestions, type ReadableField } from "@/lib/lgpd/campos-personalizados";
import { maskPhone } from "@/lib/lgpd/mask";
import { phoneLookupVariants } from "@/lib/channels/phone-variants";
import type { Json } from "@/lib/database.types";

// Public types

export interface ContactSnapshot {
  id: string;
  name: string | null;
  display_name: string | null;

  address_book_name: string | null;

  zip_code: string | null;
  street: string | null;
  number: string | null;
  complement: string | null;
  district: string | null;
  city: string | null;
  state: string | null;
  email: string | null;
  phone_number: string | null;
  cpf_present: boolean;
  birthdate: string | null;
  is_blocked: boolean;
  is_anonymized: boolean;
  consent: Record<string, unknown> | null;
  tags: string[];
  source: string | null;
  source_metadata: Record<string, unknown> | null;
  created_at: string;
  last_activity_at: string | null;

  first_service_at: string | null;

  additional_phones?: ContactPhoneSnapshot[];

  custom_fields: Record<string, unknown>;

  campos_legiveis: ReadableField[];

  cpf_informado_na_conversa: boolean;
}


export interface ContactPhoneSnapshot {
  phone_number: string;
  tipo: string;
  whatsapp: string;
  rotulo: string | null;
  origem: string;

  wa_lid: string | null;
  created_at: string;
}

export interface ConsentRow {
  scope: string;
  granted: boolean;
  granted_at: string | null;
  source?: string | null;
}

export interface ConversationRow {
  id: string;
  status: string;
  channel: string;
  last_inbound_at: string | null;
  last_message_at: string | null;
  is_group: boolean;
  created_at: string;
}

export interface MessageRow {
  id: string;
  conversation_id: string;
  direction: string;
  type: string;
  status: string;
  body: string | null;
  has_media: boolean;

  media_derived_text: string | null;
  sent_at: string | null;
  created_at: string;
}

export interface LeadRow {
  id: string;
  pipeline_id: string;
  stage_id: string;
  title: string | null;
  status: string;
  value_cents: number | null;
  currency: string | null;
  created_at: string;
}

export interface OrderRow {
  id: string;
  external_id: string | null;
  external_provider: string | null;
  status: string;
  total_cents: number | null;
  currency: string | null;
  ordered_at: string | null;
}

export interface ActivityRow {
  id: string;
  lead_id: string | null;
  type: string;
  source_module: string | null;
  performed_at: string;
}


export interface LeadFieldProposalRow {
  id: string;
  lead_id: string;
  campo: string;
  valor_proposto: unknown;
  valor_anterior: unknown;
  trecho: string | null;
  attachment_id: string | null;
  status: string;
  proposed_at: string;
  expires_at: string;
  decided_at: string | null;
}



export interface McpAccessRow {
  servidor_id: string;
  escopos: string[];
  criado_em: string | null;
  expira_em?: string | null;
  usado_em?: string | null;
  ultimo_uso_em?: string | null;
  revogado_em?: string | null;
}

export interface CheckpointRow {
  id: string;
  rolling_summary: string;
  commitments: unknown;
  objections: unknown;
  next_action: string | null;
  created_at: string;
}


export interface ChannelSessionGroupRow {
  id: string;
  group_chat_id: string;
  subject: string | null;
  enabled: boolean;
  enabled_at: string | null;
  created_at: string;
}

export interface AppointmentRow {
  id: string;
  title: string | null;
  description: string | null;
  notes: string | null;
  location_details: string | null;
  cancellation_reason: string | null;
  starts_at: string;
  ends_at: string;
  time_zone: string;
  status: string;
  google_base_projection?: Json | null;
  google_conflict?: Json | null;
  google_pending_write?: Json | null;
  meeting_url?: string | null;
  meeting_state?: string;
}


export interface WaitlistRow {
  id: string;
  event_type_id: string;
  status: string;
  urgencia: number;
  janelas: Json;
  antecedencia_minima_horas: number;
  valido_ate: string | null;
  consentimento_em: string;
  consentimento_origem: string;
  oferta_appointment_id: string | null;
  oferta_expira_em: string | null;
  ofertada_em: string | null;
  observacoes: string | null;
  created_by_kind: string;
  created_at: string;
  updated_at: string;
}

export interface SaleRow {
  id: string;
  number: number;
  status: string;
  total_cents: number;
  currency: string;
  notes: string | null;
  cancel_reason: string | null;
  reverse_reason: string | null;
  finalized_at: string | null;
  created_at: string;
}


export interface ProposalRow {
  id: string;
  numero: number | null;
  ano: number | null;
  titulo: string;
  status: string;
  total_cents: number;
  moeda: string;
  valid_until: string | null;
  sent_at: string | null;
  decided_at: string | null;
  destinatario_nome: string | null;
  resumo_comercial: string | null;

  tem_pdf: boolean;
  created_at: string;
}



export interface ScheduledMessageRow {
  id: string;
  title: string | null;
  body: string;
  scheduled_at: string;
  status: string;
  created_at: string;
}

export interface TaskRow {
  id: string;
  title: string;
  description: string | null;
  due_date: string | null;
  status: string;
  priority: string;
}


export interface CaptureRow {
  id: string;
  source_name: string | null;
  outcome: string;
  captured_name: string | null;
  captured_phone: string | null;
  captured_email: string | null;
  fields: unknown;
  utm: unknown;
  remote_ip: string | null;
  user_agent: string | null;
  received_at: string;
}


export interface HonorariosContratoRow {
  id: string;
  lead_id: string | null;
  modelo: string;
  valor_fixo_cents: number | null;
  percentual_exito: number | null;
  repasse_advogado_pct: number | null;
  created_at: string;
}


export interface FeeInstallmentRow {
  id: string;
  contrato_id: string;
  numero: number;
  vencimento: string;
  valor_cents: number;
  status: string;
  financial_entry_id: string | null;
}

export interface AuditRow {
  id: string;
  action: string;
  resource_type: string | null;
  resource_id: string | null;
  created_at: string;
}


export interface MeetingDeliveryRow {
  id: string;
  status: string;
  created_at: string;
  run_after: string;
  appointment_id: string | null;
}


export interface AppointmentNoticeRow {
  id: string;
  ref_id: string | null;
  title: string;
  body: string | null;
  status: string;
  created_at: string;
  resolved_at: string | null;
}


export interface CaseRow {
  id: string;
  conversation_id: string;
  status: string;
  title: string;
  summary: string;
  blocker: string;
  source: string;
  opened_at: string;
  closed_at: string | null;
  created_at: string;
}


export interface CaseEventRow {
  id: string;
  case_id: string;
  kind: string;
  actor_kind: string;
  human_action: string | null;
  body: string | null;
  metadata: unknown;
  created_at: string;
}


export interface CaseChatMessageRow {
  id: string;
  case_id: string;
  turn_id: string;
  author_kind: string;
  body: string | null;
  error_code: string | null;
  created_at: string;
}


export interface CustomerServiceHandoffRow {
  id: string;
  conversation_id: string;
  caso_id: string | null;
  motor: string;
  origem: string;
  motivo_codigo: string;
  title: string | null;
  body: string;
  notes: string | null;
  content: string | null;
  tentativas: unknown;
  cliente_avisado: boolean | null;
  aviso_motivo_codigo: string | null;
  criado_em: string;
  reconhecido_em: string | null;
}


export interface CaseNoticeDeliveryRow {
  id: string;
  case_id: string;
  destino_mascarado: string | null;
  status: string;
  erro_codigo: string | null;
  tentativas: number;
  enviado_em: string | null;
  created_at: string;
}


export interface RequestRow {
  id: string;
  agent_case_id: string | null;
  origem: string;
  assunto: string | null;
  estado: string;
  dono_kind: string;
  proximo_passo: string | null;
  desfecho: string | null;
  aberta_em: string;
  fechada_em: string | null;
}


export interface VoiceCallRow {
  id: string;
  direction: string;
  peer_phone: string;
  status: string;
  end_reason: string | null;
  started_at: string;
  answered_at: string | null;
  ended_at: string | null;
  duration_ms: number | null;
}


export interface ProspectingCandidateRow {
  id: string;
  campaign_id: string;
  place_id: string;
  phone: string | null;
  data: Json;
  status: string;
  lead_id: string | null;
  conversation_id: string | null;
  attempted_at: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}


export interface MetaCtwaClickRow {
  ctwa_clid: string;
  captured_at: string;
  status: string;
  attempted_at: string | null;
  created_at: string;
}


export interface CampaignRecipientRow {
  id: string;
  campaign_id: string;
  status: string;
  eligibility_status: string;
  exclusion_reason: string | null;
  rendered_body: string | null;
  sent_at: string | null;
  delivered_at: string | null;
  read_at: string | null;
  replied_at: string | null;
  opted_out_at: string | null;
}


export interface CampaignSuppressionRow {
  id: string;
  address_tail: string | null;
  reason: string | null;
  source: string;
  created_at: string;
}


export interface DocumentArt15 {

  finalidades: string | null;

  destinatarios: string | null;

  prazo_conservacao: string | null;

  autoridade: SupervisoryAuthority;

  decisoes_automatizadas: string;
}

export interface ExportPayload {
  request_id: string;
  organization_id: string;

  organization_legal_name: string;

  organization_display_name: string;

  dpo_email: string | null;

  lei_citada: string | null;

  lei_rotulo?: string;

  papel_controlador?: string;

  papel_encarregado?: string;

  fuso?: string;

  art15?: DocumentArt15;

  messages_completas?: MessageRow[];

  secoes_no_limite?: string[];

  documento_rotulo: string;
  generated_at: string;
  no_local_footprint: boolean;
  contact: ContactSnapshot | null;
  consents: ConsentRow[];
  conversations: ConversationRow[];
  messages_count_total: number;
  messages_recent: MessageRow[];
  leads: LeadRow[];

  honorarios_contratos: HonorariosContratoRow[];
  honorarios_parcelas: FeeInstallmentRow[];

  cadencias_inscricoes?: { id: string; cadence_id: string; lead_id: string; status: string; motivo_parada: string | null; rastreio_consentido: boolean; consentimento_em: string | null; emails_enviados: number; aberturas: number; created_at: string; concluida_em: string | null; parada_em: string | null }[];
  cadencias_eventos?: { id: string; enrollment_id: string; tipo: string; created_at: string }[];
  lead_field_proposals: LeadFieldProposalRow[];
  orders: OrderRow[];
  activities: ActivityRow[];
  checkpoints: CheckpointRow[];

  mcp_pedidos_de_acesso?: McpAccessRow[];
  mcp_acessos?: McpAccessRow[];
  appointments: AppointmentRow[];

  calendar_waitlist?: WaitlistRow[];
  sales: SaleRow[];
  proposals: ProposalRow[];
  tasks: TaskRow[];

  scheduled_messages?: ScheduledMessageRow[];
  webhook_captures: CaptureRow[];
  audit_log_extract: AuditRow[];
  meeting_deliveries: MeetingDeliveryRow[];
  appointment_notices: AppointmentNoticeRow[];

  voice_calls: VoiceCallRow[];
  prospecting_candidates: ProspectingCandidateRow[];

  meta_ctwa_click_dispatches?: MetaCtwaClickRow[];

  cases: CaseRow[];
  case_events: CaseEventRow[];
  demandas: RequestRow[];

  case_chat_messages: CaseChatMessageRow[];

  passagens: CustomerServiceHandoffRow[];
  avisos_de_caso: CaseNoticeDeliveryRow[];

  campaign_recipients: CampaignRecipientRow[];

  campaign_suppressions: CampaignSuppressionRow[];

  channel_session_groups: ChannelSessionGroupRow[];

  group_messages_authored: MessageRow[];

  conversation_drafts?: Array<{
    id: string;
    conversation_id: string;
    body: string;
    source: string;
    consumed_at: string | null;
    created_at: string;
  }>;

  conversation_notes?: Array<{
    id: string;
    conversation_id: string;
    body: string;
    media_storage_path: string | null;
    media_mime: string | null;
    media_size_bytes: number | null;
    created_at: string;
    created_by_name: string | null;
  }>;

  contact_field_proposals?: Array<{
    id: string;
    campo: string;
    valor_proposto: string;
    valor_anterior: string | null;
    conversation_id: string | null;
    trecho: string | null;
    status: string;
    proposed_at: string;
    decided_at: string | null;
    motivo_recusa: string | null;
  }>;


  lead_attachments?: Array<{
    id: string;
    lead_id: string;
    field_key: string;
    file_name: string;
    mime_type: string;
    file_size: number;
    created_at: string;
  }>;
  lead_notes?: Array<{
    id: string;
    headline: string | null;
    body: string | null;
    created_at: string | null;
    updated_at: string | null;
  }>;

  ai_agent_runs?: Array<{
    id: string;
    tool_calls: unknown;
    created_at: string | null;
  }>;
  /**
   * Estado da lead (#1957): `lead_state.next_action` (texto) e `qualification`
   * (jsonb) descrevem o titular por máquina. Redigidos na cascata;
   */
  lead_state?: Array<{
    id: string;
    next_action: string | null;
    qualification: unknown;
    updated_at: string | null;
  }>;

  b2b?: {
    pessoa: {
      id: string;
      full_name: string;
      email: string | null;
      notes: string | null;
      created_at: string;
    } | null;
    vinculos: Array<{
      company_id: string;
      job_title: string | null;
      department: string | null;
      is_decision_maker: boolean;
      notes: string | null;
    }>;
    linhas_importadas: Array<{
      id: string;
      batch_id: string;
      row_number: number;
      status: string;
      raw_data: unknown;
      normalized_data: unknown;
      error: string | null;
      created_at: string;
    }>;
  };
  reply_drafts?: Array<{
    id: string;
    status: string;
    original_body: string | null;
    edited_body: string | null;
    approved_body: string | null;
    proposals: unknown;
    feedback: unknown;
    created_at: string;
  }>;
}

// collectExportData

interface CollectArgs {
  organizationId: string;
  requestId: string;
  contactId: string | null;
  externalCustomerId: string | null;

  dpoDaInstalacao?: string | null;

  pais?: string | null;
}

const RECENT_MESSAGES_LIMIT = 100;

const MESSAGES_BY_PAGE = 500;
const AUDIT_LIMIT = 200;


interface Controller {
  legal_name: string;
  display_name: string;
  dpo_email: string | null;

  country: string | null;

  timezone: string | null;

  art15: ControllerArt15;
}


async function readController(
  admin: ReturnType<typeof createAdminClient>,
  organizationId: string,
  requestId: string,
  dpoOfInstallation: string | null,
): Promise<Controller> {
  const empty: Controller = {
    legal_name: "",
    display_name: "",
    dpo_email: dpoOfInstallation,
    country: null,
    timezone: null,
    art15: { finalidades: null, destinatarios: null, prazo_conservacao: null },
  };
  const { data, error } = await admin
    .from("organizations")
    .select("legal_name, display_name, dpo_email, country, timezone, settings")
    .eq("id", organizationId)
    .maybeSingle();
  if (error || !data) {
    logger.warn("[lgpd-export-worker] organization load failed", {
      request_id: requestId,
      error: error?.message ?? "not_found",
    });
    return empty;
  }
  return {
    legal_name: data.legal_name ?? "",
    display_name: data.display_name ?? "",
    dpo_email: data.dpo_email?.trim() || dpoOfInstallation,
    country: (data as { country?: string | null }).country ?? null,
    timezone: (data as { timezone?: string | null }).timezone ?? null,
    art15: controllerArt15((data as { settings?: unknown }).settings),
  };
}

export function toolCallsForDataSubject(toolCalls: unknown): unknown[] {
  const steps = Array.isArray(toolCalls) ? (toolCalls as unknown[]) : [];
  return steps.map((p) => {
    const step = (p ?? {}) as {
      step?: unknown;
      tool_name?: unknown;
      redacted?: unknown;
      tool_calls?: unknown;
    };
    const calls = Array.isArray(step.tool_calls) ? (step.tool_calls as unknown[]) : [];
    return {
      ...(step.step !== undefined ? { step: step.step } : {}),
      ...(typeof step.tool_name === "string" ? { tool_name: step.tool_name } : {}),
      ...(step.redacted === true ? { redacted: true } : {}),
      tool_calls: calls.map((c) => {
        const call = (c ?? {}) as { tool_name?: unknown; args?: unknown };
        return {
          tool_name: typeof call.tool_name === "string" ? call.tool_name : "unknown",
          ...(call.args !== undefined ? { args: call.args } : {}),
        };
      }),
    };
  });
}

export async function collectExportData(args: CollectArgs): Promise<ExportPayload> {
  const admin = createAdminClient();
  const { organizationId, requestId, externalCustomerId } = args;


  const read = await readController(admin, organizationId, requestId, args.dpoDaInstalacao ?? null);
  const controller = args.pais === undefined ? read : { ...read, country: args.pais };
  let contactId = args.contactId;

  // Resolve contact_id when only external customer id is provided.
  if (!contactId && externalCustomerId) {
    const { data, error } = await admin
      .from("contacts")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("source", "nuvemshop")
      .eq("source_metadata->>nuvemshop_customer_id", externalCustomerId)
      .maybeSingle();
    if (error) {
      logger.warn("[lgpd-export-worker] resolve-by-external failed", {
        request_id: requestId,
        error: error.message,
      });
    }
    if (data) contactId = data.id;
  }

  // No contact AND no external customer -> empty footprint.
  if (!contactId && !externalCustomerId) {
    return emptyPayload(requestId, organizationId, controller);
  }



  const profile = countryProfile(controller.country);


  const decisionsAutomated =
    profile.codigo === DEFAULT_COUNTRY
      ? ""
      : await describeDecisionsAutomated(admin, organizationId, requestId);



  const sectionsInLimit: string[] = [];
  const checkLimit = (section: string, rows: readonly unknown[] | null, limit: number) => {
    if ((rows?.length ?? 0) >= limit && !sectionsInLimit.includes(section)) sectionsInLimit.push(section);
  };

  // Contact snapshot (PII intentionally retained — this report is the data
  // owner's right of access; only logs/metadata stay sanitized).
  let contact: ContactSnapshot | null = null;
  let contactLid: string | null = null;
  if (contactId) {
    const { data, error } = await admin
      .from("contacts")
      .select(
        "id, name, display_name, address_book_name, zip_code, street, number, complement, district, city, state, email, phone_number, wa_lid, cpf_encrypted, birthdate, is_blocked, is_anonymized, consent, tags, source, source_metadata, custom_fields, created_at, last_activity_at, first_service_at",
      )
      .eq("organization_id", organizationId)
      .eq("id", contactId)
      .maybeSingle();
    if (error) {
      logger.warn("[lgpd-export-worker] contact load failed", {
        request_id: requestId,
        error: error.message,
      });
    }
    if (data) {
      const customFields =
        data.custom_fields && typeof data.custom_fields === "object" && !Array.isArray(data.custom_fields)
          ? (data.custom_fields as Record<string, unknown>)
          : {};


      const graphs: unknown[] = [];
      const { data: enrollments, error: enrollmentsError } = await admin
        .from("followup_enrollments")
        .select("version_id")
        .eq("organization_id", organizationId)
        .eq("contact_id", contactId)
        .order("started_at", { ascending: false })
        .limit(50);
      const versionIds = [
        ...new Set((enrollments ?? []).flatMap((r) => (r.version_id ? [r.version_id as string] : []))),
      ];
      if (versionIds.length > 0 && !enrollmentsError) {
        const { data: versions, error: versionsErr } = await admin
          .from("followup_flow_versions")
          .select("id, graph")
          .eq("organization_id", organizationId)
          .in("id", versionIds);
        if (versionsErr) {
          logger.warn("[lgpd-export-worker] roteiros load failed", { request_id: requestId, error: versionsErr.message });
        }
        const byId = new Map((versions ?? []).map((v) => [v.id as string, v.graph]));
        for (const id of versionIds) graphs.push(byId.get(id));
      }
      if (enrollmentsError) {
        logger.warn("[lgpd-export-worker] roteiros load failed", {
          request_id: requestId,
          error: enrollmentsError.message,
        });
      }
      const readable = readableFields(customFields, graphQuestions(graphs));
      contactLid = data.wa_lid ?? null;
      contact = {
        id: data.id,
        name: data.name ?? null,
        display_name: data.display_name ?? null,
        address_book_name: data.address_book_name ?? null,
        zip_code: data.zip_code ?? null,
        street: data.street ?? null,
        number: data.number ?? null,
        complement: data.complement ?? null,
        district: data.district ?? null,
        city: data.city ?? null,
        state: data.state ?? null,
        email: data.email ?? null,
        phone_number: data.phone_number ?? null,
        cpf_present: Boolean(data.cpf_encrypted),
        birthdate: data.birthdate ?? null,
        is_blocked: Boolean(data.is_blocked),
        is_anonymized: Boolean(data.is_anonymized),
        consent: (data.consent as Record<string, unknown> | null) ?? null,
        tags: Array.isArray(data.tags) ? (data.tags as string[]) : [],
        source: data.source ?? null,
        source_metadata: (data.source_metadata as Record<string, unknown> | null) ?? null,
        created_at: data.created_at,
        last_activity_at: data.last_activity_at ?? null,
        first_service_at: data.first_service_at ?? null,
        custom_fields: customFields,
        campos_legiveis: readable.campos,
        cpf_informado_na_conversa: readable.cpfInformado,
      };
    }
  }



  let phonesExtras: ContactPhoneSnapshot[] = [];
  if (contactId) {
    const { data, error } = await admin
      .from("contact_phones")
      .select("phone_number, tipo, whatsapp, rotulo, origem, wa_lid, created_at")
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .order("created_at", { ascending: true });
    if (error) {
      logger.warn("[lgpd-export-worker] contact phones load failed", {
        request_id: requestId,
        error: error.message,
      });
    }
    phonesExtras = (data ?? []).map((t) => ({
      phone_number: t.phone_number,
      tipo: t.tipo,
      whatsapp: t.whatsapp,
      rotulo: t.rotulo ?? null,
      origem: t.origem,
      wa_lid: t.wa_lid ?? null,
      created_at: t.created_at,
    }));
  }
  if (contact && phonesExtras.length > 0) contact.additional_phones = phonesExtras;

  // No `consents` table in current schema; legal basis is in contacts.consent JSONB.
  const consents: ConsentRow[] = [];
  if (contact?.consent && typeof contact.consent === "object") {
    for (const [scope, value] of Object.entries(contact.consent)) {
      if (value && typeof value === "object") {
        const v = value as Record<string, unknown>;
        consents.push({
          scope,
          granted: Boolean(v.granted),
          granted_at: typeof v.granted_at === "string" ? v.granted_at : null,
          source: typeof v.source === "string" ? v.source : null,
        });
      } else {
        consents.push({
          scope,
          granted: Boolean(value),
          granted_at: null,
        });
      }
    }
  }

  // Conversations.
  let conversations: ConversationRow[] = [];
  if (contactId) {
    const { data, error } = await admin
      .from("conversations")
      .select("id, status, channel, last_inbound_at, last_message_at, is_group, created_at")
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .order("last_message_at", { ascending: false, nullsFirst: false })
      .limit(500);
    if (error) {
      logger.warn("[lgpd-export-worker] conversations load failed", {
        request_id: requestId,
        error: error.message,
      });
    } else if (data) {
      checkLimit("conversations", data, 500);
      conversations = data.map((c) => ({
        id: c.id,
        status: c.status,
        channel: c.channel,
        last_inbound_at: c.last_inbound_at,
        last_message_at: c.last_message_at,
        is_group: Boolean(c.is_group),
        created_at: c.created_at,
      }));
    }
  }

  // Messages — count total + sample recent.
  const toMessage = (m: {
    id: string;
    conversation_id: string;
    direction: string;
    type: string;
    status: string;
    body: string | null;
    media_url: string | null;
    media_derived_text: string | null;
    sent_at: string | null;
    created_at: string;
  }): MessageRow => ({
    id: m.id,
    conversation_id: m.conversation_id,
    direction: m.direction,
    type: m.type,
    status: m.status,
    body: m.body,
    has_media: Boolean(m.media_url),
    media_derived_text: m.media_derived_text ?? null,
    sent_at: m.sent_at,
    created_at: m.created_at,
  });
  let messages_count_total = 0;
  let messages_recent: MessageRow[] = [];

  let messagesComplete: MessageRow[] | null = null;
  if (contactId) {
    const { count, error: countErr } = await admin
      .from("messages")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId);
    if (countErr) {
      logger.warn("[lgpd-export-worker] messages count failed", {
        request_id: requestId,
        error: countErr.message,
      });
    } else {
      messages_count_total = count ?? 0;
    }

    const { data, error } = await admin
      .from("messages")
      .select("id, conversation_id, direction, type, status, body, media_url, media_derived_text, sent_at, created_at")
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .order("created_at", { ascending: false })
      .limit(RECENT_MESSAGES_LIMIT);
    if (error) {
      logger.warn("[lgpd-export-worker] messages recent load failed", {
        request_id: requestId,
        error: error.message,
      });
    } else if (data) {
      messages_recent = data.map(toMessage);
    }


    const complete: MessageRow[] = [];
    for (let of = 0; ; of += MESSAGES_BY_PAGE) {
      const { data, error } = await admin
        .from("messages")
        .select(
          "id, conversation_id, direction, type, status, body, media_url, media_derived_text, sent_at, created_at",
        )
        .eq("organization_id", organizationId)
        .eq("contact_id", contactId)
        .order("created_at", { ascending: false })
        .range(of, of + MESSAGES_BY_PAGE - 1);
      if (error) {
        logger.warn("[lgpd-export-worker] messages completas load failed", {
          request_id: requestId,
          error: error.message,
        });


        if (!sectionsInLimit.includes("messages_completas")) {
          sectionsInLimit.push("messages_completas");
        }
        break;
      }
      const rows = data ?? [];
      complete.push(...rows.map(toMessage));
      if (rows.length < MESSAGES_BY_PAGE) break;
    }
    messagesComplete = complete;
  }

  // Leads (direct contact_id FK on crm_leads).
  let leads: LeadRow[] = [];
  if (contactId) {
    const { data, error } = await admin
      .from("crm_leads")
      .select("id, pipeline_id, stage_id, title, status, value_cents, currency, created_at")
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) {
      logger.warn("[lgpd-export-worker] leads load failed", {
        request_id: requestId,
        error: error.message,
      });
    } else if (data) {
      checkLimit("leads", data, 200);
      leads = data;
    }
  }


  let lead_attachments: NonNullable<ExportPayload["lead_attachments"]> = [];
  if (leads.length > 0) {
    const { data, error } = await admin
      .from("crm_lead_attachments")
      .select("id, lead_id, field_key, file_name, mime_type, file_size, created_at")
      .eq("organization_id", organizationId)
      .in(
        "lead_id",
        leads.map((l) => l.id),
      )
      .order("created_at", { ascending: true })
      .limit(500);
    if (error) {
      logger.warn("[lgpd-export-worker] lead attachments load failed", {
        request_id: requestId,
        error: error.message,
      });
    } else if (data) {
      checkLimit("lead_attachments", data, 500);
      lead_attachments = data;
    }
  }



  let honorariosContracts: HonorariosContratoRow[] = [];
  let honorariosInstallments: FeeInstallmentRow[] = [];
  const leadIds = leads.map((l) => l.id);



  let lead_field_proposals: LeadFieldProposalRow[] = [];
  if (leadIds.length > 0) {
    const { data, error } = await admin
      .from("lead_field_proposals")
      .select(
        "id, lead_id, campo, valor_proposto, valor_anterior, trecho, attachment_id, status, proposed_at, expires_at, decided_at",
      )
      .eq("organization_id", organizationId)
      .in("lead_id", leadIds)
      .order("proposed_at", { ascending: false })
      .limit(500);
    if (error) {
      if (error.code !== "42P01") {
        throw new Error(`lead_field_proposals_load_failed: ${error.message}`);
      }
    } else if (data) {
      checkLimit("lead_field_proposals", data, 500);
      lead_field_proposals = data;
    }
  }
  if (leadIds.length > 0) {
    const { data, error } = await admin
      .from("honorarios_contratos")
      .select(
        "id, lead_id, modelo, valor_fixo_cents, percentual_exito, repasse_advogado_pct, created_at",
      )
      .eq("organization_id", organizationId)
      .in("lead_id", leadIds);


    if (error) {
      if (error.code !== "42P01" && error.code !== "PGRST205") {
        throw new Error(`honorarios_contratos_load_failed: ${error.message}`);
      }
    } else if (data) {
      honorariosContracts = data;
      const contractIds = data.map((c) => c.id);
      if (contractIds.length > 0) {
        const { data: installments, error: errorInstallments } = await admin
          .from("honorarios_parcelas")
          .select("id, contrato_id, numero, vencimento, valor_cents, status, financial_entry_id")
          .eq("organization_id", organizationId)
          .in("contrato_id", contractIds)
          .order("numero", { ascending: true });
        if (errorInstallments) {
          throw new Error(`honorarios_parcelas_load_failed: ${errorInstallments.message}`);
        } else if (installments) {
          honorariosInstallments = installments;
        }
      }
    }
  }


  let cadencesInstalled = false;
  let cadence_enrollments: NonNullable<ExportPayload["cadencias_inscricoes"]> = [];
  let cadencesEvents: NonNullable<ExportPayload["cadencias_eventos"]> = [];
  if (contactId) {


    const { data: moduleCadences, error: errorModule } = await admin.from("modulos_instalados").select("modulo").eq("modulo", "cadencias").maybeSingle();
    if (errorModule) throw new Error("cadencias_export_module_read_failed");
    if (moduleCadences) {
      cadencesInstalled = true;
      const { data: cadenceEnrollments, error: errorCadences } = await admin.from("email_cadence_enrollments")
        .select("id, cadence_id, lead_id, status, motivo_parada, rastreio_consentido, consentimento_em, emails_enviados, aberturas, created_at, concluida_em, parada_em")
        .eq("organization_id", organizationId).eq("contact_id", contactId).order("created_at", { ascending: false }).limit(500);
      if (errorCadences) throw new Error("cadencias_export_load_failed");
      if (cadenceEnrollments) {
        checkLimit("cadencias_inscricoes", cadenceEnrollments, 500);
        cadence_enrollments = cadenceEnrollments;
        const ids = cadenceEnrollments.map((i) => i.id);
        if (ids.length > 0) {
          const { data: events, error: errorEvents } = await admin.from("email_cadence_events").select("id, enrollment_id, tipo, created_at")
            .eq("organization_id", organizationId).in("enrollment_id", ids).order("created_at", { ascending: false }).limit(500);
          if (errorEvents) throw new Error("cadencias_events_export_load_failed");
          if (events) { checkLimit("cadencias_eventos", events, 500); cadencesEvents = events; }
        }
      }
    }
  }

  // Orders (contact_id when available, otherwise external_customer_id).
  let orders: OrderRow[] = [];
  {
    let q = admin
      .from("orders")
      .select(
        "id, external_id, external_provider, status, total_cents, currency, ordered_at, contact_id, customer_external_id",
      )
      .eq("organization_id", organizationId)
      .order("ordered_at", { ascending: false, nullsFirst: false })
      .limit(500);
    if (contactId) {
      q = q.eq("contact_id", contactId);
    } else if (externalCustomerId) {
      q = q.eq("customer_external_id", externalCustomerId);
    }
    const { data, error } = await q;
    if (error) {
      logger.warn("[lgpd-export-worker] orders load failed", {
        request_id: requestId,
        error: error.message,
      });
    } else if (data) {
      checkLimit("orders", data, 500);
      orders = data.map((o) => ({
        id: o.id,
        external_id: o.external_id,
        external_provider: o.external_provider,
        status: o.status,
        total_cents: o.total_cents,
        currency: o.currency,
        ordered_at: o.ordered_at,
      }));
    }
  }

  // Activities — direct contact_id on crm_lead_activities.
  let activities: ActivityRow[] = [];
  if (contactId) {
    const { data, error } = await admin
      .from("crm_lead_activities")
      .select("id, lead_id, type, source_module, performed_at")
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .order("performed_at", { ascending: false })
      .limit(500);
    if (error) {
      logger.warn("[lgpd-export-worker] activities load failed", {
        request_id: requestId,
        error: error.message,
      });
    } else if (data) {
      checkLimit("activities", data, 500);
      activities = data;
    }
  }


  let checkpoints: CheckpointRow[] = [];
  if (contactId) {
    const { data, error } = await admin
      .from("lead_checkpoints")
      .select("id, rolling_summary, commitments, objections, next_action, created_at")
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) {
      logger.warn("[lgpd-export-worker] checkpoints load failed", {
        request_id: requestId,
        error: error.message,
      });
    } else if (data) {
      checkLimit("checkpoints", data, 500);
      checkpoints = data;
    }
  }



  let mcpRequests: McpAccessRow[] = [];
  let mcpAccesses: McpAccessRow[] = [];
  if (contactId) {
    const requestsLocal = await admin
      .from("mcp_oauth_pedidos")
      .select("servidor_id, escopos, created_at, expira_em, usado_em")
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .order("created_at", { ascending: false })
      .limit(500);
    if (requestsLocal.error) {
      logger.warn("[lgpd-export-worker] mcp_oauth_pedidos load failed", { request_id: requestId, error: requestsLocal.error.message });
    } else if (requestsLocal.data) {
      checkLimit("mcp_pedidos_de_acesso", requestsLocal.data, 500);
      mcpRequests = (requestsLocal.data as Array<Record<string, unknown>>).map((l) => ({
        servidor_id: String(l.servidor_id),
        escopos: (l.escopos as string[]) ?? [],
        criado_em: (l.created_at as string) ?? null,
        expira_em: (l.expira_em as string) ?? null,
        usado_em: (l.usado_em as string) ?? null,
      }));
    }
    const accesses = await admin
      .from("contato_mcp_credenciais")
      .select("servidor_id, escopos, criado_em, ultimo_uso_em, revogado_em")
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .limit(500);
    if (accesses.error) {
      logger.warn("[lgpd-export-worker] contato_mcp_credenciais load failed", { request_id: requestId, error: accesses.error.message });
    } else if (accesses.data) {
      checkLimit("mcp_acessos", accesses.data, 500);
      mcpAccesses = (accesses.data as Array<Record<string, unknown>>).map((l) => ({
        servidor_id: String(l.servidor_id),
        escopos: (l.escopos as string[]) ?? [],
        criado_em: (l.criado_em as string) ?? null,
        ultimo_uso_em: (l.ultimo_uso_em as string) ?? null,
        revogado_em: (l.revogado_em as string) ?? null,
      }));
    }
  }

  let appointments: AppointmentRow[] = [];
  if (contactId) {
    const { data, error } = await admin
      .from("calendar_appointments")
      .select(
        "id, title, description, notes, location_details, cancellation_reason, starts_at, ends_at, time_zone, status, google_base_projection, google_conflict, google_pending_write, meeting_url, meeting_state",
      )
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .order("starts_at", { ascending: false })
      .limit(500);
    if (error) {
      logger.warn("[lgpd-export-worker] appointments load failed", {
        request_id: requestId,
        error: error.message,
      });
    } else if (data) {
      checkLimit("appointments", data, 500);
      appointments = data;
    }
  }



  let calendar_waitlist: WaitlistRow[] = [];
  if (contactId) {
    const { data, error } = await admin
      .from("calendar_waitlist")
      .select(
        "id, event_type_id, status, urgencia, janelas, antecedencia_minima_horas, valido_ate, consentimento_em, consentimento_origem, oferta_appointment_id, oferta_expira_em, ofertada_em, observacoes, created_by_kind, created_at, updated_at",
      )
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) {
      if (error.code !== "42P01" && error.code !== "PGRST205") {
        throw new Error(`calendar_waitlist_load_failed: ${error.message}`);
      }
    } else if (data) {
      checkLimit("calendar_waitlist", data, 500);
      calendar_waitlist = data;
    }
  }


  let sales: SaleRow[] = [];
  if (contactId) {
    const { data, error } = await admin
      .from("sales")
      .select(
        "id, number, status, total_cents, currency, notes, cancel_reason, reverse_reason, finalized_at, created_at",
      )
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .order("created_at", { ascending: false })
      .limit(500);


    if (error && error.code !== "42P01" && error.code !== "PGRST205") {
      logger.warn("[lgpd-export-worker] sales load failed", {
        request_id: requestId,
        error: error.message,
      });
    } else if (data) {
      checkLimit("sales", data, 500);
      sales = data;
    }
  }


  let proposals: ProposalRow[] = [];
  if (contactId) {
    const { data, error } = await admin
      .from("crm_proposals")
      .select(
        "id, numero, ano, titulo, status, total_cents, moeda, valid_until, sent_at, decided_at, destinatario_nome, resumo_comercial, pdf_path, created_at",
      )
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) {
      logger.warn("[lgpd-export-worker] proposals load failed", {
        request_id: requestId,
        error: error.message,
      });
    } else if (data) {
      checkLimit("proposals", data, 500);
      proposals = data.map(({ pdf_path, ...p }) => ({ ...p, tem_pdf: Boolean(pdf_path) }));
    }
  }



  let b2b: ExportPayload["b2b"];
  if (contactId) {
    const { data: link, error: membershipError } = await admin
      .from("contacts")
      .select("person_id")
      .eq("organization_id", organizationId)
      .eq("id", contactId)
      .maybeSingle();
    if (membershipError) throw membershipError;
    const personId = link?.person_id ?? null;
    let person: NonNullable<ExportPayload["b2b"]>["pessoa"] = null;
    let links: NonNullable<ExportPayload["b2b"]>["vinculos"] = [];
    if (personId) {
      const { data: p, error: eP } = await admin
        .from("people")
        .select("id, full_name, email, notes, created_at")
        .eq("organization_id", organizationId)
        .eq("id", personId)
        .maybeSingle();
      if (eP) throw eP;
      person = p;
      const { data: v, error: eV } = await admin
        .from("company_people")
        .select("company_id, job_title, department, is_decision_maker, notes")
        .eq("organization_id", organizationId)
        .eq("person_id", personId)
        .limit(500);
      if (eV) throw eV;
      checkLimit("b2b.vinculos", v, 500);
      links = v ?? [];
    }
    const { data: rows, error: eL } = await admin
      .from("import_rows")
      .select("id, batch_id, row_number, status, raw_data, normalized_data, error, created_at")
      .eq("organization_id", organizationId)
      .or(personId ? `contact_id.eq.${contactId},person_id.eq.${personId}` : `contact_id.eq.${contactId}`)
      .order("created_at", { ascending: false })
      .limit(500);
    if (eL) throw eL;
    checkLimit("b2b.linhas_importadas", rows, 500);
    if (person || links.length > 0 || (rows ?? []).length > 0) {
      b2b = { pessoa: person, vinculos: links, linhas_importadas: rows ?? [] };
    }
  }


  let tasks: TaskRow[] = [];
  if (contactId) {
    const { data, error } = await admin
      .from("crm_tasks")
      .select("id, title, description, due_date, status, priority")
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .order("due_date", { ascending: false })
      .limit(500);
    if (error) {
      logger.warn("[lgpd-export-worker] tasks load failed", {
        request_id: requestId,
        error: error.message,
      });
    } else if (data) {
      checkLimit("tasks", data, 500);
      tasks = data;
    }
  }


  let scheduled_messages: ScheduledMessageRow[] = [];
  if (contactId) {
    const { data, error } = await admin
      .from("mensagens_agendadas")
      .select("id, title, body, scheduled_at, status, created_at")
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .order("scheduled_at", { ascending: false })
      .limit(500);
    if (error) {
      logger.warn("[lgpd-export-worker] scheduled messages load failed", {
        request_id: requestId,
        error: error.message,
      });
    } else if (data) {
      checkLimit("scheduled_messages", data, 500);
      scheduled_messages = data;
    }
  }


  let voice_calls: VoiceCallRow[] = [];
  if (contactId) {
    const { data, error } = await admin
      .from("voice_calls")
      .select(
        "id, direction, peer_phone, status, end_reason, started_at, answered_at, ended_at, duration_ms",
      )
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .order("started_at", { ascending: false })
      .limit(500);
    if (error) {
      logger.warn("[lgpd-export-worker] voice calls load failed", {
        request_id: requestId,
        error: error.message,
      });
    } else if (data) {
      checkLimit("voice_calls", data, 500);
      voice_calls = data as VoiceCallRow[];
    }
  }


  let campaign_recipients: CampaignRecipientRow[] = [];
  if (contactId) {
    const { data, error } = await admin
      .from("campaign_recipients")
      .select(
        "id, campaign_id, status, eligibility_status, exclusion_reason, rendered_body, sent_at, delivered_at, read_at, replied_at, opted_out_at",
      )
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) {
      logger.warn("[lgpd-export-worker] campaign recipients load failed", {
        request_id: requestId,
        error: error.message,
      });
    } else if (data) {
      checkLimit("campaign_recipients", data, 500);
      campaign_recipients = data as unknown as CampaignRecipientRow[];
    }
  }


  let campaign_suppressions: CampaignSuppressionRow[] = [];
  if (contactId) {
    const { data, error } = await admin
      .from("campaign_suppressions")
      .select("id, address_tail, reason, source, created_at")
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) {
      logger.warn("[lgpd-export-worker] campaign suppressions load failed", {
        request_id: requestId,
        error: error.message,
      });
    } else if (data) {
      checkLimit("campaign_suppressions", data, 100);
      campaign_suppressions = data as unknown as CampaignSuppressionRow[];
    }
  }

  let channel_session_groups: ChannelSessionGroupRow[] = [];
  if (contactId) {
    const { data, error } = await admin
      .from("channel_session_groups")
      .select("id, group_chat_id, subject, enabled, enabled_at, created_at")
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) {
      logger.warn("[lgpd-export-worker] channel session groups load failed", {
        request_id: requestId,
        error: error.message,
      });
    } else if (data) {
      checkLimit("channel_session_groups", data, 500);
      channel_session_groups = data;
    }
  }



  const byId = new Map<string, MessageRow>();


  const phones = [
    ...new Set([
      ...(contact?.phone_number ? phoneLookupVariants(contact.phone_number) : []),
      ...phonesExtras.flatMap((t) => phoneLookupVariants(t.phone_number)),
    ]),
  ];
  const lids = [
    ...new Set(
      [contactLid, ...phonesExtras.map((t) => t.wa_lid)].filter((l): l is string => Boolean(l)),
    ),
  ];
  const searches = [
    phones.length > 0 ? { campo: "metadata->group_sender->>phone", valores: phones } : null,
    lids.length > 0 ? { campo: "metadata->group_sender->>lid", valores: lids } : null,
  ];
  for (const search of searches) {
    if (!search) continue;
    const { data, error } = await admin
      .from("messages")
      .select("id, conversation_id, direction, type, status, body, media_url, media_derived_text, sent_at, created_at")
      .eq("organization_id", organizationId)
      .in(search.campo, search.valores)
      .order("created_at", { ascending: false })
      .limit(RECENT_MESSAGES_LIMIT);
    if (error) {
      logger.warn("[lgpd-export-worker] group messages load failed", {
        request_id: requestId,
        error: error.message,
      });
      continue;
    }
    checkLimit("group_messages_authored", data, RECENT_MESSAGES_LIMIT);
    for (const m of data ?? []) {
      byId.set(m.id, {
        id: m.id,
        conversation_id: m.conversation_id,
        direction: m.direction,
        type: m.type,
        status: m.status,
        body: m.body,
        has_media: Boolean(m.media_url),
        media_derived_text: m.media_derived_text ?? null,
        sent_at: m.sent_at,
        created_at: m.created_at,
      });
    }
  }
  const group_messages_authored = [...byId.values()].sort((a, b) => b.created_at.localeCompare(a.created_at));


  let webhook_captures: CaptureRow[] = [];
  if (contactId) {
    const { data, error } = await admin
      .from("webhook_lead_captures")
      .select(
        "id, source_name, outcome, captured_name, captured_phone, captured_email, fields, utm, remote_ip, user_agent, received_at",
      )
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .order("received_at", { ascending: false })
      .limit(500);
    if (error) {
      logger.warn("[lgpd-export-worker] webhook captures load failed", {
        request_id: requestId,
        error: error.message,
      });
    } else if (data) {
      checkLimit("webhook_captures", data, 500);
      webhook_captures = data;
    }
  }



  const contact_field_proposals: NonNullable<ExportPayload["contact_field_proposals"]> = [];
  if (contactId) {
    for (let offset = 0; ; offset += 500) {
      const { data, error } = await admin
        .from("contact_field_proposals")
        .select(
          "id, campo, valor_proposto, valor_anterior, conversation_id, trecho, status, proposed_at, decided_at, motivo_recusa",
        )
        .eq("organization_id", organizationId)
        .eq("contact_id", contactId)
        .order("id")
        .range(offset, offset + 499);

      if (error) throw error;
      contact_field_proposals.push(...(data ?? []));
      if (!data || data.length < 500) break;
    }
  }



  const meta_ctwa_click_dispatches: MetaCtwaClickRow[] = [];
  if (contactId) {
    for (let offset = 0; ; offset += 500) {
      const { data, error } = await admin
        .from("meta_ctwa_click_dispatches")
        .select("ctwa_clid, captured_at, status, attempted_at, created_at")
        .eq("organization_id", organizationId)
        .eq("contact_id", contactId)
        .order("id")
        .range(offset, offset + 499);
      if (error) throw error;
      meta_ctwa_click_dispatches.push(...(data ?? []));
      if (!data || data.length < 500) break;
    }
  }

  // Audit log extract (best-effort: rows where metadata.contact_id matches).
  let audit_log_extract: AuditRow[] = [];
  if (contactId) {
    const { data, error } = await admin
      .from("api_audit_log")
      .select("id, action, resource_type, resource_id, created_at, metadata")
      .eq("organization_id", organizationId)
      .or(`resource_id.eq.${contactId},metadata->>contact_id.eq.${contactId}`)
      .order("created_at", { ascending: false })
      .limit(AUDIT_LIMIT);
    if (error) {
      logger.warn("[lgpd-export-worker] audit load failed", {
        request_id: requestId,
        error: error.message,
      });
    } else if (data) {
      checkLimit("audit_log_extract", data, AUDIT_LIMIT);
      audit_log_extract = data.map((a) => ({
        id: a.id,
        action: a.action,
        resource_type: a.resource_type,
        resource_id: a.resource_id,
        created_at: a.created_at,
      }));
    }
  }



  const reply_drafts: NonNullable<ExportPayload["reply_drafts"]> = [];
  if (contactId) {
    for (let offset = 0; ; offset += 500) {
      const { data, error } = await admin
        .from("ai_reply_drafts")
        .select("id,status,original_body,edited_body,approved_body,proposals,feedback,created_at")
        .eq("organization_id", organizationId)
        .eq("contact_id", contactId)
        .order("id")
        .range(offset, offset + 499);
      if (error) throw error;
      reply_drafts.push(...(data ?? []));
      if (!data || data.length < 500) break;
    }
  }


  const prospecting_candidates: ProspectingCandidateRow[] = [];
  if (contactId) {
    for (let offset = 0; ; offset += 500) {
      const { data, error } = await admin
        .from("prospecting_candidates")
        .select(
          "id,campaign_id,place_id,phone,data,status,lead_id,conversation_id,attempted_at,error,created_at,updated_at",
        )
        .eq("organization_id", organizationId)
        .eq("contact_id", contactId)
        .order("id")
        .range(offset, offset + 499);

      if (error) throw error;
      prospecting_candidates.push(...(data ?? []));
      if (!data || data.length < 500) break;
    }
  }


  const lead_notes: NonNullable<ExportPayload["lead_notes"]> = [];
  const ai_agent_runs: NonNullable<ExportPayload["ai_agent_runs"]> = [];
  const lead_state: NonNullable<ExportPayload["lead_state"]> = [];
  if (contactId) {


    const lePaginated = async (
      page: (
        of: number,
        until: number,
      ) => PromiseLike<{ data: unknown[] | null; error: unknown }>,
    ): Promise<Record<string, unknown>[]> => {
      const rows: Record<string, unknown>[] = [];
      for (let offset = 0; ; offset += 500) {
        const { data, error } = await page(offset, offset + 499);
        if (error) throw error;
        rows.push(...((data ?? []) as unknown as Record<string, unknown>[]));
        if (!data || data.length < 500) break;
      }
      return rows;
    };
    for (const note of await lePaginated((of, until) =>
      admin
        .from("lead_notes")
        .select("id, headline, body, created_at, updated_at")
        .eq("organization_id", organizationId)
        .eq("contact_id", contactId)
        .order("id")
        .range(of, until),
    )) {
      lead_notes.push(note as NonNullable<ExportPayload["lead_notes"]>[number]);
    }
    for (const run of await lePaginated((of, until) =>
      admin
        .from("ai_agent_runs")
        .select("id, tool_calls, created_at")
        .eq("organization_id", organizationId)
        .eq("contact_id", contactId)
        .order("id")
        .range(of, until),
    )) {
      ai_agent_runs.push({
        ...(run as NonNullable<ExportPayload["ai_agent_runs"]>[number]),
        tool_calls: toolCallsForDataSubject(run.tool_calls),
      });
    }
    for (const state of await lePaginated((of, until) =>
      admin
        .from("lead_state")
        .select("id, next_action, qualification, updated_at")
        .eq("organization_id", organizationId)
        .eq("contact_id", contactId)
        .order("id")
        .range(of, until),
    )) {
      lead_state.push(state as NonNullable<ExportPayload["lead_state"]>[number]);
    }
  }

  const cases: CaseRow[] = [];
  const case_events: CaseEventRow[] = [];
  let requests: RequestRow[] = [];
  const case_chat_messages: CaseChatMessageRow[] = [];
  const handoffs: CustomerServiceHandoffRow[] = [];
  const noticesOfCase: CaseNoticeDeliveryRow[] = [];
  const conversation_drafts: NonNullable<ExportPayload["conversation_drafts"]> = [];
  const conversation_notes: NonNullable<ExportPayload["conversation_notes"]> = [];
  if (contactId) {
    const pageSize = 500;
    const refBatchSize = 100;
    const conversationIds: string[] = [];
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await admin
        .from("conversations")
        .select("id")
        .eq("organization_id", organizationId)
        .eq("contact_id", contactId)
        .order("id")
        .range(offset, offset + pageSize - 1);
      if (error) {
        logger.warn("[lgpd-export-worker] case conversation refs load failed", {
          request_id: requestId,
          error: error.message,
        });
        break;
      }
      for (const conversation of data ?? []) conversationIds.push(conversation.id);
      if (!data || data.length < pageSize) break;
    }
    for (let batch = 0; batch < conversationIds.length; batch += refBatchSize) {
      for (let offset = 0; ; offset += pageSize) {
        const { data, error } = await admin
          .from("agent_cases")
          .select(
            "id, conversation_id, status, title, summary, blocker, source, opened_at, closed_at, created_at",
          )
          .eq("organization_id", organizationId)
          .in("conversation_id", conversationIds.slice(batch, batch + refBatchSize))
          .order("id")
          .range(offset, offset + pageSize - 1);
        if (error) {
          logger.warn("[lgpd-export-worker] cases load failed", {
            request_id: requestId,
            error: error.message,
          });
          break;
        }
        cases.push(...(data ?? []));
        if (!data || data.length < pageSize) break;
      }
    }


    const caseIds = cases.map((caseValue) => caseValue.id);
    for (let batch = 0; batch < caseIds.length; batch += refBatchSize) {
      for (let offset = 0; ; offset += pageSize) {
        const { data, error } = await admin
          .from("agent_case_events")
          .select("id, case_id, kind, actor_kind, human_action, body, metadata, created_at")
          .eq("organization_id", organizationId)
          .in("case_id", caseIds.slice(batch, batch + refBatchSize))
          .order("id")
          .range(offset, offset + pageSize - 1);
        if (error) {
          logger.warn("[lgpd-export-worker] case events load failed", {
            request_id: requestId,
            error: error.message,
          });
          break;
        }
        case_events.push(...(data ?? []));
        if (!data || data.length < pageSize) break;
      }
    }

    const { data, error } = await admin
      .from("demandas")
      .select(
        "id, agent_case_id, origem, assunto, estado, dono_kind, proximo_passo, desfecho, aberta_em, fechada_em",
      )
      .eq("organization_id", organizationId)
      .eq("contact_id", contactId)
      .order("aberta_em", { ascending: false })
      .limit(500);
    if (error) {
      logger.warn("[lgpd-export-worker] demandas load failed", {
        request_id: requestId,
        error: error.message,
      });
    } else if (data) {
      checkLimit("demandas", data, 500);
      requests = data;
    }


    for (let offset = 0; ; offset += pageSize) {
      const { data: page, error: errorLocal } = await admin
        .from("agent_case_chat_messages")
        .select("id, case_id, turn_id, author_kind, body, error_code, created_at")
        .eq("organization_id", organizationId)
        .eq("contact_id", contactId)
        .order("id")
        .range(offset, offset + pageSize - 1);
      if (errorLocal) {
        logger.warn("[lgpd-export-worker] case chat messages load failed", {
          request_id: requestId,
          error: errorLocal.message,
        });
        break;
      }
      case_chat_messages.push(...(page ?? []));
      if (!page || page.length < pageSize) break;
    }


    for (let offset = 0; ; offset += pageSize) {
      const { data: page, error: errorLocal } = await admin
        .from("passagens_de_atendimento")



        .select("id, conversation_id, caso_id, motor, origem, motivo_codigo, title, body, notes, content, tentativas, cliente_avisado, aviso_motivo_codigo, criado_em, reconhecido_em")
        .eq("organization_id", organizationId)
        .eq("contact_id", contactId)
        .order("id")
        .range(offset, offset + pageSize - 1);
      if (errorLocal) {
        logger.warn("[lgpd-export-worker] passagens load failed", {
          request_id: requestId,
          error: errorLocal.message,
        });
        break;
      }
      handoffs.push(...(page ?? []));
      if (!page || page.length < pageSize) break;
    }


    for (let batch = 0; batch < conversationIds.length; batch += refBatchSize) {
      for (let offset = 0; ; offset += pageSize) {
        const { data, error } = await admin
          .from("conversation_drafts")
          .select("id, conversation_id, body, source, consumed_at, created_at")
          .eq("organization_id", organizationId)
          .in("conversation_id", conversationIds.slice(batch, batch + refBatchSize))
          .order("id")
          .range(offset, offset + pageSize - 1);
        if (error) throw error;
        conversation_drafts.push(...(data ?? []));
        if (!data || data.length < pageSize) break;
      }
    }


    for (let batch = 0; batch < conversationIds.length; batch += refBatchSize) {
      for (let offset = 0; ; offset += pageSize) {
        const { data, error } = await admin
          .from("conversation_notes")



          .select("id, conversation_id, body, media_storage_path, media_mime, media_size_bytes, created_at, created_by_name")
          .eq("organization_id", organizationId)
          .in("conversation_id", conversationIds.slice(batch, batch + refBatchSize))
          .order("id")
          .range(offset, offset + pageSize - 1);
        if (error) throw error;


        conversation_notes.push(...(data ?? []).map((n) => ({ ...n, body: textoLegivelDeMencao(n.body) })));
        if (!data || data.length < pageSize) break;
      }
    }


    for (let batch = 0; batch < caseIds.length; batch += refBatchSize) {
      for (let offset = 0; ; offset += pageSize) {
        const { data: page, error: errorLocal } = await admin
          .from("entregas_de_aviso_de_caso")
          .select("id, case_id, destino, status, erro_codigo, tentativas, enviado_em, created_at")
          .eq("organization_id", organizationId)
          .in("case_id", caseIds.slice(batch, batch + refBatchSize))
          .order("id")
          .range(offset, offset + pageSize - 1);
        if (errorLocal) {
          logger.warn("[lgpd-export-worker] avisos de caso load failed", {
            request_id: requestId,
            error: errorLocal.message,
          });
          break;
        }
        for (const row of page ?? []) {
          const { destino: destination, ...rest } = row;
          noticesOfCase.push({ ...rest, destino_mascarado: maskPhone(destination) });
        }
        if (!page || page.length < pageSize) break;
      }
    }
  }

  const meeting_deliveries: MeetingDeliveryRow[] = [];
  const appointment_notices: AppointmentNoticeRow[] = [];
  if (contactId) {
    const appointmentIds = new Set<string>();
    const pageSize = 500;
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await admin
        .from("calendar_appointments")
        .select("id")
        .eq("organization_id", organizationId)
        .eq("contact_id", contactId)
        .order("id")
        .range(offset, offset + pageSize - 1);
      if (error) {
        logger.warn("[lgpd-export-worker] meeting references load failed", {
          request_id: requestId,
        });
        break;
      }
      for (const appointment of data ?? []) appointmentIds.add(appointment.id);
      if (!data || data.length < pageSize) break;
    }
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await admin
        .from("job_queue")
        .select("id,status,created_at,run_after,appointment_id:payload->>appointment_id")
        .eq("organization_id", organizationId)
        .eq("contact_id", contactId)
        .eq("kind", "transactional_delivery")
        .order("id")
        .range(offset, offset + pageSize - 1);
      if (error) {
        logger.warn("[lgpd-export-worker] meeting deliveries load failed", {
          request_id: requestId,
        });
        break;
      }
      for (const job of data ?? [])
        meeting_deliveries.push({
          id: job.id,
          status: job.status,
          created_at: job.created_at,
          run_after: job.run_after,
          appointment_id:
            typeof job.appointment_id === "string" && appointmentIds.has(job.appointment_id)
              ? job.appointment_id
              : null,
        });
      if (!data || data.length < pageSize) break;
    }
    const ids = [...appointmentIds];
    const refBatchSize = 100;
    for (let batch = 0; batch < ids.length; batch += refBatchSize) {
      for (let offset = 0; ; offset += pageSize) {
        const { data, error } = await admin
          .from("agent_inbox_items")
          .select("id,ref_id,title,body,status,created_at,resolved_at")
          .eq("organization_id", organizationId)
          .in("ref_kind", ["appointment", "agenda_reminder_sender"])
          .in("kind", ["other", "appointment_outcome_required", "appointment_recovery_review"])
          .in("ref_id", ids.slice(batch, batch + refBatchSize))
          .order("id")
          .range(offset, offset + pageSize - 1);
        if (error) {
          logger.warn("[lgpd-export-worker] appointment notices load failed", {
            request_id: requestId,
          });
          break;
        }
        for (const notice of data ?? [])
          appointment_notices.push({
            id: notice.id,
            ref_id: notice.ref_id,
            title: notice.title,
            body: notice.body,
            status: notice.status,
            created_at: notice.created_at,
            resolved_at: notice.resolved_at,
          });
        if (!data || data.length < pageSize) break;
      }
    }
  }

  return {
    request_id: requestId,
    organization_id: organizationId,
    organization_legal_name: controller.legal_name,
    organization_display_name: controller.display_name,
    dpo_email: controller.dpo_email,
    lei_citada: lawCitation(profile),
    ...outsideBrazil(profile, controller),
    ...blockArt15(profile, controller, decisionsAutomated),
    ...bodyOfCopyComplete(messagesComplete, sectionsInLimit),
    documento_rotulo: profile.documento.rotulo,
    generated_at: new Date().toISOString(),
    no_local_footprint:
      !contact &&
      conversations.length === 0 &&
      orders.length === 0 &&
      prospecting_candidates.length === 0,
    contact,
    consents,
    conversations,
    messages_count_total,
    messages_recent,
    leads,
    lead_field_proposals,
    honorarios_contratos: honorariosContracts,
    honorarios_parcelas: honorariosInstallments,


    ...(cadencesInstalled ? { cadencias_inscricoes: cadence_enrollments, cadencias_eventos: cadencesEvents } : {}),
    orders,
    activities,
    checkpoints,
    mcp_pedidos_de_acesso: mcpRequests,
    mcp_acessos: mcpAccesses,
    appointments,
    ...(calendar_waitlist.length > 0 ? { calendar_waitlist } : {}),
    sales,
    proposals,
    tasks,
    ...(scheduled_messages.length > 0 ? { scheduled_messages } : {}),
    webhook_captures,
    audit_log_extract,
    reply_drafts,
    meeting_deliveries,
    appointment_notices,
    voice_calls,
    prospecting_candidates,
    ...(meta_ctwa_click_dispatches.length > 0 ? { meta_ctwa_click_dispatches } : {}),
    cases,
    case_events,
    demandas: requests,
    case_chat_messages,
    passagens: handoffs,
    avisos_de_caso: noticesOfCase,
    campaign_recipients,
    campaign_suppressions,
    channel_session_groups,
    group_messages_authored,
    conversation_drafts,
    conversation_notes,
    contact_field_proposals,
    lead_attachments,
    lead_notes,
    ai_agent_runs,
    lead_state,
    b2b,
  };
}


function outsideBrazil(
  profile: CountryProfile,
  controller: Controller,
): Pick<ExportPayload, "lei_rotulo" | "papel_controlador" | "papel_encarregado" | "fuso"> {
  if (profile.codigo === DEFAULT_COUNTRY) return {};
  return {
    ...(profile.lei?.rotuloNoDocumento ? { lei_rotulo: profile.lei.rotuloNoDocumento } : {}),
    papel_controlador: profile.papel.controlador,
    papel_encarregado: profile.papel.encarregado,
    ...(controller.timezone ? { fuso: controller.timezone } : {}),
  };
}


async function describeDecisionsAutomated(
  admin: ReturnType<typeof createAdminClient>,
  organizationId: string,
  requestId: string,
): Promise<string> {
  const { data, error } = await admin
    .from("ai_agents")
    .select("id, name, operation_mode, paused_at, published_version_id, archived_at, created_at")
    .eq("organization_id", organizationId)
    .order("created_at", { ascending: true })
    .limit(100);
  if (error) {
    logger.warn("[lgpd-export-worker] ai_agents load failed", {
      request_id: requestId,
      error: error.message,
    });
    return "It wasn't possible to determine in this report: reading the controller's AI agents failed.";
  }
  const online = (data ?? []).filter((a) => isAgentServing(a));
  if (online.length === 0) {
    return "There's no AI assistant replying to your messages in this organization.";
  }
  const names = (mode: string) =>
    online.filter((a) => a.operation_mode === mode).map((a) => a.name);
  const automatic = names("automatic");
  const assisted = names("assisted");
  const phrases: string[] = [];
  if (automatic.length > 0) {
    phrases.push(
      `${automatic.length} AI assistant(s) automatically reply to your messages: ${automatic.join(", ")}.`,
    );
  }
  if (assisted.length > 0) {
    phrases.push(
      `${assisted.length} AI assistant(s) suggest replies that a person reviews and decides to send: ${assisted.join(", ")}.`,
    );
  }
  phrases.push(
    "Logic: a language model over your messages, the organization's knowledge base and, depending on each assistant's settings, CRM data.",
    "If this processing results in any decision based solely on automated processing that produces legal effects concerning you or similarly significantly affects you (Art. 22), it's the controller who informs you.",
  );
  return phrases.join(" ");
}

function blockArt15(
  profile: CountryProfile,
  controller: Controller,
  decisions: string,
): Pick<ExportPayload, "art15"> {
  const authority = profile.autoridadeDeSupervisao;
  if (profile.codigo === DEFAULT_COUNTRY || !authority || !profile.lei?.revisada || !decisions) {
    return {};
  }
  return {
    art15: {
      finalidades: controller.art15.finalidades,
      destinatarios: controller.art15.destinatarios,
      prazo_conservacao: controller.art15.prazo_conservacao,
      autoridade: authority,
      decisoes_automatizadas: decisions,
    },
  };
}


function bodyOfCopyComplete(
  messages: MessageRow[] | null,
  sectionsInLimit: string[],
): Pick<ExportPayload, "messages_completas" | "secoes_no_limite"> {
  return {
    ...(messages === null ? {} : { messages_completas: messages }),
    secoes_no_limite: sectionsInLimit,
  };
}

function emptyPayload(
  requestId: string,
  organizationId: string,
  controller: Controller,
): ExportPayload {
  return {
    request_id: requestId,
    organization_id: organizationId,
    organization_legal_name: controller.legal_name,
    organization_display_name: controller.display_name,
    dpo_email: controller.dpo_email,
    lei_citada: lawCitation(countryProfile(controller.country)),
    ...outsideBrazil(countryProfile(controller.country), controller),


    ...blockArt15(
      countryProfile(controller.country),
      controller,
      "None of your personal data was found in the internal systems, so this report has no automated processing of your data to describe.",
    ),
    documento_rotulo: countryProfile(controller.country).documento.rotulo,
    generated_at: new Date().toISOString(),
    no_local_footprint: true,
    contact: null,
    consents: [],
    conversations: [],
    messages_count_total: 0,
    messages_recent: [],
    leads: [],
    lead_field_proposals: [],
    honorarios_contratos: [],
    honorarios_parcelas: [],
    orders: [],
    activities: [],
    checkpoints: [],
    mcp_pedidos_de_acesso: [],
    mcp_acessos: [],
    appointments: [],
    sales: [],
    proposals: [],
    tasks: [],
    webhook_captures: [],
    audit_log_extract: [],
    meeting_deliveries: [],
    appointment_notices: [],
    voice_calls: [],
    prospecting_candidates: [],
    cases: [],
    case_events: [],
    demandas: [],
    case_chat_messages: [],
    passagens: [],
    avisos_de_caso: [],
    campaign_recipients: [],
    campaign_suppressions: [],
    channel_session_groups: [],
    group_messages_authored: [],
    lead_attachments: [],
    lead_notes: [],
    ai_agent_runs: [],
    lead_state: [],
  };
}
