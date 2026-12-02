

export const ApiErrorCodes = {
  // 400 — body / params
  invalid_request: "invalid_request",
  validation_failed: "validation_failed",
  invalid_cursor: "invalid_cursor",


  aviso_agendado_nao_suportado: "aviso_agendado_nao_suportado",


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


  agenda_horario_indisponivel: "agenda_horario_indisponivel",
  agenda_fora_da_jornada: "agenda_fora_da_jornada",
  agenda_tipo_desativado: "agenda_tipo_desativado",
  agenda_sem_responsavel: "agenda_sem_responsavel",
  agenda_disponibilidade_invalida: "agenda_disponibilidade_invalida",
  agenda_ja_cancelado: "agenda_ja_cancelado",
  agenda_listagem_sem_recorte: "agenda_listagem_sem_recorte",


  agenda_listagem_alvo_nao_e_lead: "agenda_listagem_alvo_nao_e_lead",

  data_de_calendario_invalida: "data_de_calendario_invalida",


  idempotency_conflict: "idempotency_conflict",

  idempotency_in_progress: "idempotency_in_progress",
  state_conflict: "state_conflict",


  prospecting_channel_busy: "prospecting_channel_busy",


  org_divergente: "org_divergente",


  suspensao_de_cobranca: "suspensao_de_cobranca",

  plano_com_assinantes: "plano_com_assinantes",


  pagamento_pendente: "pagamento_pendente",


  plan_limit_reached: "plan_limit_reached",


  exclusao_com_cobranca_pendente: "exclusao_com_cobranca_pendente",


  exclusao_com_assinatura_viva: "exclusao_com_assinatura_viva",


  retry_later: "retry_later",
  invalid_state: "invalid_state",
  tenant_already_exists: "tenant_already_exists",


  api_token_teto_atingido: "api_token_teto_atingido",


  contact_exists: "contact_exists",


  sector_name_taken: "sector_name_taken",
  // POST /api/v1/ai/agents e PATCH .../agents/[id] com nome que a organização já
  // usa (índice ai_agents_name_unique, composto `(organization_id, name)` …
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


  lgpd_art12_so_fora_do_brasil: "lgpd_art12_so_fora_do_brasil",
  plano_invalido: "plano_invalido",
  // #2846:
  plano_obrigatorio: "plano_obrigatorio",


  provedor_indisponivel: "provedor_indisponivel",
  provedor_recusou: "provedor_recusou",

  provedor_nao_conectado: "provedor_nao_conectado",

  provedor_com_assinaturas: "provedor_com_assinaturas",

  publicacao_requer_confirmacao: "publicacao_requer_confirmacao",

  chave_recusada: "chave_recusada",

  url_publica_invalida: "url_publica_invalida",

  checkout_em_preparo: "checkout_em_preparo",

  checkout_em_aberto: "checkout_em_aberto",

  pagamento_em_andamento: "pagamento_em_andamento",

  assinatura_viva_no_provedor: "assinatura_viva_no_provedor",

  sem_portal: "sem_portal",

  chave_de_outra_conta: "chave_de_outra_conta",

  sem_link_de_pagamento: "sem_link_de_pagamento",


  documento_invalido: "documento_invalido",
  documento_obrigatorio: "documento_obrigatorio",
  documento_recusado: "documento_recusado",

  empresa_sem_email: "empresa_sem_email",

  pagamento_do_periodo_pendente: "pagamento_do_periodo_pendente",
  channel_without_session: "channel_without_session",
  janela_fechada: "janela_fechada",
  // POST /api/v1/messages/{id}/retry (lib/messaging/reenvio.ts):
  reenvio_indisponivel: "reenvio_indisponivel",
  confirmacao_necessaria: "confirmacao_necessaria",
  reenvio_em_curso: "reenvio_em_curso",
  invalid_state_transition: "invalid_state_transition",
  invalid_owner: "invalid_owner",
  trigger_kind_not_implemented: "trigger_kind_not_implemented",

  jev_exige_chave_validada: "jev_exige_chave_validada",
  jev_exige_aceite: "jev_exige_aceite",


  jev_tarefa_so_observa: "jev_tarefa_so_observa",


  unsupported_media_type: "unsupported_media_type",


  logo_svg_recusado: "logo_svg_recusado",

  // 413
  payload_too_large: "payload_too_large",

  // 429
  rate_limited: "rate_limited",



  ads_sem_conexao: "ads_sem_conexao",
  ads_token_invalido: "ads_token_invalido",
  ads_permissao_insuficiente: "ads_permissao_insuficiente",
  ads_limite_de_chamadas: "ads_limite_de_chamadas",
  ads_campo_invalido: "ads_campo_invalido",
  ads_cifra_indisponivel: "ads_cifra_indisponivel",



  external_db_destino_bloqueado: "external_db_destino_bloqueado",
  external_db_label_em_uso: "external_db_label_em_uso",
  external_db_desativada: "external_db_desativada",
  external_db_sem_chave: "external_db_sem_chave",



  voice_desligada_na_organizacao: "voice_desligada_na_organizacao",
  voice_risco_nao_aceito: "voice_risco_nao_aceito",
  voice_indisponivel_na_instalacao: "voice_indisponivel_na_instalacao",


  voice_estado_indeterminado: "voice_estado_indeterminado",



  lead_stage_changed_concurrent: "lead_stage_changed_concurrent",


  lost_reason_required: "lost_reason_required",
  lost_reason_invalid: "lost_reason_invalid",


  pipeline_immutable_use_clone: "pipeline_immutable_use_clone",
  stage_pipeline_mismatch: "stage_pipeline_mismatch",

  pipeline_unchanged: "pipeline_unchanged",
  lead_not_open: "lead_not_open",
  stage_destino_terminal: "stage_destino_terminal",
  pipeline_without_initial_stage: "pipeline_without_initial_stage",
  pipeline_no_lost_stage: "pipeline_no_lost_stage",

  pipeline_not_found: "pipeline_not_found",


  reabertura_cria_novo: "reabertura_cria_novo",


  reabertura_lead_aberto: "reabertura_lead_aberto",


  required_fields_missing: "required_fields_missing",
  won_reason_invalid: "won_reason_invalid",



  aviso_numero_de_cliente: "aviso_numero_de_cliente",
  aviso_numero_da_propria_org: "aviso_numero_da_propria_org",
  aviso_canal_invalido: "aviso_canal_invalido",
  aviso_nao_configurado: "aviso_nao_configurado",


  campanha_nao_encontrada: "campanha_nao_encontrada",
  campanha_estado_invalido: "campanha_estado_invalido",
  campanha_nao_editavel: "campanha_nao_editavel",
  campanha_preparando: "campanha_preparando",
  campanha_sem_audiencia: "campanha_sem_audiencia",

  campanha_sem_elegiveis: "campanha_sem_elegiveis",
  campanha_canal_indisponivel: "campanha_canal_indisponivel",
  campanha_agenda_invalida: "campanha_agenda_invalida",
  campanha_conteudo_invalido: "campanha_conteudo_invalido",
  campanha_base_legal_invalida: "campanha_base_legal_invalida",

  campanha_modo_do_canal: "campanha_modo_do_canal",
  campanha_modelo_um_numero: "campanha_modelo_um_numero",
  campanha_modelo_inexistente: "campanha_modelo_inexistente",
  campanha_modelo_nao_aprovado: "campanha_modelo_nao_aprovado",
  campanha_modelo_variaveis: "campanha_modelo_variaveis",

  campanha_velocidade_do_canal: "campanha_velocidade_do_canal",
  campanha_transmissao_variavel: "campanha_transmissao_variavel",
  campanha_transmissao_entregue: "campanha_transmissao_entregue",

  campanha_email_sem_conta: "campanha_email_sem_conta",
  campanha_email_conta_indisponivel: "campanha_email_conta_indisponivel",
  campanha_email_assunto_vazio: "campanha_email_assunto_vazio",
  campanha_email_assunto_longo: "campanha_email_assunto_longo",
  campanha_email_corpo_vazio: "campanha_email_corpo_vazio",
  campanha_email_corpo_longo: "campanha_email_corpo_longo",
  campanha_email_desligada: "campanha_email_desligada",

  // 500 / upstream
  internal_error: "internal_error",
  upstream_unavailable: "upstream_unavailable",
  unavailable: "unavailable",



  cep_nao_encontrado: "cep_nao_encontrado",

  base_publica_nao_configurada: "base_publica_nao_configurada",
  waha_error: "waha_error",
  channel_unavailable: "channel_unavailable",
  // 409:
  channel_acervo_desligado: "channel_acervo_desligado",
  channel_timeout: "channel_timeout",
  channel_session_rejected: "channel_session_rejected",
  wacalls_error: "wacalls_error",
  wacalls_not_connected: "wacalls_not_connected",
  ai_provider_error: "ai_provider_error",


  preview_banco_indisponivel: "preview_banco_indisponivel",
  nuvemshop_error: "nuvemshop_error",
} as const;

export type ApiErrorCode = (typeof ApiErrorCodes)[keyof typeof ApiErrorCodes];
