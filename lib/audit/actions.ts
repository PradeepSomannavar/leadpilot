
export const AUDIT_ACTIONS = [
  "cold_call.result",
  "cold_call.script_updated",
  "settings.agenda_presentation_updated",
  "ad_tracking_link.saved",
  "auth.login_success",
  "auth.login_failed",

  "auth.login_rate_limited",
  "auth.logout",
  "auth.mfa_enrolled",
  "auth.mfa_success",
  "auth.mfa_failed",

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


  "lead.imported",
  "contact.created",
  "contact.updated",


  "contact.address_book_name_filled",
  "contacts.imported",
  "contact.anonymized",
  "contact.merge_pending",
  "contact.merged",
  "contact.aniversario_emitido",

  "lead.data_do_funil_emitida",


  "lead.gatilho_de_tempo_emitido",
  "lgpd.anonymize_executed",

  "lgpd.anonymize_catchup",
  "member.invited",


  "member.created",


  "member.create_refused",
  "team.interface_changed",

  "org.interface_changed",
  "member.accepted",
  "member.role_changed",
  "member.revoked",

  "member.reactivated",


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

  "conversation.ai_agent_transferred",
  "conversation.released",
  "conversation.closed",


  "conversation.archived",


  "conversation.ai_paused",


  "conversation.ai_with_owner_enabled",
  "conversation.ai_with_owner_disabled",
  "conversation.tags_changed",


  "conversation.sector_changed",


  "conversation.invited",
  "conversation.participant_removed",
  "contact.tags_changed",

  "contact.field_proposed",
  "contact.field_confirmed",
  "contact.field_rejected",


  "lead.field_proposed",
  "lead.field_confirmed",
  "lead.field_rejected",
  "lead.tags_changed",
  "message.sent",
  "message.received",
  "message.edited",
  "message.revoked",


  "message.revoked_in_channel",
  "message.hidden_in_crm",
  "message.restored_in_crm",


  "message.retained_text_revealed",
  "message.retained_text_denied",
  "message.retained_text_unavailable",


  "message.recover_stuck_run",


  "voice.recover_stuck_run",


  "media.deferred_reading_run",
  "contact.blocked",
  "phone_number.created",
  "phone_number.updated",
  "ai.handoff_triggered",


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

  "ai.purpose_binding_updated",
  "ai.org_default_updated",

  "ai.voz_settings_updated",

  "ai.guardrail_layer_changed",
  "ai_agent.run_started",
  "ai_agent.run_completed",
  "ai_agent.run_failed",
  "channel.connected",
  "prospecting.changed",


  "prospecting.approach_sent",

  "prospecting.search_completed",
  // O ENRIQUECIMENTO que RODOU (spec 24). Só quando ≥1 candidato ganhou
  // `data.site` na rodada; metadata conta por classe, sem PII e sem URL.
  "prospecting.site_enriched",


  "prospecting.settings_updated",


  "prospecting.exported",


  "prospecting.exit_offered",


  "prospecting.exit_offer_withdrawn",
  "channel.pairing_code_requested",
  "channel.social_configured",
  "channel.social_disconnected",
  "channel.social_desvinculado",


  "channel.social_webhook_ressincronizado",
  "channel.ai_access_updated",
  "channel.acervo_updated",


  "channel.historico_previa",
  "channel.historico_import_started",
  "channel.historico_import_cancelled",
  "channel.historico_import_resumed",
  "channel.historico_import_completed",
  "channel.historico_import_failed",
  "channel.historico_analysis_started",
  "channel.reconnected",


  "channel.deleted",
  "channel.archived",


  "channel.reactivated",


  "channel.disabled",
  "channel.enabled",


  "channel.renamed",


  "channel.schedule_created",
  "channel.schedule_updated",
  "channel.schedule_cancelled",


  "voice.session_prepared",
  "voice.session_pair_started",


  "voice.call_started",
  "voice.call_accepted",
  "voice.call_rejected",
  "voice.call_ended",


  "voice.call_media_attached",
  "authz.denied",
  "team.role_changed",
  "leads.bulk_assigned",
  "attendant.availability_changed",
  "routing.config_changed",
  "proposals.config_changed",
  "catalogo.apresentacao_changed",
  "catalogo.capacidade_changed",


  "metrics.atrito_regua_changed",


  "demanda.proximo_passo_definido",
  "demanda.encerrada",
  "routing.worker_run",
  "attendant.heartbeat_swept",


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


  "ai.skill_saved",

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

  "followup.roteiros_expirados",
  "followup_enrollment.created",
  "followup_enrollment.cancelled",


  "followup_enrollment.paused",
  "followup_enrollment.resumed",
  "followup_enrollment.snoozed",
  "followup_enrollment.step_skipped",
  "followup_enrollment.negocio_escolhido",
  "template.created",
  "template.updated",
  "template.deleted",

  "template.reordered",


  "template.exported",
  "template.imported",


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


  "auth.password_change_completed",
  "auth.password_change_failed",
  "tenant.created_by_signup",
  "tenant.created_by_recovery",
  "conversation.snoozed",
  "conversation.snooze_cancelled",
  "conversation.snooze_watcher_run",


  "conversation.handoff_auto_return_run",


  "conversation.returned_to_routing_queue",
  "conversation.routing_return_run",
  "conversation.note_added",
  "conversation.note_deleted",


  "conversation.draft_created",
  "conversation.draft_used",
  "ai.case_replied",


  "ai.case_noted_by_agent",
  "ai.case_closed_by_agent",


  "ai.case_closed_without_reply",
  "pipeline.agent_mapping_updated",
  "pipeline.stage_created",
  "pipeline.stage_updated",
  "pipeline.stage_archived",
  "pipeline.created",
  "pipeline.updated",
  "pipeline.archived",


  "pipeline.deleted",
  "system.update_requested",
  "system.update_finished",


  "followup.scheduled",
  "followup.cancelled",
  "lead.reactivation_proposed",
  // A marca da INSTALAÇÃO (nome, logo, cor, selo) trocada em `platform_branding`
  // — mutação de plataforma, não de tenant, e por isso sem `organization_id`. …
  "platform_branding.updated",
  // A política de cadastro da INSTALAÇÃO trocada em `platform_settings`
  // (migration 0233) — mutação de plataforma, sem `organization_id`.
  "platform.signup_mode_updated",


  "platform.config_changed",
  "platform.config_reset",


  "platform.comportamento_updated",


  "platform.modulo_updated",


  "platform.internal_destinations_updated",
  "platform_google_oauth.updated",
  "platform_smtp_settings.updated",


  "platform_meta_app.updated",
  "platform_meta_app.verify_token_rotated",

  "ad_platform_connection.updated",
  "ad_conversion.retry_requested",


  "google_ads_conversion_rules.updated",
  "google_ads_conversion_action.created",

  "meta_ads_conversion_rules.updated",


  "ad_insights_connection.updated",


  "captura_de_utm.updated",


  "ad_insights_connection.deleted",
  // A marca da ORGANIZAÇÃO (nome + cor) trocada em `organizations.settings.branding`
  // — mutação de TENANT, e por isso COM `organization_id` e com `resource_id` = …
  "org.branding_updated",


  "org.art15_updated",



  "onboarding.quadro_montado",
  "onboarding.quadro_pulado",

  "onboarding.agente_testado",
  "onboarding.agente_teste_pulado",
  "security.mfa_exigida",
  "security.mfa_dispensada",
  "security.mfa_desativada",


  "auth.signup_provision_recusado",



  "ai.budget_limit_changed",
  "ai.budget_enforcement_armed",
  "ai.budget_enforcement_disarmed",
  "contact.deleted",



  "retention.sweep_run",


  "agenda.google.conexao_iniciada",
  "agenda.google.conexao_falhou",
  "agenda.google.conexao_concluida",
  "agenda.google.conexao_desconectada",


  "agenda.tipo_criado",
  "agenda.tipo_alterado",
  "agenda.tipo_desativado",


  "agenda.tipo_reativado",


  "agenda.colegas_podem_mexer_alterado",


  "agenda.lista_de_espera_configurada",
  "agenda.lista_de_espera_inscrito",
  "agenda.lista_de_espera_respondida",
  "agenda.encaixe_vencido",


  "agenda.meet_acesso_aberto_alterado",


  "agenda.aviso_whatsapp_enviado",
  "agenda.aviso_whatsapp_falhou",
  "agenda.aviso_whatsapp_configurado",
  "agenda.aviso_whatsapp_teste",


  "agenda.lembrete_enviado",


  "agenda.dia_bloqueado",
  "agenda.dia_aberto",
  "agenda.bloqueio_removido",

  "ai.caso_parado_cobrado",
  // Um pedido não confirmado soltou o horário que estava segurando.
  "agenda.pendente_expirado",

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


  "honorarios.contrato_criado",
  "honorarios.parcela_criada",
  "honorarios.parcela_paga",
  "fidelidade.ponto_dado",
  "fidelidade.ponto_resgatado",
  "financeiro.recorrencia_gerada",
  "comanda.faturada_em_lote",


  "agenda.google.renovacao_executada",


  "agenda.google.sync_executado",
  "agenda.google_selection_updated",
  "agenda.google_catalog_updated",
  "agenda.meet_action_requested",
  "agenda.google_resolution_requested",



  "agenda.appointment_created",
  "agenda.appointment_outcome_recorded",
  "agenda.appointment_updated",
  "agenda.confirmation_sweep_run",
  "agenda.settings_updated",
  "agenda.endereco_salvo",
  "agenda.appointment_rescheduled",
  "agenda.appointment_cancelled",


  "relogio.tick_run",



  "org.dados_operacionais_apagados",



  "catalog_product.created",
  "catalog_product.updated",
  "catalog_product.deleted",
  "catalog_product.imported",

  "catalog_product.photo_added",
  "catalog_product.photos_updated",

  "catalog_product.ai_presentation_updated",
  "catalog_product.ai_presentation_audio_uploaded",
  "catalog_product.ai_presentation_audio_removed",

  "catalog_products.synced_from_feed",



  "crm_task.created",
  "crm_task.updated",
  "crm_task.deleted",



  "crm_meta.created",
  "crm_meta.updated",



  "proposal.drafted",
  "proposal.edited",
  "proposal.assistant_applied",
  "proposal.sent",
  "proposal.revised",

  "proposal.documento_editado",
  // Campo do documento preenchido pela tela — grava no briefing; o metadata
  // leva só o CAMINHO, nunca o valor digitado.
  "proposal.documento_campo_preenchido",


  "proposal.modelo_confirmado",
  "proposal.discarded",
  "proposal.aceita",
  "proposal.recusada",

  "proposal.expired_batch",

  "proposal.promise_not_created_batch",
  "proposal.acceptance_rate_batch",


  "proposal.recovered_from_stuck",


  "proposal.aviso_whatsapp_enviado",
  "proposal.aviso_whatsapp_falhou",



  "proposal_template.saved",
  "proposal_template.deactivated",
  "proposal_template.imported",

  "organization.switched",

  "call.created",
  "voip_trunk.created",
  "voip_trunk.updated",



  "voice.opt_in_changed",
  "voice.session_unpaired",



  "contact.delete_blocked",

  "platform_admin.tenant_agents_viewed",


  "proposal_template.hidden",
  "proposal_template.shown",
  "extension.catalog_admitted",
  "extension.installed",
  "extension.install_failed",
  "extension.configured",
  "extension.deactivated",
  "extension.preparation_cancelled",


  "extension.updated",
  "extension.update_failed",
  "extension.reverted",
  "extension.removed",


  "extension.deactivated_by_removal",


  "modulo.instalado",


  "crm.cliente_pela_agenda_alterado",


  "crm.cliente_pela_venda_alterado",


  "crm.tags_internas_alteradas",


  "crm.tags_da_equipe_alteradas",


  "tag_vocabulary.changed",


  "lead.moved_to_pipeline",

  "ai.case_chat_asked",

  "ai.case_alert_sent",
  "ai.case_alert_failed",
  "ai.case_alert_settings_changed",

  "ai.case_alert_test_sent",

  "ai.passagem_parada_cobrada",


  "ai.credential_updated",


  "channel.canal_mudo_watcher_run",

  "ai.followup_sem_agente_reconciliado",


  "ai.style_adjustment_changed",

  "tenant.created_by_provisioning",

  "tenant.provisioning_completed",

  "pipeline.unarchived",

  // O banco de dados externo do agente (migration 0372). Dado de terceiro pode
  // ter PII:
  "external_db_connection.created",
  "external_db_connection.updated",
  "external_db_connection.deleted",
  "external_db_connection.tested",
  "external_db_connection.read",

  "campaign.created",
  "campaign.prepared",
  "campaign.test_sent",
  "campaign.scheduled",
  "campaign.started",
  "campaign.paused",
  "campaign.resumed",
  "campaign.cancelled",
  "campaign.duplicated",


  "cron.campaign_worker",


  "campaign.suppression_added",
  "campaign.suppression_removed",


  "campaign.settings_updated",



  "auth.google_signin_failed",



  "registration.requested",
  "registration.approved",
  "registration.rejected",



  "settings.notification_sound_updated",
  "settings.notification_sound_removed",


  "ai.jev.ligado",
  "ai.jev.desligado",
  "ai.jev.modo_alterado",


  "ai.jev.tarefa_alterada",
  "ai.jev.modo_roteador_alterado",


  "ai.jev.origem_alterada",


  "contact.unblocked",



  "channel.group_enabled",
  "channel.group_disabled",


  "conversions.report_via_channel_updated",


  "conversions.site_origin_by_click_time_updated",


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



  "settings.message_signature_updated",



  "conversions.meta_identity_updated",


  "conversation.exported",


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


  "cobranca.preco_divergente",


  "org.mcp_externo_registrado",


  "agent.mcp_servidor_salvo",
  "agent.mcp_servidor_removido",
  "contact.mcp_acesso_autorizado",
  "contact.mcp_acesso_recusado",
  "contact.mcp_acesso_revogado",


  "ai.login_codex_conectado",

  "ai.login_codex_desconectado",



  "contact.marked_personal",
  "contact.unmarked_personal",



  "channel.go_live_liberado_na_atualizacao",
  "channel.go_live_transicao_da_atualizacao",


  "settings.automation_ai_decide_updated",


  "settings.retained_text_profiles_updated",



  "settings.entrada_automatica_no_funil_updated",



  "task_plans.settings_updated",



  "external_db_sources.updated",


  "external_db_recipes.updated",

  "external_db_recipes.previewed",


  "organization.deleted",


  "organization.deletion_completed",

  "platform_admin.tenant_members_viewed",
  // O admin da plataforma corrigiu o e-mail de login de um membro (só hashes).
  "member.email_changed",



  "contact.field_auto_applied",


  "contact.carteira_changed",


  "channel.group_ai_enabled",
  "channel.group_ai_disabled",



  "crm.telefone_de_ficha_vazia_alterado",
  "crm.nome_informado_alterado",

  "crm.duplicados_por_nome_alterado",


  "crm.aviso_de_transferencia_alterado",


  "platform.tenants_exported",


  "contacts.always_human_marked",


  "contacts.always_human_unmarked",


  "prospecting.preview_saved",

  "prospecting.previews_generated",


  "contacts.exported",


  "template.media_added",


  "task.reminder_batch",


  "user.task_reminder_prefs_updated",


  "user.inbox_modules_updated",


  "contacts.synced_from_phone",


  "notificacoes.tela_bloqueada_alterada",


  "notification_prefs.push_subscription_removed",
  "agenda.service_block",
  "agenda.service_configure",
  "agenda.service_refresh",
  "agenda.service_resource",
  "agenda.service_unblock",

  "message.retried",
  "conversions.meta_lead_birth_updated",


  "lead.participant_added",
  "lead.participant_removed",

  "lead.attachment_uploaded",
  "lead.attachment_deleted",


  "ai.case_alert_settings_removed",
  "lgpd.atestado_emitido",


  "ai.lembrete_de_caso_configurado",
  "cadencia.created", "cadencia.updated", "cadencia.deleted", "cadencia.activated", "cadencia.paused",
  "cadencia.lead_inscrito", "cadencia.lead_retirado", "cadencia.settings_updated", "cron.cadencia_worker",


  "attendant.sector_created",
  "attendant.sector_updated",
  "attendant.sector_deleted",
  "attendant.sector_assigned",


  "ai.knowledge_source_created",
  "ai.knowledge_source_updated",
  "ai.knowledge_source_archived",
  "ai.knowledge_source_reindexed",
  "ai_models.synced",
  "ai_models.sync_failed",


  "contact.duplicate_dismissed",
  "agency.client_created",
  "agency.session_started",
  "agency.session_ended",


  "ai.org_memory_weight_limit_updated",


  "contact.extra_phone_added",
  "contact.extra_phone_updated",
  "contact.extra_phone_removed",
  "contact.primary_phone_changed",


  "aviso.created",


  "prospecting.whatsapp_checked",


  "platform.molde_de_ia_updated",


  "ai.molde_de_ia_aplicado",


  "settings.satisfacao_alterada",


  "satisfacao.nota_recebida",

  "org.resend_account_connected",
  "org.resend_account_disconnected",


  "settings.ouvidoria_updated",


  "pagamento.link_registrado",
  "pagamento.confirmado",


  "message.reaction_sent",


  "pipeline.exported",
  "pipeline.imported",


  "ouvidoria.status_updated",


  "automation.held_actions_dispatched",


  "scheduled_message.created",
  "scheduled_message.updated",
  "scheduled_message.cancelled",
  "scheduled_message.dispatched",
  "scheduled_message.failed",


  "company_people.unlinked",


  "ai.router_channel_moved",


  "tabela_de_valores.criada",
  "tabela_de_valores.importada",
] as const;


export type AuditAction = (typeof AUDIT_ACTIONS)[number];
