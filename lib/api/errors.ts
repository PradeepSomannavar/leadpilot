/** Códigos de erro canônicos da API DeskcommCRM. */

export const ApiErrorCodes = {
  // 400 — body / params
  invalid_request: "invalid_request",
  validation_failed: "validation_failed", // Zod retornou erros de schema (422 também aceita)
  invalid_cursor: "invalid_cursor",
  // POST /api/v1/avisos (#1418): `publicar_em` no futuro é recusado
  // porque nada publica o aviso depois — gravar seria criar um recado que …
  aviso_agendado_nao_suportado: "aviso_agendado_nao_suportado",

  // Configuração de agentes: validação/estado ou indisponibilidade do provedor.
  prospecting_agent_session_failed: "prospecting_agent_session_failed",
  prospecting_agent_prepare_failed: "prospecting_agent_prepare_failed",
  prospecting_agent_chat_failed: "prospecting_agent_chat_failed",
  prospecting_agent_setup_failed: "prospecting_agent_setup_failed",
  voice_assistant_unavailable: "voice_assistant_unavailable",

  // 401 — auth
  unauthorized: "unauthorized", // segredo interno inválido/ausente (rotas host↔app, ex. system/agent)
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
  // Conta da empresa suspensa (spec da cobrança §4): sessão, token `dsk_` e MCP.
  // Só LGPD e cobrança passam, por `requireRole({ permiteOrgSuspensa: true })`.
  org_suspended: "org_suspended",
  // Platform admin `support_readonly` tentando ESCREVER (`requirePlatformAdminEscrita`).
  forbidden_scope: "forbidden_scope",
  lgpd_anonymization_irreversible: "lgpd_anonymization_irreversible",

  // 404
  not_found: "not_found",

  // ⚠️ AGENDA — declarados AQUI, e não no `fail()`, porque `fail()` NÃO protege.
  agenda_horario_indisponivel: "agenda_horario_indisponivel",
  agenda_fora_da_jornada: "agenda_fora_da_jornada",
  agenda_tipo_desativado: "agenda_tipo_desativado",
  agenda_sem_responsavel: "agenda_sem_responsavel",
  agenda_disponibilidade_invalida: "agenda_disponibilidade_invalida",
  agenda_ja_cancelado: "agenda_ja_cancelado",
  agenda_listagem_sem_recorte: "agenda_listagem_sem_recorte",
  // Código PRÓPRIO, e não o `unprocessable_entity` genérico: quem recebe isto
  // precisa saber que o `lead_id` mandado não é um negócio do funil (é quase …
  agenda_listagem_alvo_nao_e_lead: "agenda_listagem_alvo_nao_e_lead",
  /**
   * O dia pedido não EXISTE no calendário (`2026-02-31`, `2026-13-01`), e não
   * apenas está mal escrito (#3221).
   */
  data_de_calendario_invalida: "data_de_calendario_invalida",

  // 409 — conflito
  idempotency_conflict: "idempotency_conflict",
  // Mesma chave, MESMO corpo, e a primeira execução ainda está em curso:
  idempotency_in_progress: "idempotency_in_progress",
  state_conflict: "state_conflict",
  // POST /api/v1/prospecting (`start` e `resume`): a CONEXÃO escolhida já tem
  // uma campanha de prospecção em andamento (#3896).
  prospecting_channel_busy: "prospecting_channel_busy",
  // Escrita vinda de uma aba que ficou numa organização diferente da do cookie
  // `active_org` (#2335). O header `X-Org-Da-Aba` só serve para RECUSAR:
  org_divergente: "org_divergente",
  // POST /admin/tenants/[id]/reactivate sobre suspensão por falta de pagamento:
  // a saída é "Dar prazo" ou "Tornar isenta", nunca o "Reativar" genérico.
  suspensao_de_cobranca: "suspensao_de_cobranca",
  // Rotas do dono da cobrança (spec da cobrança do revendedor §7e, §7g).
  plano_com_assinantes: "plano_com_assinantes",
  // Troca de plano com a assinatura em dívida (em_atraso/cancelada) ou com o
  // teste grátis vencido sem pagamento.
  pagamento_pendente: "pagamento_pendente",
  // Limite do plano: o gatilho de assentos ou de canais recusou (PT402,
  // `details` = { recurso, limite }), ou a troca de plano não cabe no uso …
  plan_limit_reached: "plan_limit_reached",
  // POST /admin/tenants/[id]/delete sobre suspensão por falta de pagamento:
  // excluir deixaria a assinatura cobrando no provedor. Irmão do de cima.
  exclusao_com_cobranca_pendente: "exclusao_com_cobranca_pendente",
  // POST /admin/tenants/[id]/delete sobre empresa suspensa pelo ADMINISTRADOR
  // que ainda tem assinatura viva no provedor:
  exclusao_com_assinatura_viva: "exclusao_com_assinatura_viva",
  // POST /admin/tenants/[id]/suspend|reactivate quando o descarte da fila bate
  // na trava do aviso do Meet (`appointment_notice_busy`, 40001):
  retry_later: "retry_later",
  invalid_state: "invalid_state", // resposta a um agent_case que saiu de awaiting_human (spec 15 §7)
  tenant_already_exists: "tenant_already_exists",
  // POST /api/v1/settings/api-tokens quando a organização já está no teto de
  // tokens ATIVOS (migration 0415, issue #1448).
  api_token_teto_atingido: "api_token_teto_atingido",
  // POST /api/v1/contacts com telefone já cadastrado na mesma organização
  // (índice uniq_contacts_org_phone).
  contact_exists: "contact_exists",
  // POST/PATCH /api/v1/attendants/sectors com nome que já existe na organização
  // (índice attendant_sectors_org_name_unique, migration 0801).
  sector_name_taken: "sector_name_taken",
  // POST /api/v1/ai/agents e PATCH .../agents/[id] com nome que a organização já
  // usa (índice ai_agents_name_unique, composto `(organization_id, name)` …
  agent_name_taken: "agent_name_taken",
  duplicate_external_id: "duplicate_external_id",
  event_gone: "event_gone", // resend de run cujo event_log original foi apagado (on delete set null)
  // Doc 301 = B:
  dispatch_postponed: "dispatch_postponed",
  // Doc 301 = B: o disparo rodou e nenhuma ação parada saiu (todas falharam);
  // o run fica na Atividade com o motivo e o aviso volta a ficar aberto.
  dispatch_failed: "dispatch_failed",
  no_actions_to_resend: "no_actions_to_resend", // resend de regra que não tem mais nenhuma ação de webhook — reenviar nada não é sucesso
  next_action_absent: "next_action_absent", // decisão sobre proposta que não existe (mais) [wave 4]
  next_action_changed: "next_action_changed", // o agente reescreveu a proposta entre o render e o clique
  channel_archived: "channel_archived", // ação sobre canal que o usuário excluiu (a linha só sobrevive como âncora das FKs)
  // POST /api/v1/ai/followups/enrollments numa instalação SEM número conectado …
  service_channel_not_found: "service_channel_not_found",
  knowledge_source_type_in_use: "knowledge_source_type_in_use", // fonte ATIVA do mesmo tipo no agente — era o índice ai_knowledge_sources_unique_per_agent, que a 0181 derrubou; nenhuma rota emite mais este código
  voice_already_paired: "voice_already_paired", // POST /voice/sessions/pair com aparelho já vinculado — a saída é DELETE /voice/sessions, nunca re-parear por cima (ver a rota)

  // 422 — semântica
  unprocessable_entity: "unprocessable_entity",
  // 422, e é PRODUTO, não erro: o aviso do art. 12.º vale só para organizações
  // FORA do Brasil (decisão de 2026-10-16).
  lgpd_art12_so_fora_do_brasil: "lgpd_art12_so_fora_do_brasil",
  plano_invalido: "plano_invalido", // plano inexistente, arquivado, de outro intervalo, ou cobrança desligada
  // #2846:
  plano_obrigatorio: "plano_obrigatorio",
  // Cobrança do revendedor, PR 3a (spec §7a–§7g, §13). O provedor fora do ar é
  // 503 e o provedor que recusou é 502:
  provedor_indisponivel: "provedor_indisponivel",
  provedor_recusou: "provedor_recusou",
  // A instalação ainda não conectou provedor (a empresa lê "o administrador ainda não conectou a cobrança").
  provedor_nao_conectado: "provedor_nao_conectado",
  // Trocar de provedor, ou pôr chave de teste no lugar da de produção, com empresas pagando de verdade.
  provedor_com_assinaturas: "provedor_com_assinaturas",
  // Trocar a chave de teste pela de produção devolve ao teste grátis quem assinou em teste (D-7): pede confirmação.
  publicacao_requer_confirmacao: "publicacao_requer_confirmacao",
  // A chave não passou no teste do provedor (`details.motivo`).
  chave_recusada: "chave_recusada",
  // Sem https público o provedor não entrega os avisos de pagamento.
  url_publica_invalida: "url_publica_invalida",
  // Outro clique está gerando o link de pagamento desta empresa (reserva de 2 min).
  checkout_em_preparo: "checkout_em_preparo",
  // Troca de plano recusada enquanto houver link de pagamento em aberto.
  checkout_em_aberto: "checkout_em_aberto",
  // Já existe assinatura esperando o 1º pagamento (`details.link_de_pagamento`).
  pagamento_em_andamento: "pagamento_em_andamento",
  // Tornar isenta exige cancelar antes no provedor.
  assinatura_viva_no_provedor: "assinatura_viva_no_provedor",
  // O provedor não oferece portal para esta assinatura.
  sem_portal: "sem_portal",
  // A chave nova é de OUTRA conta do provedor: os clientes que já pagam não existem nela.
  chave_de_outra_conta: "chave_de_outra_conta",
  // Em atraso sem fatura pagável agora (ex.: assinatura pausada): o caminho é o portal.
  sem_link_de_pagamento: "sem_link_de_pagamento",
  // Cobrança do revendedor, PR 3b (Asaas). O CPF/CNPJ de quem paga vai direto ao
  // provedor e não é guardado:
  documento_invalido: "documento_invalido",
  documento_obrigatorio: "documento_obrigatorio",
  documento_recusado: "documento_recusado",
  // O cliente no provedor ainda não existe e nenhum admin da empresa tem e-mail (link gerado pelo dono, D-15).
  empresa_sem_email: "empresa_sem_email",
  // O Asaas recusa trocar o plano com a cobrança do período em uso ainda pendente (spec §6.2, §7e).
  pagamento_do_periodo_pendente: "pagamento_do_periodo_pendente",
  channel_without_session: "channel_without_session", // operação de sessão (reiniciar, parear) pedida a canal que não tem sessão no transporte — o oficial
  janela_fechada: "janela_fechada", // POST /messages por token/agente com texto livre fora das 24h em canal com restrição (131047) — a saída é modelo aprovado (#1614)
  // POST /api/v1/messages/{id}/retry (lib/messaging/reenvio.ts):
  reenvio_indisponivel: "reenvio_indisponivel",
  confirmacao_necessaria: "confirmacao_necessaria",
  reenvio_em_curso: "reenvio_em_curso",
  invalid_state_transition: "invalid_state_transition",
  invalid_owner: "invalid_owner", // novo dono não é membro ativo agent+ da org (bulk assign, G3-04)
  trigger_kind_not_implemented: "trigger_kind_not_implemented", // publish de followup-flow com kind sem motor de enrollment (stage_change/conversation_end)
  // PATCH /api/v1/ai/jev ao ligar.
  jev_exige_chave_validada: "jev_exige_chave_validada",
  jev_exige_aceite: "jev_exige_aceite",
  // PATCH /api/v1/ai/jev pedindo `decidindo` numa tarefa que, nesta versão, só
  // observa (`soObserva` em lib/ai/decisao/tarefas.ts) — a do follow-up.
  jev_tarefa_so_observa: "jev_tarefa_so_observa",

  // 415 — tipo de mídia
  unsupported_media_type: "unsupported_media_type",
  // SVG recusado como logo. Código PRÓPRIO e não o genérico acima porque a pessoa
  // que sobe um SVG fez a coisa mais natural do mundo (é o formato em que um …
  logo_svg_recusado: "logo_svg_recusado",

  // 413
  payload_too_large: "payload_too_large",

  // 429
  rate_limited: "rate_limited",

  // Declarados aqui pelo mesmo motivo que os da Agenda: `fail()` aceita
  // `(string & {})`, então um código inventado no call site vira contrato de …
  ads_sem_conexao: "ads_sem_conexao",
  ads_token_invalido: "ads_token_invalido",
  ads_permissao_insuficiente: "ads_permissao_insuficiente",
  ads_limite_de_chamadas: "ads_limite_de_chamadas",
  ads_campo_invalido: "ads_campo_invalido",
  ads_cifra_indisponivel: "ads_cifra_indisponivel",

  // Declarados aqui pelo mesmo motivo dos da Agenda/Anúncios: `fail()` aceita
  // qualquer string, então o código só é contrato se estiver nesta lista.
  external_db_destino_bloqueado: "external_db_destino_bloqueado",
  external_db_label_em_uso: "external_db_label_em_uso",
  external_db_desativada: "external_db_desativada",
  external_db_sem_chave: "external_db_sem_chave",

  // Três recusas que pedem TRÊS ações diferentes de quem lê, e por isso não
  // podem colapsar num genérico. A tela e a IA precisam distinguir:
  voice_desligada_na_organizacao: "voice_desligada_na_organizacao",
  voice_risco_nao_aceito: "voice_risco_nao_aceito",
  voice_indisponivel_na_instalacao: "voice_indisponivel_na_instalacao",
  // 503: a leitura do estado não voltou. Separado dos dois acima de propósito —
  // "não sei" não pode se disfarçar de "está desligada", que mandaria a pessoa …
  voice_estado_indeterminado: "voice_estado_indeterminado",

  // Onze códigos de wire que a família de `/api/v1/leads` já emitia — alguns há
  // meses — sem passar por esta lista.
  lead_stage_changed_concurrent: "lead_stage_changed_concurrent",
  // 422, o motivo da perda: exigido quando a escrita fecharia o negócio como
  // perdido, e recusado quando não está no vocabulário do funil.
  lost_reason_required: "lost_reason_required",
  lost_reason_invalid: "lost_reason_invalid",
  // 422, a fronteira do funil (P-01): a etapa é de outro funil, e o caminho para
  // levar o negócio até lá é o clone, não o arrasto.
  pipeline_immutable_use_clone: "pipeline_immutable_use_clone",
  stage_pipeline_mismatch: "stage_pipeline_mismatch",
  // 422, as recusas do clone — cada uma pede uma ação diferente de quem lê:
  pipeline_unchanged: "pipeline_unchanged",
  lead_not_open: "lead_not_open",
  stage_destino_terminal: "stage_destino_terminal",
  pipeline_without_initial_stage: "pipeline_without_initial_stage",
  pipeline_no_lost_stage: "pipeline_no_lost_stage",
  // 404: o funil de destino não existe (ou não é desta organização).
  pipeline_not_found: "pipeline_not_found",
  // 409 (issue #1538): o funil é `novo_negocio` e a escrita reabriria um
  // negócio encerrado.
  reabertura_cria_novo: "reabertura_cria_novo",
  // 422: chamaram `/retomar` num negócio que continua ABERTO — não há o que
  // retomar, e criar aí duplicaria o card que já está no quadro.
  reabertura_lead_aberto: "reabertura_lead_aberto",
  // As duas recusas do núcleo novo, cada uma com a sua demanda: a primeira pede
  // PREENCHER (o `details.faltando` nomeia chave e rótulo de cada campo — e …
  required_fields_missing: "required_fields_missing",
  won_reason_invalid: "won_reason_invalid",

  // Declarados aqui pelo mesmo motivo dos blocos acima: `fail()` aceita
  // `(string & {})`, e um código que nasce no call site vira contrato de wire …
  aviso_numero_de_cliente: "aviso_numero_de_cliente",
  aviso_numero_da_propria_org: "aviso_numero_da_propria_org",
  aviso_canal_invalido: "aviso_canal_invalido",
  aviso_nao_configurado: "aviso_nao_configurado",

  // ─── Módulo CAMPANHAS (migration 0264, Spec 12 §17) ───
  campanha_nao_encontrada: "campanha_nao_encontrada", // 404 409: a ação não cabe no estado atual.
  campanha_estado_invalido: "campanha_estado_invalido",
  campanha_nao_editavel: "campanha_nao_editavel", // 409: só rascunho aceita edição
  campanha_preparando: "campanha_preparando", // 409: preparação em andamento
  campanha_sem_audiencia: "campanha_sem_audiencia", // 422: o recorte não achou ninguém 422: achou gente, e nenhuma
  // pode receber (todos bloqueados/sem telefone).
  campanha_sem_elegiveis: "campanha_sem_elegiveis",
  campanha_canal_indisponivel: "campanha_canal_indisponivel", // 409: conexão fora do ar ou de outra org
  campanha_agenda_invalida: "campanha_agenda_invalida", // 422: data no passado
  campanha_conteudo_invalido: "campanha_conteudo_invalido", // 422: texto vazio ou variável que não existe
  campanha_base_legal_invalida: "campanha_base_legal_invalida", // 422: interesse legítimo sem referência da LIA
  // Migration 0710 (#1330, fatia 4): campanha pelo número oficial com modelo aprovado.
  campanha_modo_do_canal: "campanha_modo_do_canal", // 422: texto livre em número oficial, ou modelo em número por QR
  campanha_modelo_um_numero: "campanha_modelo_um_numero", // 422: modelo aprovado sai por um número só
  campanha_modelo_inexistente: "campanha_modelo_inexistente", // 422: o modelo não existe neste número
  campanha_modelo_nao_aprovado: "campanha_modelo_nao_aprovado", // 422: modelo pausado, recusado ou em análise
  campanha_modelo_variaveis: "campanha_modelo_variaveis", // 422: variável sem origem, ou origem que não serve
  // Migration 0711: envio rápido (rajada) só pelo número oficial, com modelo aprovado.
  campanha_velocidade_do_canal: "campanha_velocidade_do_canal", // 422: envio rápido ou broadcast pedido num número que não o faz
  campanha_transmissao_variavel: "campanha_transmissao_variavel", // 422: broadcast com variável que muda por pessoa (migration 0712)
  campanha_transmissao_entregue: "campanha_transmissao_entregue", // 409: a velocidade não muda depois que a lista foi entregue ao provedor
  // Migration 9334 (#3441, fatia E2a): campanha por e-mail, sem número.
  campanha_email_sem_conta: "campanha_email_sem_conta", // 409: a organização não conectou a conta Resend
  campanha_email_conta_indisponivel: "campanha_email_conta_indisponivel", // 503: a conta existe e não pôde ser lida — não é ausência
  campanha_email_assunto_vazio: "campanha_email_assunto_vazio", // 422: e-mail sem assunto não sai
  campanha_email_assunto_longo: "campanha_email_assunto_longo", // 422: assunto acima do limite do envio
  campanha_email_corpo_vazio: "campanha_email_corpo_vazio", // 422: e-mail sem corpo não sai
  campanha_email_corpo_longo: "campanha_email_corpo_longo", // 422: corpo acima do limite do envio
  campanha_email_desligada: "campanha_email_desligada", // 404: o módulo `campanha_por_email` está desligado na instalação (doc 305)

  // 500 / upstream
  internal_error: "internal_error",
  upstream_unavailable: "upstream_unavailable",
  unavailable: "unavailable", // 503: dependência de config ausente (ex.: pool do engine sem SUPABASE_DB_URL)

  // 404 próprio, e não `not_found` genérico: a tela do cadastro precisa dizer
  // "este CEP não existe" ao lado do campo, sem confundir com "contato não …
  cep_nao_encontrado: "cep_nao_encontrado",

  base_publica_nao_configurada: "base_publica_nao_configurada", // 503: NEXT_PUBLIC_APP_URL ausente, placeholder ou da própria máquina — o webhook único da instalação não é registrado
  waha_error: "waha_error",
  channel_unavailable: "channel_unavailable", // 502: o transporte do canal não respondeu (ex.: listar grupos com a sessão fora de WORKING)
  // 409:
  channel_acervo_desligado: "channel_acervo_desligado",
  channel_timeout: "channel_timeout", // 504: o canal não respondeu dentro do teto (relógio, não recusa)
  channel_session_rejected: "channel_session_rejected", // 502: o WhatsApp recusou a sessão do número (401/403)
  wacalls_error: "wacalls_error", // 502: o serviço de chamada de voz recusou ou não respondeu
  wacalls_not_connected: "wacalls_not_connected", // 503 + Retry-After: sessão pareada cujo socket com o WhatsApp caiu por um instante (ver `wacallsSemConexao`)
  ai_provider_error: "ai_provider_error",
  // 502: o teste do agente (#4020) não chegou a rodar porque o BANCO não
  // atendeu — `Query read timeout`, `statement timeout`, socket derrubado ou o …
  preview_banco_indisponivel: "preview_banco_indisponivel",
  nuvemshop_error: "nuvemshop_error",
} as const;

export type ApiErrorCode = (typeof ApiErrorCodes)[keyof typeof ApiErrorCodes];
