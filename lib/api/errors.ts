

export const ApiErrorCodes = {
  // 400 — body / params
  invalid_request: "invalid_request",
  validation_failed: "validation_failed",
  invalid_cursor: "invalid_cursor",


  aviso_agendado_nao_suportado: "scheduled_notice_unsupported",


  prospecting_agent_session_failed: "prospecting_agent_session_failed",
  prospecting_agent_prepare_failed: "prospecting_agent_prepare_failed",
  prospecting_agent_chat_failed: "prospecting_agent_chat_failed",
  prospecting_agent_setup_failed: "prospecting_agent_setup_failed",
  voice_assistant_unavailable: "voice_assistant_unavailable",

  // 401 — auth
  unauthorized: "unauthorized",
  unauthenticated: "unauthenticated",
  token_expired: "token_expired",
  token_revoked: "token_revoked",
  invalid_credentials: "invalid_credentials",
  mfa_required: "mfa_required",
  auth_in_query_forbidden: "auth_in_query_forbidden",

  // 403 — authz
  forbidden: "forbidden",
  forbidden_role: "forbidden_role",
  forbidden_tenant: "forbidden_tenant",


  org_suspended: "org_suspended",
  // Platform admin `support_readonly` tentando ESCREVER (`requirePlatformAdminEscrita`).
  forbidden_scope: "forbidden_scope",
  lgpd_anonymization_irreversible: "lgpd_anonymization_irreversible",

  // 404
  not_found: "not_found",


  agenda_horario_indisponivel: "calendar_slot_unavailable",
  agenda_fora_da_jornada: "calendar_outside_working_hours",
  agenda_tipo_desativado: "calendar_appointment_type_disabled",
  agenda_sem_responsavel: "calendar_no_assignee",
  agenda_disponibilidade_invalida: "calendar_invalid_availability",
  agenda_ja_cancelado: "calendar_appointment_already_cancelled",
  agenda_listagem_sem_recorte: "calendar_list_filter_required",


  agenda_listagem_alvo_nao_e_lead: "calendar_list_target_not_a_lead",

  data_de_calendario_invalida: "invalid_calendar_date",


  idempotency_conflict: "idempotency_conflict",

  idempotency_in_progress: "idempotency_in_progress",
  state_conflict: "state_conflict",


  prospecting_channel_busy: "prospecting_channel_busy",


  org_divergente: "org_mismatch",


  suspensao_de_cobranca: "billing_suspension",

  plano_com_assinantes: "plan_has_subscribers",


  pagamento_pendente: "payment_pending",


  plan_limit_reached: "plan_limit_reached",


  exclusao_com_cobranca_pendente: "deletion_blocked_by_pending_billing",


  exclusao_com_assinatura_viva: "deletion_blocked_by_active_subscription",


  retry_later: "retry_later",
  invalid_state: "invalid_state",
  tenant_already_exists: "tenant_already_exists",


  api_token_teto_atingido: "api_token_cap_reached",


  contact_exists: "contact_exists",


  sector_name_taken: "sector_name_taken",
  agent_name_taken: "agent_name_taken",
  duplicate_external_id: "duplicate_external_id",
  event_gone: "event_gone",
  // Doc 301 = B:
  dispatch_postponed: "dispatch_postponed",


  dispatch_failed: "dispatch_failed",
  no_actions_to_resend: "no_actions_to_resend",
  next_action_absent: "next_action_absent",
  next_action_changed: "next_action_changed",
  channel_archived: "channel_archived",

  service_channel_not_found: "service_channel_not_found",
  knowledge_source_type_in_use: "knowledge_source_type_in_use",
  voice_already_paired: "voice_already_paired",


  unprocessable_entity: "unprocessable_entity",


  lgpd_art12_so_fora_do_brasil: "lgpd_art12_only_outside_brazil",
  plano_invalido: "invalid_plan",
  // #2846:
  plano_obrigatorio: "plan_required",


  provedor_indisponivel: "provider_unavailable",
  provedor_recusou: "provider_rejected",

  provedor_nao_conectado: "provider_not_connected",

  provedor_com_assinaturas: "provider_has_subscriptions",

  publicacao_requer_confirmacao: "publishing_requires_confirmation",

  chave_recusada: "key_rejected",

  url_publica_invalida: "invalid_public_url",

  checkout_em_preparo: "checkout_preparing",

  checkout_em_aberto: "checkout_open",

  pagamento_em_andamento: "payment_in_progress",

  assinatura_viva_no_provedor: "subscription_active_at_provider",

  sem_portal: "portal_unavailable",

  chave_de_outra_conta: "key_belongs_to_another_account",

  sem_link_de_pagamento: "payment_link_missing",


  documento_invalido: "invalid_document",
  documento_obrigatorio: "document_required",
  documento_recusado: "document_rejected",

  empresa_sem_email: "company_email_missing",

  pagamento_do_periodo_pendente: "current_period_payment_pending",
  channel_without_session: "channel_without_session",
  janela_fechada: "window_closed",
  // POST /api/v1/messages/{id}/retry (lib/messaging/retry.ts):
  reenvio_indisponivel: "resend_unavailable",
  confirmacao_necessaria: "confirmation_required",
  reenvio_em_curso: "resend_in_progress",
  invalid_state_transition: "invalid_state_transition",
  invalid_owner: "invalid_owner",
  trigger_kind_not_implemented: "trigger_kind_not_implemented",

  jev_exige_chave_validada: "jev_requires_validated_key",
  jev_exige_aceite: "jev_requires_acceptance",


  jev_tarefa_so_observa: "jev_task_is_observe_only",


  unsupported_media_type: "unsupported_media_type",


  logo_svg_recusado: "logo_svg_rejected",

  // 413
  payload_too_large: "payload_too_large",

  // 429
  rate_limited: "rate_limited",



  ads_sem_conexao: "ads_not_connected",
  ads_token_invalido: "ads_invalid_token",
  ads_permissao_insuficiente: "ads_insufficient_permission",
  ads_limite_de_chamadas: "ads_rate_limit_reached",
  ads_campo_invalido: "ads_invalid_field",
  ads_cifra_indisponivel: "ads_encryption_unavailable",



  external_db_destino_bloqueado: "external_db_destination_blocked",
  external_db_label_em_uso: "external_db_label_in_use",
  external_db_desativada: "external_db_disabled",
  external_db_sem_chave: "external_db_key_missing",



  voice_desligada_na_organizacao: "voice_disabled_for_org",
  voice_risco_nao_aceito: "voice_risk_not_accepted",
  voice_indisponivel_na_instalacao: "voice_unavailable_on_installation",


  voice_estado_indeterminado: "voice_state_unknown",



  lead_stage_changed_concurrent: "lead_stage_changed_concurrent",


  lost_reason_required: "lost_reason_required",
  lost_reason_invalid: "lost_reason_invalid",


  pipeline_immutable_use_clone: "pipeline_immutable_use_clone",
  stage_pipeline_mismatch: "stage_pipeline_mismatch",

  pipeline_unchanged: "pipeline_unchanged",
  lead_not_open: "lead_not_open",
  stage_destino_terminal: "destination_stage_terminal",
  pipeline_without_initial_stage: "pipeline_without_initial_stage",
  pipeline_no_lost_stage: "pipeline_no_lost_stage",

  pipeline_not_found: "pipeline_not_found",


  reabertura_cria_novo: "reopening_creates_new_deal",


  reabertura_lead_aberto: "reopening_deal_already_open",


  required_fields_missing: "required_fields_missing",
  won_reason_invalid: "won_reason_invalid",



  aviso_numero_de_cliente: "notice_number_belongs_to_customer",
  aviso_numero_da_propria_org: "notice_number_belongs_to_org",
  aviso_canal_invalido: "notice_invalid_channel",
  aviso_nao_configurado: "notice_not_configured",


  campanha_nao_encontrada: "campaign_not_found",
  campanha_estado_invalido: "campaign_invalid_state",
  campanha_nao_editavel: "campaign_not_editable",
  campanha_preparando: "campaign_preparing",
  campanha_sem_audiencia: "campaign_no_audience",

  campanha_sem_elegiveis: "campaign_no_eligible_recipients",
  campanha_canal_indisponivel: "campaign_channel_unavailable",
  campanha_agenda_invalida: "campaign_invalid_schedule",
  campanha_conteudo_invalido: "campaign_invalid_content",
  campanha_base_legal_invalida: "campaign_invalid_legal_basis",

  campanha_modo_do_canal: "campaign_incompatible_channel_mode",
  campanha_modelo_um_numero: "campaign_template_requires_one_number",
  campanha_modelo_inexistente: "campaign_template_not_found",
  campanha_modelo_nao_aprovado: "campaign_template_not_approved",
  campanha_modelo_variaveis: "campaign_invalid_template_variables",

  campanha_velocidade_do_canal: "campaign_unsupported_channel_speed",
  campanha_transmissao_variavel: "campaign_broadcast_has_recipient_variable",
  campanha_transmissao_entregue: "campaign_broadcast_already_submitted",

  campanha_email_sem_conta: "campaign_email_account_missing",
  campanha_email_conta_indisponivel: "campaign_email_account_unavailable",
  campanha_email_assunto_vazio: "campaign_email_subject_empty",
  campanha_email_assunto_longo: "campaign_email_subject_too_long",
  campanha_email_corpo_vazio: "campaign_email_body_empty",
  campanha_email_corpo_longo: "campaign_email_body_too_long",
  campanha_email_desligada: "campaign_email_disabled",

  // 500 / upstream
  internal_error: "internal_error",
  upstream_unavailable: "upstream_unavailable",
  unavailable: "unavailable",



  cep_nao_encontrado: "cep_not_found",

  base_publica_nao_configurada: "public_base_url_not_configured",
  waha_error: "waha_error",
  channel_unavailable: "channel_unavailable",
  // 409:
  channel_acervo_desligado: "channel_archive_disabled",
  channel_timeout: "channel_timeout",
  channel_session_rejected: "channel_session_rejected",
  wacalls_error: "wacalls_error",
  wacalls_not_connected: "wacalls_not_connected",
  ai_provider_error: "ai_provider_error",


  preview_banco_indisponivel: "preview_database_unavailable",
  nuvemshop_error: "nuvemshop_error",
} as const;

export type ApiErrorCode = (typeof ApiErrorCodes)[keyof typeof ApiErrorCodes];
