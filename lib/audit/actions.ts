/** Vocabulário canônico de ações de auditoria — a ÚNICA lista. */
export const AUDIT_ACTIONS = [
  "cold_call.result",
  "cold_call.script_updated",
  "settings.agenda_presentation_updated",
  "ad_tracking_link.saved",
  "auth.login_success",
  "auth.login_failed",
  /** Teto de tentativas barrou antes de chegar ao provedor (issue #64). */
  "auth.login_rate_limited",
  "auth.logout",
  "auth.mfa_enrolled",
  "auth.mfa_success",
  "auth.mfa_failed",
  /** "Confiar neste dispositivo" marcado depois de um código provado. */
  "auth.mfa_device_trusted",
  "auth.mfa_trusted_devices_forgotten",
  "auth.recovery_code_used",
  "nuvemshop.connected",
  "nuvemshop.disconnected",
  "nuvemshop.oauth_failed",
  "nuvemshop.webhook_received",
  "nuvemshop.webhook_invalid_signature",
  "lead.created",
  "lead.updated",
  "lead.deleted",
  "lead.moved",
  "lead.won",
  "lead.lost",
  "lead.bulk_action",
  // A importação de planilha (extração do PR #418). O GESTO é auditado além dos
  // N `lead.created`:
  "lead.imported",
  "contact.created",
  "contact.updated",
  // A varredura que copia o nome salvo na agenda do celular para a ficha.
  // Uma linha por empresa, em cada rodada que preencheu alguém dela — não uma por contato.
  "contact.address_book_name_filled",
  "contacts.imported",
  "contact.anonymized",
  "contact.merge_pending",
  "contact.merged",
  "contact.aniversario_emitido",
  /** A varredura de data do funil (#989) emitiu o aviso de "faltam N dias". */
  "lead.data_do_funil_emitida",
  // #1540 — a varredura dos gatilhos por TEMPO (silêncio e etapa parada)
  // emitindo. Assim como a de data do funil, a linha guarda a RODADA.
  "lead.gatilho_de_tempo_emitido",
  "lgpd.anonymize_executed",
  // A cascata retomando o que uma execução interrompida não terminou (#310).
  "lgpd.anonymize_catchup",
  "member.invited",
  // A pessoa foi CRIADA por quem administra, com senha definida por ele
  // (#3876) — não convidada. `member.invited` não serve:
  "member.created",
  // A criação acima recusada pelo GoTrue (#3876). Gravado sem organização: o
  // motivo real fica na auditoria do dono da instalação.
  "member.create_refused",
  "team.interface_changed",
  /**
   * A EMPRESA trocou as portas que mostra (issue #1341, migration 0367). É o
   * degrau acima do `team.interface_changed`:
   */
  "org.interface_changed",
  "member.accepted",
  "member.role_changed",
  "member.revoked",
  // O inverso de `member.revoked`. Auditável pelo mesmo motivo que ela:
  "member.reactivated",
  // Um convite PENDENTE cancelado na tela de Equipe (migration 0238). Distinto
  // de `member.revoked` (tira acesso de quem já entrou):
  "member.invite_revoked",
  "token.created",
  "token.revoked",
  "profile.updated",
  "org.updated",
  "pipeline.config_updated",
  "mfa.recovery_codes_regenerated",
  "notification_prefs.changed",
  "onboarding.welcome_completed",
  "onboarding.whatsapp_configured",
  "onboarding.whatsapp_skipped",
  "onboarding.nuvemshop_skipped",
  "onboarding.ai_configured",
  "onboarding.team_invited",
  "onboarding.completed",
  "tenant.onboarded",
  "conversation.created",
  "conversation.claimed",
  "conversation.transferred",
  // A passagem de um agente de IA para outro, pedida explicitamente (#3770).
  "conversation.ai_agent_transferred",
  "conversation.released",
  "conversation.closed",
  // O arquivamento é terminal como o fechamento, e o evento é separado de
  // propósito:
  "conversation.archived",
  // O par que faltava do `ai.reactivated_by_agent`: pausar o atendimento
  // automático numa conversa não tinha rota e, portanto, não tinha ação de …
  "conversation.ai_paused",
  // Ligar a IA numa conversa que tem dono, sem soltar o dono (#3967), é decisão
  // auditável nos dois sentidos:
  "conversation.ai_with_owner_enabled",
  "conversation.ai_with_owner_disabled",
  "conversation.tags_changed",
  // (migration 9062) Mudar a FILA de uma conversa é decisão auditável: quem
  // escolheu, de qual fila para qual, e se aquilo disparou redistribuição.
  "conversation.sector_changed",
  // Atendimento conjunto (issue #2542): convidar alguém para a MESMA conversa
  // e tirar o participante são decisões auditáveis, com o `user_id` alvo no …
  "conversation.invited",
  "conversation.participant_removed",
  "contact.tags_changed",
  // Fila de confirmação (spec 17 §4b): a IA PROPÕE, uma pessoa decide.
  "contact.field_proposed",
  "contact.field_confirmed",
  "contact.field_rejected",
  // O MESMO par de fila, no CARD do negócio (issue #3316): a IA lê um documento
  // (voucher, bilhete, apólice) e propõe os campos de `pipeline.settings.fields` …
  "lead.field_proposed",
  "lead.field_confirmed",
  "lead.field_rejected",
  "lead.tags_changed",
  "message.sent",
  "message.received",
  "message.edited",
  "message.revoked",
  // A revogação chegou pelo CANAL — o autor apagou no aplicativo, e não pela
  // tela do CRM (cuja ação é `message.revoked`).
  "message.revoked_in_channel",
  "message.hidden_in_crm",
  "message.restored_in_crm",
  // O TEXTO RETIDO DE UMA APAGADA PELO CONTATO (#4500), por clique em "Ver
  // texto retido" (`api/v1/messages/[id]/texto-retido`).
  "message.retained_text_revealed",
  "message.retained_text_denied",
  "message.retained_text_unavailable",
  // Uma rodada do cron `recover-stuck-messages` que de fato marcou mensagem
  // como falha (rodada vazia não vira linha — varredura não é mutação).
  "message.recover_stuck_run",
  // Uma rodada do cron `recover-stuck-calls` que de fato encerrou ligação presa
  // em toque (rodada vazia não vira linha).
  "voice.recover_stuck_run",
  // Uma rodada do cron `media-leitura-adiada` que reabriu foto guardada sem
  // descrição (empresa que ganhou leitor, ou knob de volta em `always`).
  "media.deferred_reading_run",
  "contact.blocked",
  "phone_number.created",
  "phone_number.updated",
  "ai.handoff_triggered",
  // A pausa da IA por atendimento manual NÃO foi gravada (0 linhas / erro): a
  // conversa pode ter ficado sem pausa e a IA falar por cima do atendente.
  "ai.pausa_nao_gravada",
  "ai.reactivated_by_agent",
  "conversation.usable_for_rag_toggled",
  "rag.conversations_batch_run",
  "lgpd.redact_received",
  "lgpd.data_request_received",
  "lgpd.store_redact_received",
  "lgpd.export_generated",
  "lgpd.export_delivered",
  "lgpd.export_failed",
  "lgpd.redact_executed",
  "lgpd.redact_skipped_already_anonymized",
  "lgpd.redact_no_local_footprint",
  "lgpd.redact_completed",
  "lgpd.redact_failed",
  "lgpd.tenant_redacted",
  "lgpd.consent_changed",
  "lgpd.art12_notice_sent",
  "lgpd.manually_approved",
  "webhook.hmac_invalid",
  // Uma rodada do cron `webhook-replay` que reprocessou ou desistiu de algum
  // arquivo de webhook — do canal por QR ou de entrada que respondeu antes de …
  "webhook.replay_run",
  "lgpd.sla_alarm_triggered",
  "lgpd.sla_watcher_run",
  "platform_admin.inbox_listed",
  "platform_admin.conversation_viewed",
  "platform_admin.tenants_listed",
  "platform_admin.tenant_viewed",
  "tenant.created_by_platform_admin",
  "platform_admin.tenant_health_viewed",
  "platform_admin.impersonate_started",
  "platform_admin.impersonate_ended",
  "platform_admin.impersonate_misconfigured",
  "tenant.suspended",
  "tenant.reactivated",
  "platform_admin.audit_listed",
  "platform_admin.audit_entry_viewed",
  "platform_admin.lgpd_listed",
  "platform_admin.lgpd_request_viewed",
  "platform_admin.incidents_listed",
  "platform_admin.incident_viewed",
  "incident.resolved",
  "platform_admin.usage_viewed",
  "platform_admin.users_listed",
  "platform_admin.user_viewed",
  "platform_admin.platform_admins_listed",
  "mcp.tool_called",
  "ai.credential_created",
  "ai.credential_deleted",
  "ai.credential_revalidated",
  "ai.knowledge_reindex_all",
  "ai.knowledge_provider_changed",
  "ai_agent.created",
  "ai_agent.updated",
  "ai_agent.archived",
  "ai_agent.duplicated",
  "ai_agent.paused",
  "ai_agent.published",
  // A chave por ASSUNTO JURÍDICO por agente mudou de valor numa publicação
  // (#2156). À parte de `ai_agent.published`:
  "ai_agent.legal_handoff_changed",
  "ai_agent.version_created",
  "ai_agent.version_updated",
  "ai_agent.tested",
  "ai_agent.reconciled",
  "ai_reply.generated",
  "ai_reply.approved",
  "ai_reply.rejected",
  "ai_agent.reverted",
  "ai.dispatcher_run",
  "ai.pacing_knobs_updated",
  "ai.inbox_item_status_changed",
  "ai.flywheel_proposal_applied",
  "ai.org_memory_published",
  "ai.org_memory_entry_created",
  "ai.org_memory_entry_updated",
  /** Provedor/modelo de um ponto do sistema que usa IA foi trocado no painel. */
  "ai.purpose_binding_updated",
  "ai.org_default_updated",
  /** Voz da organização (voice_id/model_id do ElevenLabs) trocada no painel — plano de voz, Fase 7. */
  "ai.voz_settings_updated",
  // Ligar/desligar uma das duas verificações que consultam modelo.
  "ai.guardrail_layer_changed",
  "ai_agent.run_started",
  "ai_agent.run_completed",
  "ai_agent.run_failed",
  "channel.connected",
  "prospecting.changed",
  // A ABORDAGEM que SAIU (PR #963). Distinta de `prospecting.changed`, que é
  // configuração:
  "prospecting.approach_sent",
  // A BUSCA que FECHOU (spec 24). Responde "onde foram parar os resultados":
  "prospecting.search_completed",
  // O ENRIQUECIMENTO que RODOU (spec 24). Só quando ≥1 candidato ganhou
  // `data.site` na rodada; metadata conta por classe, sem PII e sem URL.
  "prospecting.site_enriched",
  // A PERSONALIZAÇÃO que MUDOU (spec 24): voz do vendedor e vocabulário por
  // nicho em `organizations.settings.prospeccao`. Sem segredo no metadata.
  "prospecting.settings_updated",
  // A LISTA que SAIU em arquivo (issue #4360). Responde "quem levou a base de
  // prospecção embora":
  "prospecting.exported",
  // A SAÍDA ("responda PARAR") oferecida numa mensagem automática da prospecção
  // (modo da 2ª mensagem).
  "prospecting.exit_offered",
  // A compensação da anterior: a mensagem que levava a saída virou `failed`
  // depois de aceita (watchdog, handler, webhook de status), e a reserva voltou. …
  "prospecting.exit_offer_withdrawn",
  "channel.pairing_code_requested",
  "channel.social_configured",
  "channel.social_disconnected",
  "channel.social_desvinculado",
  // Reescreve a URL da assinatura de webhook do canal social pela origem atual
  // (#2863): não arquiva a linha nem cria canal — só reconcilia o endereço.
  "channel.social_webhook_ressincronizado",
  "channel.ai_access_updated",
  "channel.acervo_updated",
  // A importação do histórico do número (#999): prévia, início, cancelamento e
  // retomada depois de erro (rotas), e o fim, concluída ou em erro (cron).
  "channel.historico_previa",
  "channel.historico_import_started",
  "channel.historico_import_cancelled",
  "channel.historico_import_resumed",
  "channel.historico_import_completed",
  "channel.historico_import_failed",
  "channel.historico_analysis_started",
  "channel.reconnected",
  // Duas ações distintas de propósito: `deleted` apagou a linha (canal virgem),
  // `archived` só a escondeu porque conversas/mensagens ainda a referenciam. …
  "channel.deleted",
  "channel.archived",
  // Contraparte de `archived`: a linha escondida voltou à vida (reconexão do
  // canal oficial, retomada do pareamento).
  "channel.reactivated",
  // Toggle de pausa por canal: desligado não entra na inbox (quarentena), mas
  // continua listado — diferente de `archived`, que exclui.
  "channel.disabled",
  "channel.enabled",
  // Rótulo interno do canal (channel_sessions.display_name); nada vai ao
  // provedor. Emitida por app/api/v1/channel-sessions/[id]/name.
  "channel.renamed",
  // A janela de manutenção (#2388): criar, editar e cancelar são mutações da
  // tela e auditam como toda mutação.
  "channel.schedule_created",
  "channel.schedule_updated",
  "channel.schedule_cancelled",
  // Chamada de voz WhatsApp (WaCalls, spec 18) — pareamento do segundo
  // dispositivo vinculado, opt-in por org. Admin only.
  "voice.session_prepared",
  "voice.session_pair_started",
  // As mutações da chamada em si. Todas auditadas porque todas têm efeito no
  // mundo:
  "voice.call_started",
  "voice.call_accepted",
  "voice.call_rejected",
  "voice.call_ended",
  // Troca de SDP: é o que abre o ÁUDIO de uma ligação para um navegador. Sem
  // esta linha não há como responder "quem estava ouvindo esta conversa".
  "voice.call_media_attached",
  "authz.denied",
  "team.role_changed",
  "leads.bulk_assigned",
  "attendant.availability_changed",
  "routing.config_changed",
  "proposals.config_changed",
  "catalogo.apresentacao_changed",
  "catalogo.capacidade_changed",
  // Mudar a régua do abandono (spec 16 §5.2) muda como TODO período passa a ser
  // lido — é mutação relevante, não preferência de exibição.
  "metrics.atrito_regua_changed",
  // O invariante 4 deixando de ser só leitura: quem marcou o próximo passo de
  // uma demanda, e qual.
  "demanda.proximo_passo_definido",
  "demanda.encerrada",
  "routing.worker_run",
  "attendant.heartbeat_swept",
  // A PRIMEIRA batida de presença de um atendente: é ela que insere a linha e
  // acorda o roteamento (`trg_routing_availability_changed`), efeito que outra …
  "attendant.presence_started",
  "webhook.source_created",
  "webhook.source_updated",
  "webhook.source_deleted",
  "webhook.lead_received",
  "webhook.inbound_invalid_signature",
  "automation.rule_created",
  "automation.rule_updated",
  "automation.rule_deleted",
  "automation.rule_executed",
  "automation.run_resent",
  "ai.skill_imported",
  "ai.skill_installed",
  "ai.skill_uninstalled",
  // Edição pela tela (Fase 2 do PLANO-CONFIG-UI-AGENTE): nova versão + ponteiro
  // movido.
  "ai.skill_saved",
  // Rollback para uma versão anterior (Fase 5): move o ponteiro sem criar versão.
  "ai.skill_restored",
  "ai.router_created",
  "ai.router_updated",
  "ai.router_deleted",
  "ai.router_members_updated",
  "ai.router_decision_reviewed",
  "followup_flow.created",
  "followup_flow.updated",
  "followup_flow.published",
  "followup_flow.disabled",
  "followup_flow.deleted",
  "followup_flow.duplicated",
  "followup_flow.imported",
  "followup_flow.rolled_back",
  "followup.worker_run",
  "followup.silence_sweep_run",
  // Roteiros de atendimento encerrados por prazo (0397) — só quando houve efeito.
  "followup.roteiros_expirados",
  "followup_enrollment.created",
  "followup_enrollment.cancelled",
  // As quatro intervenções humanas num follow-up em andamento (0145). São
  // mutações, e mutação sem audit é decisão sem dono:
  "followup_enrollment.paused",
  "followup_enrollment.resumed",
  "followup_enrollment.snoozed",
  "followup_enrollment.step_skipped",
  "followup_enrollment.negocio_escolhido",
  "template.created",
  "template.updated",
  "template.deleted",
  // A reordenação (#3244) é um ato próprio, e não `template.updated`:
  "template.reordered",
  // Levar a configuração embora e aplicá-la em outra organização são atos
  // próprios (issue #1995):
  "template.exported",
  "template.imported",
  // GRUPOS de respostas rápidas (#3245): criar/renomear/reordenar/apagar um
  // grupo não é `template.updated` — o ato muda a ESTRUTURA da equipe (as …
  "template_group.created",
  "template_group.updated",
  "template_group.deleted",
  "template_group.reordered",
  "auth.signup_requested",
  "auth.signup_failed",
  "auth.signup_confirmed",
  "auth.signup_provision_failed",
  "auth.signup_provision_recovery_failed",
  "auth.email_link_rejected",
  "auth.password_reset_requested",
  "auth.password_reset_request_failed",
  "auth.password_reset_completed",
  "auth.password_reset_failed",
  // A troca OBRIGATÓRIA do primeiro acesso (#3876). Distinta de
  // `auth.password_reset_completed`:
  "auth.password_change_completed",
  "auth.password_change_failed",
  "tenant.created_by_signup",
  "tenant.created_by_recovery",
  "conversation.snoozed",
  "conversation.snooze_cancelled",
  "conversation.snooze_watcher_run",
  // Rodada do cron que devolve ao agente o handoff parado além do prazo da
  // organização — só quando devolveu (ou falhou) alguma.
  "conversation.handoff_auto_return_run",
  // A devolução AO RODÍZIO (issue #2985, fatia 1): a conversa que o rodízio
  // entregou e ninguém respondeu volta para a fila, e a pessoa fica fora dela …
  "conversation.returned_to_routing_queue",
  "conversation.routing_return_run",
  "conversation.note_added",
  "conversation.note_deleted",
  // Rascunho sugerido por integração (issue #1611): quem criou o texto que a
  // pessoa vai revisar, e — separado — quem clicou em enviar.
  "conversation.draft_created",
  "conversation.draft_used",
  "ai.case_replied",
  // O agente participando do chamado — separado de `ai.case_replied` (a pessoa
  // respondendo) porque juntar os dois apagaria justamente quem agiu.
  "ai.case_noted_by_agent",
  "ai.case_closed_by_agent",
  // (#3810) A pessoa encerrou o caso SEM avisar o cliente — o desfecho que não
  // manda mensagem nenhuma (status `cancelled`).
  "ai.case_closed_without_reply",
  "pipeline.agent_mapping_updated",
  "pipeline.stage_created",
  "pipeline.stage_updated",
  "pipeline.stage_archived",
  "pipeline.created",
  "pipeline.updated",
  "pipeline.archived",
  // Só existe para o funil que nunca recebeu negócio: com histórico, a operação
  // vira `pipeline.archived` e a linha continua no banco.
  "pipeline.deleted",
  "system.update_requested",
  "system.update_finished",
  // IA 360 · wave 2 — o retorno agendado deixou de ser exclusividade do motor e
  // virou capacidade configurável.
  "followup.scheduled",
  "followup.cancelled",
  "lead.reactivation_proposed",
  // A marca da INSTALAÇÃO (nome, logo, cor, selo) trocada em `platform_branding`
  // — mutação de plataforma, não de tenant, e por isso sem `organization_id`. …
  "platform_branding.updated",
  // A política de cadastro da INSTALAÇÃO trocada em `platform_settings`
  // (migration 0233) — mutação de plataforma, sem `organization_id`.
  "platform.signup_mode_updated",
  // Configuração da INSTALAÇÃO trocada pela tela (migration 0341): credencial de
  // e-mail, remetente, contatos.
  "platform.config_changed",
  "platform.config_reset",
  // O COMPORTAMENTO da instalação trocado em `platform_settings` pela tela
  // `/admin/sistema` (migration 0331, issue #1034) — irmã da linha de cima, e …
  "platform.comportamento_updated",
  // Um MÓDULO OPCIONAL da instalação ligado ou desligado em `/admin/sistema`
  // (linha em `platform_config`, migration 0384 — o banco externo, doc 37). …
  "platform.modulo_updated",
  // A lista de endereços da rede INTERNA que a instalação pode alcançar
  // (`platform_settings.internal_destinations`, migration 0324, decisão 22-d). …
  "platform.internal_destinations_updated",
  "platform_google_oauth.updated",
  "platform_smtp_settings.updated",
  // A credencial do APP da Meta da INSTALAÇÃO (migration 0257): o App Secret que
  // assina a entrega do webhook e o verify token que responde ao handshake. …
  "platform_meta_app.updated",
  "platform_meta_app.verify_token_rotated",
  // A conexão da ORGANIZAÇÃO com a conta de anúncios (migration 0213).
  "ad_platform_connection.updated",
  "ad_conversion.retry_requested",
  // O que cada etapa do funil informa ao Google Ads (0436) e a ação de
  // conversão criada NA CONTA do cliente pela tela.
  "google_ads_conversion_rules.updated",
  "google_ads_conversion_action.created",
  // O que cada etapa do funil informa à Meta (0524) — o par da regra acima.
  "meta_ads_conversion_rules.updated",
  // A conexão de LEITURA da organização com a conta de anúncios (0214).
  // Ação SEPARADA da de cima, e não um `metadata.purpose` na mesma:
  "ad_insights_connection.updated",
  // O ENDEREÇO DE CAPTURA da landing page (0381): para qual WhatsApp a rota
  // pública manda quem clicou no botão, e com que texto.
  "captura_de_utm.updated",
  // Desconectar APAGA o token (a 0205 não tem `enabled`, e o porquê está no
  // cabeçalho dela).
  "ad_insights_connection.deleted",
  // A marca da ORGANIZAÇÃO (nome + cor) trocada em `organizations.settings.branding`
  // — mutação de TENANT, e por isso COM `organization_id` e com `resource_id` = …
  "org.branding_updated",
  // As ALÍNEAS a), c) e d) do art. 15.º preenchidas pelo controlador
  // (`organizations.settings.art15`, issue #2356) — mutação de TENANT com a …
  "org.art15_updated",

  // Chegaram pelo painel (`action-codes.ts`) no mesmo intervalo em que este
  // arquivo virou a fonte única.
  "onboarding.quadro_montado",
  "onboarding.quadro_pulado",
  // O passo de ver o funcionário responder antes de terminar o wizard.
  "onboarding.agente_testado",
  "onboarding.agente_teste_pulado",
  "security.mfa_exigida",
  "security.mfa_dispensada",
  "security.mfa_desativada",
  // A porta recusou o provisionamento no signup, com `motivo` no metadata. Os
  // casos:
  "auth.signup_provision_recusado",

  // Até aqui `PATCH /api/v1/ai/budget` não emitia NENHUMA linha de auditoria —
  // `grep -c "lib/audit" app/api/v1/ai/budget/route.ts` devolvia 0, e nenhum …
  "ai.budget_limit_changed",
  "ai.budget_enforcement_armed",
  "ai.budget_enforcement_disarmed",
  "contact.deleted",

  // A poda do histórico (issue #261). UMA linha por rodada que de fato
  // apagou algo — rodada que não apagou nada não é mutação e não ocupa …
  "retention.sweep_run",

  // TRÊS e não uma, e a razão é a mesma das três do teto de gasto:
  "agenda.google.conexao_iniciada",
  "agenda.google.conexao_falhou",
  "agenda.google.conexao_concluida",
  "agenda.google.conexao_desconectada",
  // Tipos de agendamento: mudar duração, categoria ou responsável muda o que a
  // IA oferece ao cliente, então é mutação de configuração e audita.
  "agenda.tipo_criado",
  "agenda.tipo_alterado",
  "agenda.tipo_desativado",
  // Ligar de volta um tipo que alguém desligou é ato de gestão e tem verbo
  // próprio: como `agenda.tipo_alterado { campos:
  "agenda.tipo_reativado",
  // A opção da ORGANIZAÇÃO que decide se o Atendente mexe na agenda dos colegas
  // (issue #978, migration 0343). É ato de gestão como o dos tipos acima:
  "agenda.colegas_podem_mexer_alterado",
  // Lista de espera (módulo opcional, doc 208): os prazos da organização, a
  // inscrição, a resposta registrada pela equipe e a oferta que venceu.
  "agenda.lista_de_espera_configurada",
  "agenda.lista_de_espera_inscrito",
  "agenda.lista_de_espera_respondida",
  "agenda.encaixe_vencido",
  // A opção que faz o Meet da reunião nascer JÁ ABERTO (issue #2063, migration
  // 0648).
  "agenda.meet_acesso_aberto_alterado",
  // O aviso de agendamento no WhatsApp do dono (migration 0753). Quatro códigos
  // pela mesma razão dos do aviso de caso:
  "agenda.aviso_whatsapp_enviado",
  "agenda.aviso_whatsapp_falhou",
  "agenda.aviso_whatsapp_configurado",
  "agenda.aviso_whatsapp_teste",
  // A rodada que AVISOU alguém do próprio compromisso. Mensagem que saiu para o
  // telefone de um cliente é efeito, e efeito audita — mas só a rodada que …
  "agenda.lembrete_enviado",
  // Fechar ou abrir um dia muda quem consegue marcar, e a pergunta que aparece
  // depois é sempre "quem fechou esse dia?".
  "agenda.dia_bloqueado",
  "agenda.dia_aberto",
  "agenda.bloqueio_removido",
  // A cobrança de um caso parado. Audita a RODADA que avisou, não cada caso:
  "ai.caso_parado_cobrado",
  // Um pedido não confirmado soltou o horário que estava segurando.
  "agenda.pendente_expirado",
  // O catálogo financeiro. Audita porque define PARA ONDE o dinheiro vai:
  "financeiro.catalogo_criado",
  "financeiro.catalogo_alterado",
  "financeiro.catalogo_inativado",
  "comanda.aberta",
  "comanda.alterada",
  "comanda.cancelada",
  "comanda.item_incluido",
  "comanda.item_removido",
  "comanda.finalizada",
  "comanda.estornada",
  "financeiro.lancamento_criado",
  "financeiro.lancamento_pago",
  "financeiro.lancamento_removido",
  // Módulo opcional de honorários (advocacia, ADR-0002) — contrato criado e parcela marcada
  // como paga.
  "honorarios.contrato_criado",
  "honorarios.parcela_criada",
  "honorarios.parcela_paga",
  "fidelidade.ponto_dado",
  "fidelidade.ponto_resgatado",
  "financeiro.recorrencia_gerada",
  "comanda.faturada_em_lote",
  // A rodada de renovação — e ela só audita quando FEZ algo, como manda a regra
  // do cron desta base.
  "agenda.google.renovacao_executada",
  // A rodada da VOLTA. Também só audita quando fez algo, e a contagem carrega
  // `nossos_ignorados` de propósito:
  "agenda.google.sync_executado",
  "agenda.google_selection_updated",
  "agenda.google_catalog_updated",
  "agenda.meet_action_requested",
  "agenda.google_resolution_requested",

  // Marcar, remarcar e cancelar são mutações de um compromisso com hora e
  // pessoa. Cancelar em especial:
  "agenda.appointment_created",
  "agenda.appointment_outcome_recorded",
  "agenda.appointment_updated",
  "agenda.confirmation_sweep_run",
  "agenda.settings_updated",
  "agenda.endereco_salvo",
  "agenda.appointment_rescheduled",
  "agenda.appointment_cancelled",
  // Relógio HTTP (Hobby / sem contêiner scheduler): uma batida que alguém
  // de fora chama. Só audita quando alguma tarefa mexeu em dado.
  "relogio.tick_run",

  // Zona de perigo de Configurações › Organização: o admin zera os dados de
  // atendimento da própria organização para recomeçar os testes.
  "org.dados_operacionais_apagados",

  // O catálogo da loja (migration 0204). Preço de venda é dado que a equipe
  // disputa — quem mudou e quando precisa ficar registrado.
  "catalog_product.created",
  "catalog_product.updated",
  "catalog_product.deleted",
  "catalog_product.imported",
  // As fotos do produto (migration 0390): subir uma, e reordenar/remover.
  "catalog_product.photo_added",
  "catalog_product.photos_updated",
  // A apresentação usada pela IA: configuração e mídia privada permanente.
  "catalog_product.ai_presentation_updated",
  "catalog_product.ai_presentation_audio_uploaded",
  "catalog_product.ai_presentation_audio_removed",
  /** A rodada da fonte de catálogo (#3587, fatia 2) — cria, atualiza e desativa em lote. */
  "catalog_products.synced_from_feed",

  // As tarefas do CRM (migration 0210). Tarefa é combinado de trabalho entre
  // pessoas do time — quem a criou, quem mudou o prazo e quem a apagou é …
  "crm_task.created",
  "crm_task.updated",
  "crm_task.deleted",

  // A meta mensal da empresa (migration 0756, #3025): o número pelo qual a
  // empresa cobra o próprio time.
  "crm_meta.created",
  "crm_meta.updated",

  // A proposta comercial. Rascunho, edição, ajuste pelo assistente, envio e
  // decisão do cliente — cada um muda o que o negócio vale ou o que foi …
  "proposal.drafted",
  "proposal.edited",
  "proposal.assistant_applied",
  "proposal.sent",
  "proposal.revised",
  // Edição manual de seção do documento pelo canvas.
  "proposal.documento_editado",
  // Campo do documento preenchido pela tela — grava no briefing; o metadata
  // leva só o CAMINHO, nunca o valor digitado.
  "proposal.documento_campo_preenchido",
  // Confirmação do modelo do documento pela tela (a IA sugere, uma pessoa
  // confirma; limpa template_slug_sugerido).
  "proposal.modelo_confirmado",
  "proposal.discarded",
  "proposal.aceita",
  "proposal.recusada",
  // Cron de vencimento — lote, sem resourceId de uma linha só.
  "proposal.expired_batch",
  // Últimos dois sinais do laço de retorno — cron em lote.
  "proposal.promise_not_created_batch",
  "proposal.acceptance_rate_batch",
  // Cron proposta-travada: proposta presa em `enviando` voltou a rascunho
  // sozinha — mesmo padrão de "message.recover_stuck_run".
  "proposal.recovered_from_stuck",
  // Aviso ao número da equipe quando a IA rascunha (sem tabela de entrega:
  // a baixa do evento é a trava). Metadata leva ids e o destino MASCARADO.
  "proposal.aviso_whatsapp_enviado",
  "proposal.aviso_whatsapp_falhou",

  // Modelos de proposta da empresa — o texto que vai para todo cliente;
  // quem mudou e quando é o que se disputa depois.
  "proposal_template.saved",
  "proposal_template.deactivated",
  "proposal_template.imported",

  "organization.switched",
  // Chamada originada via /api/v1/calls (módulo VoIP, migration 0347).
  "call.created",
  "voip_trunk.created",
  "voip_trunk.updated",

  // Chamada de voz WhatsApp (spec 18, migration 0234). Ligá-la vincula um
  // SEGUNDO aparelho ao número que já atende, por um caminho que não é o …
  "voice.opt_in_changed",
  "voice.session_unpaired",

  // A exclusão de contato que NÃO completou (issue #752). A ausência de
  // `contact.deleted` não distinguia "ninguém excluiu" de "tentei, um vínculo …
  "contact.delete_blocked",
  // Visão de plataforma sobre o agente de um cliente (fase A da spec 19).
  "platform_admin.tenant_agents_viewed",
  // Desligar/religar um modelo de proposta da plataforma na tela de Modelos.
  // Guarda em `organizations.settings.proposals.modelos_ocultos`;
  "proposal_template.hidden",
  "proposal_template.shown",
  "extension.catalog_admitted",
  "extension.installed",
  "extension.install_failed",
  "extension.configured",
  "extension.deactivated",
  "extension.preparation_cancelled",
  // Troca de versão, desfazer a última troca e remoção da instalação. A remoção grava, além
  // da linha da instância, um `extension.deactivated_by_removal` por organização desligada, com …
  "extension.updated",
  "extension.update_failed",
  "extension.reverted",
  "extension.removed",
  // Nome próprio, e não `extension.deactivated`: na auditoria da organização, "nós desligamos" e
  // "o responsável pela instalação removeu" precisam ser distinguíveis sem abrir os metadados.
  "extension.deactivated_by_removal",
  // Módulo opcional com tabela própria instalado NA INSTÂNCIA (ADR-0002, D3) — nunca numa
  // organização.
  "modulo.instalado",
  // "Cliente pela agenda" ligada ou desligada (migration 0262). Ligar reescreve
  // etiquetas de toda a organização; metadata leva as contagens.
  "crm.cliente_pela_agenda_alterado",
  // #3644 — "quem já comprou volta pelo funil de clientes" ligada/desligada, e a
  // janela de pós-venda junto.
  "crm.cliente_pela_venda_alterado",
  // A lista de etiquetas de contato INTERNO (#2353) mudou. Decisão de
  // configuração da organização que muda o que vira card no funil e o que a IA …
  "crm.tags_internas_alteradas",
  // A lista de etiquetas de contato da EQUIPE (#3534) mudou. Contato marcado
  // continua sendo atendido e deixa de ser passado a humano por clima — "desde …
  "crm.tags_da_equipe_alteradas",
  // A etiqueta da ORGANIZAÇÃO renomeada, juntada ou excluída na tela de Tags
  // (issue #852, fatia S4).
  "tag_vocabulary.changed",
  // Mover um card para OUTRO funil (issue #922) clona o negócio no destino e
  // encerra o original: é a escrita que mexe em DOIS funis de uma vez.
  "lead.moved_to_pipeline",
  /**
   * A equipe perguntou à IA sobre um caso (migration 0281). Uma linha por
   * PERGUNTA, respondida ou não — `respondeu:false` com `error_code` é o que …
   */
  "ai.case_chat_asked",
  /** O aviso de caso no WhatsApp da equipe (migration 0292). */
  "ai.case_alert_sent",
  "ai.case_alert_failed",
  "ai.case_alert_settings_changed",
  /**
   * O botão "enviar aviso de teste" (onda 8) — e ele é um QUARTO código, não
   * `ai.case_alert_sent` com um `teste: true` no metadata.
   */
  "ai.case_alert_test_sent",
  /** A cobrança da PASSAGEM que ninguém assumiu (onda 11). */
  "ai.passagem_parada_cobrada",
  // A chave de IA girada NO LUGAR (PATCH /ai/credentials/:id). Distinto de
  // `ai.credential_created` e `ai.credential_revalidated`:
  "ai.credential_updated",
  // Rodada do canal-mudo-watcher que ABRIU ou FECHOU aviso (doc 11, decisão B).
  // Só com efeito: varredura diária que não achou nada não é mutação.
  "channel.canal_mudo_watcher_run",
  // A rodada do cron `followup-sem-agente` que MEXEU em alguma coisa:
  "ai.followup_sem_agente_reconciliado",
  // Ajustes determinísticos de estilo da ORGANIZAÇÃO ligados, desligados ou com
  // item trocado (PATCH /ai/style-adjustments).
  "ai.style_adjustment_changed",
  /** POST /api/v1/tenants/provision — organização criada por um sistema externo (doc 38 b). */
  "tenant.created_by_provisioning",
  /**
   * A repetição do provisionamento completou o que a tentativa anterior não
   * chegou a gravar — hoje, o vínculo de admin do dono.
   */
  "tenant.provisioning_completed",
  // O funil que VOLTOU do arquivo (#979). Espelha `pipeline.archived`:
  "pipeline.unarchived",

  // O banco de dados externo do agente (migration 0372). Dado de terceiro pode
  // ter PII:
  "external_db_connection.created",
  "external_db_connection.updated",
  "external_db_connection.deleted",
  "external_db_connection.tested",
  "external_db_connection.read",
  // Campanhas (migration 0375). Toda mudança de ESTADO da campanha audita:
  "campaign.created",
  "campaign.prepared",
  "campaign.test_sent",
  "campaign.scheduled",
  "campaign.started",
  "campaign.paused",
  "campaign.resumed",
  "campaign.cancelled",
  "campaign.duplicated",
  // Rodada do cron que MEXEU em alguma campanha (enviou, pulou, concluiu,
  // promoveu agendada). Rodada vazia não audita — o critério do `CLAUDE.md`.
  "cron.campaign_worker",
  // Lista de exclusão da operação (migration 0376). Audita porque é decisão que
  // tira alguém de todo envio futuro — "quem tirou este número, e quando?" …
  "campaign.suppression_added",
  "campaign.suppression_removed",
  // Padrões de campanha da organização (janela de atribuição de resposta e o
  // ritmo que campanha nova herda).
  "campaign.settings_updated",

  // UM código para as recusas do OAuth, com `motivo` no metadata. Da partida
  // (`signInWithGoogle`):
  "auth.google_signin_failed",

  // O pedido de empresa nova numa instalação em `com_aprovacao`, e a decisão
  // do administrador da instalação.
  "registration.requested",
  "registration.approved",
  "registration.rejected",

  // O arquivo de som que a organização escolheu para a etapa que avisa e para
  // o pedido de pessoa — e a volta ao bipe do produto.
  "settings.notification_sound_updated",
  "settings.notification_sound_removed",
  // O interruptor do Jev (PATCH /api/v1/ai/jev). Ligar manda cada mensagem
  // recebida dos clientes, uma de cada vez e sem o histórico da conversa, para …
  "ai.jev.ligado",
  "ai.jev.desligado",
  "ai.jev.modo_alterado",
  // Uma tarefa do Jev mudou de estado (observando/decidindo/desligada) pelo
  // PATCH com `tarefa`; metadata.tarefa diz qual, e estado_anterior o de antes.
  "ai.jev.tarefa_alterada",
  "ai.jev.modo_roteador_alterado",
  // DE ONDE o Jev responde mudou (PATCH com `origem`): TypeSafe direto ou via
  // OpenRouter.
  "ai.jev.origem_alterada",
  // O pedido de descadastro é do cliente e o padrão é irreversível — mas a
  // regra W-02 do catálogo de negócio prevê o override:
  "contact.unblocked",

  // Ligar/desligar QUAL grupo de um número entra no CRM. O filtro do WhatsApp é
  // tudo-ou-nada por número (ligar o primeiro liga todos, desligar o último …
  "channel.group_enabled",
  "channel.group_disabled",
  // "Enviar vendas pelo canal da conversa" (doc 76, PR #1819): ligar faz o
  // valor da venda e o telefone do cliente saírem para o provedor do canal.
  "conversions.report_via_channel_updated",
  // "Deduzir a origem do site pelo horário do clique" (doc 259, PR #3906):
  // ligar faz a Origem passar a aceitar palpite, além de prova.
  "conversions.site_origin_by_click_time_updated",

  // CRM B2B fase 1 — companies / people / import (migration 0239)
  "companies.created",
  "companies.updated",
  "companies.deleted",
  "companies.enriched",
  "people.created",
  "people.deleted",
  "people.updated",
  "company_people.linked",
  "company_people.updated",
  "contacts.person_linked",
  "imports.companies_people",
  // A chave de Mapas da organização (0504, Agente de IA › Provedores): gravada ou
  // trocada, e removida. O metadata diz O QUE mudou — nunca a chave.
  "ai.maps_credential_saved",
  "ai.maps_credential_removed",

  // A assinatura do emissor (#2066, PR #2079): quem ligou ou desligou o nome de
  // quem fala nas mensagens ao cliente, e com que nome a IA passou a assinar.
  "settings.message_signature_updated",

  // A identidade da Página/WABA que a Meta exige no Purchase de clique-para-WhatsApp
  // (#2098): gravada pela tela de Conversões, em `organizations.settings.conversions`.
  "conversions.meta_identity_updated",

  // O operador baixou o histórico de UMA conversa em PDF (issue #1982):
  "conversation.exported",
  // Plano criado/editado e arquivado; plano atribuído ou trocado numa empresa
  // (`metadata.quando`: atribuido | imediato);
  "cobranca.plano_salvo",
  "cobranca.plano_arquivado",
  "cobranca.plano_trocado",
  "cobranca.prazo_concedido",
  "cobranca.isencao_definida",
  "cobranca.modulo_desligado",
  // Conexão e publicação da chave (metadata só com last4, NUNCA a chave);
  // checkout iniciado;
  "cobranca.provedor_conectado",
  "cobranca.modo_publicado",
  "cobranca.checkout_iniciado",
  "cobranca.estado_mudou",
  "cobranca.assinatura_cancelada",
  "cobranca.org_suspensa",
  "cobranca.org_reativada",
  "cobranca.rodada",
  "cobranca.regua_salva",
  // #2609, a conferência da releitura: o preço da assinatura NO PROVEDOR
  // divergiu do preço do PLANO gravado (metadata com os DOIS números, o plano e …
  "cobranca.preco_divergente",
  // O servidor MCP externo registrado pela instalação (#2147): gravado (ou
  // apagado, com `registrado:
  "org.mcp_externo_registrado",
  // Servidores MCP POR AGENTE (migration 9095). Cadastro, edição e remoção na
  // tela do agente (metadata:
  "agent.mcp_servidor_salvo",
  "agent.mcp_servidor_removido",
  "contact.mcp_acesso_autorizado",
  "contact.mcp_acesso_recusado",
  "contact.mcp_acesso_revogado",
  // #1639, fatia do login: o código colado em /admin/sistema virou tokens e foi
  // guardado cifrado.
  "ai.login_codex_conectado",
  // A conta da empresa foi desconectada pela própria tela de Credenciais.
  "ai.login_codex_desconectado",

  // Contato pessoal (spec 21): marcar e desmarcar, no padrão de
  // `contact.blocked` / `contact.unblocked`.
  "contact.marked_personal",
  "contact.unmarked_personal",

  // A trava de número novo (go-live) solta na atualização do número que o
  // controle de ritmo já considera formado (migration 0793, PR #2327, doc 109). …
  "channel.go_live_liberado_na_atualizacao",
  "channel.go_live_transicao_da_atualizacao",

  // O interruptor POR EMPRESA do passo `ai_decide` das automações (#2367):
  "settings.automation_ai_decide_updated",

  // Quem pode revelar o texto de uma mensagem apagada pelo contato (#4500):
  "settings.retained_text_profiles_updated",

  // A entrada automática no funil (#3603): o interruptor
  // `organizations.settings.entrada_automatica_no_funil.ativa` foi ligado ou …
  "settings.entrada_automatica_no_funil_updated",

  // Planos de tarefa (#1752): a lista `settings.task_plans` mudou pela rota
  // `settings/task-plans` — mesma família de `campaign.settings_updated`.
  "task_plans.settings_updated",

  // Fontes liberadas do banco externo (Spec 23): o administrador trocou o modo
  // (`all`/`list`) e a lista do que o assistente pode ler.
  "external_db_sources.updated",
  // Instâncias de receita do banco externo (Spec 25 R1): o administrador trocou a
  // lista de receitas da conexão (PUT .../recipes).
  "external_db_recipes.updated",
  // Pré-visualização de uma instância de receita (POST .../recipes/preview):
  "external_db_recipes.previewed",

  // Gestão de tenants pelo admin da plataforma (migration 0614).
  "organization.deleted",
  // O fecho da exclusão (Storage, logins, canais externos), gravado pela
  // aplicação depois do commit — `lib/tenants/exclusao.ts`.
  "organization.deletion_completed",
  // Leitura da lista de membros com e-mail de login (dado pessoal) de um tenant.
  "platform_admin.tenant_members_viewed",
  // O admin da plataforma corrigiu o e-mail de login de um membro (só hashes).
  "member.email_changed",

  // #2593: o TELEFONE de uma ficha SEM número foi GRAVADO na hora, sem decisão
  // humana, quando o agente ouviu o número na conversa — `proporDadoDoContato` …
  "contact.field_auto_applied",
  // O gestor mudou a carteira do cliente (põe/tira o dono) pela porta
  // dedicada `PATCH /contacts/[id]/carteira` (#2591) — a escrita é do servidor …
  "contact.carteira_changed",
  // A chave POR GRUPO "Permitir que a IA responda neste grupo" (#2729,
  // migration 0653).
  "channel.group_ai_enabled",
  "channel.group_ai_disabled",

  // #2593, item 1 do CR: um administrador ligou ou desligou a escrita
  // automática do telefone de ficha vazia (`organizations.settings.crm …
  "crm.telefone_de_ficha_vazia_alterado",
  "crm.nome_informado_alterado",
  // O admin ligou/desligou a SUGESTÃO de duplicado pelo nome (#4138).
  "crm.duplicados_por_nome_alterado",
  // O admin ligou/desligou o aviso das transferências para atendimento humano
  // (#3784) — o mesmo número e o mesmo teto diário do Aviso de caso.
  "crm.aviso_de_transferencia_alterado",
  // O admin da plataforma exportou o INVENTÁRIO das instalações em CSV (#2777).
  // É leitura, mas é leitura EM ESCALA DE PLATAFORMA:
  "platform.tenants_exported",
  // Marca permanente "sempre atendimento humano" (issue 2379): `ai_opt_out`
  // ligado na ficha do contato — a devolução (manual ou automática) não a desfaz.
  "contacts.always_human_marked",
  // A marca foi removida: só limpa `ai_opt_out`; a conversa segue com a trava
  // de handoff de quem a pôs.
  "contacts.always_human_unmarked",
  // B1 (spec 24): a prévia da abordagem de prospecção foi GRAVADA no candidato
  // (`data.previa`) para o tick reusar — deixou de ser somente leitura, logo …
  "prospecting.preview_saved",
  // B2 (spec 24): o PREPARO AUTOMÁTICO gerou prévias sozinho (tick, sem clique).
  "prospecting.previews_generated",
  // A tela de Contatos devolvendo a base em CSV/vCard (#2759) — portabilidade,
  // LGPD art. 18, V.
  "contacts.exported",
  // O operador carregou a imagem que a Resposta rápida passa a enviar junto
  // com o texto — `POST /message-templates/:id/midias` (#2526).
  "template.media_added",
  // O cron de lembrete de tarefa (#2529) avisou RESPONSÁVEIS nesta rodada —
  // só quando houve efeito, como manda a lei do §Audit log.
  "task.reminder_batch",
  // A pessoa gravou a própria preferência de lembrete de tarefa (os dois
  // interruptores, a antecedência e o opt-in de WhatsApp).
  "user.task_reminder_prefs_updated",
  // A pessoa gravou a própria lateral do Inbox (#3008): quais módulos aparecem
  // e em que ordem.
  "user.inbox_modules_updated",
  // "Sincronizar agenda do celular" (#2736): o gesto de IMPORTAR em bloco a
  // agenda do aparelho pareado — mesmo porquê do `contacts.imported` de planilha …
  "contacts.synced_from_phone",
  // O admin mudou o que os avisos do celular mostram com a tela bloqueada
  // (`settings.notificacoes`); metadata com o valor anterior e o novo.
  "notificacoes.tela_bloqueada_alterada",
  // Inscrição de push removida no servidor: desligar os alertas, sair, ou
  // "sair de todos os dispositivos" (metadata.escopo diz qual).
  "notification_prefs.push_subscription_removed",
  "agenda.service_block",
  "agenda.service_configure",
  "agenda.service_refresh",
  "agenda.service_resource",
  "agenda.service_unblock",
  // Reenvio de mensagem que falhou, na mesma linha (POST /api/v1/messages/{id}/retry).
  "message.retried",
  "conversions.meta_lead_birth_updated",
  // Participante ligado a / desligado de um negócio (`crm_lead_links` com
  // target_kind='contact', #3083).
  "lead.participant_added",
  "lead.participant_removed",
  // Anexos de negócios / leads (#2829): upload e remoção de arquivo em campo customizado
  "lead.attachment_uploaded",
  "lead.attachment_deleted",
  // A REMOÇÃO do destinatário dos avisos de caso (issue #3338) —
  // `DELETE /api/v1/ai/cases/alerta`.
  "ai.case_alert_settings_removed",
  "lgpd.atestado_emitido",
  // A cadência do lembrete de caso parado (migration 0766): ligado, intervalo e
  // teto, escolhidos na Central por quem administra.
  "ai.lembrete_de_caso_configurado",
  "cadencia.created", "cadencia.updated", "cadencia.deleted", "cadencia.activated", "cadencia.paused",
  "cadencia.lead_inscrito", "cadencia.lead_retirado", "cadencia.settings_updated", "cron.cadencia_worker",
  // Setores de atendimento (migration 0801): cadastro e vínculo atendente →
  // setor, feitos por manager+ na Equipe › Setores.
  "attendant.sector_created",
  "attendant.sector_updated",
  "attendant.sector_deleted",
  "attendant.sector_assigned",
  // Materiais do acervo (criar, enviar arquivo, editar, arquivar, reindexar).
  // O metadata leva só ids e contagens:
  "ai.knowledge_source_created",
  "ai.knowledge_source_updated",
  "ai.knowledge_source_archived",
  "ai.knowledge_source_reindexed",
  "ai_models.synced",
  "ai_models.sync_failed",
  // "Não são a mesma empresa" (Spec 31, PR A): o par de fichas sugerido pelo nome
  // saiu da lista para a organização toda.
  "contact.duplicate_dismissed",
  "agency.client_created",
  "agency.session_started",
  "agency.session_ended",
  // O admin mudou o limite em tokens acima do qual a tela Memória da IA avisa
  // que a memória pesa (`settings.memoria_da_ia`); metadata com o anterior e o novo.
  "ai.org_memory_weight_limit_updated",
  // Telefones extras da ficha (Spec 31, B2). Código próprio, e não
  // `contact.phone_added`, que é o evento de "a ficha vazia ganhou o principal" …
  "contact.extra_phone_added",
  "contact.extra_phone_updated",
  "contact.extra_phone_removed",
  "contact.primary_phone_changed",
  // Aviso escrito pelo admin da empresa e empurrado para a equipe (#1418). O
  // metadata leva só a janela de publicação; título e corpo ficam em `avisos`.
  "aviso.created",
  // A prospecção perguntou ao WhatsApp (`numeroTemConta` do canal) se os telefones de
  // uma campanha têm WhatsApp, e tirou da seleção quem não tem …
  "prospecting.whatsapp_checked",
  // O MOLDE DE IA da instalação trocado em `/admin/sistema`
  // (`platform_settings.molde_de_ia_org_id`, migration 9096) — mutação de …
  "platform.molde_de_ia_updated",
  // O EFEITO do molde: a empresa nova nasceu com as funções e o padrão de IA
  // do molde.
  "ai.molde_de_ia_aplicado",
  // #4023: a organização ligou/desligou a pesquisa de satisfação e, quando
  // ligada, mudou a janela ou o texto em `organizations.settings.satisfacao`. …
  "settings.satisfacao_alterada",
  // #4023: a resposta do cliente à pesquisa virou a NOTA do pedido.
  // `resource_id` = a conversa;
  "satisfacao.nota_recebida",
  // A CONTA Resend da organização (#3287): conectar e desconectar.
  "org.resend_account_connected",
  "org.resend_account_disconnected",
  // A ativação do módulo de Ouvidoria (#3611, migration 9040) — ligar a porta
  // que aceita manifestação confidencial, e desligá-la.
  "settings.ouvidoria_updated",
  // O link de pagamento do cliente final (#3509): registrar o link na conversa
  // (`POST /conversations/[id]/pagamentos`) e o aviso do provedor que marca …
  "pagamento.link_registrado",
  "pagamento.confirmado",
  // Reação enviada pelo inbox (#4194). Sem o emoji no metadata: a trilha guarda
  // o evento, não o conteúdo — mesma regra de message.edited/revoked.
  "message.reaction_sent",
  // Blueprint de FUNIS (#1995, fatia 2): o arquivo de configuração que sai e o
  // que entra.
  "pipeline.exported",
  "pipeline.imported",
  // A mudança de STATUS de uma manifestação (#3611, fatia 3). O metadata leva
  // `de`, `para`, `reabertura` e — só quando existe — o motivo da reabertura. …
  "ouvidoria.status_updated",
  // Doc 301 = B: alguém disparou pela Central o que a automação segurou porque
  // a IA mexeu no modo assistido. Metadata leva só ids e os tipos de ação.
  "automation.held_actions_dispatched",
  // Mensagem de texto agendada na conversa (#3118, primeira parte — envio único).
  // `dispatched` é o cron entregando ao envio, não "enviada":
  "scheduled_message.created",
  "scheduled_message.updated",
  "scheduled_message.cancelled",
  "scheduled_message.dispatched",
  "scheduled_message.failed",
  // Desfazer o vínculo pessoa ↔ empresa pela tela (issue #3198). O metadata
  // leva só os dois ids da junção.
  "company_people.unlinked",
  // O roteador de intenções acompanhando a troca de número (#4340). Metadata
  // leva `de` e `para` (ids de `channel_sessions`) e o nome do roteador;
  "ai.router_channel_moved",
  // Tabela de valores de negociação (#4612): criar a tabela e importar a
  // planilha que o agente vai usar para negociar preço.
  "tabela_de_valores.criada",
  "tabela_de_valores.importada",
] as const;

/** Um código de auditoria. Derivado de `AUDIT_ACTIONS` — não redigite a lista. */
export type AuditAction = (typeof AUDIT_ACTIONS)[number];
