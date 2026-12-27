
export const AUDIT_ACTIONS = [
  "cold_call.result",
  "cold_call.script_updated",
  "settings.calendar_presentation_updated",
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
  "contact.birthday_emitted",

  "lead.pipeline_date_emitted",


  "lead.time_trigger_emitted",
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


  "ai.pause_not_saved",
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

  "ai.voice_settings_updated",

  "ai.guardrail_layer_changed",
  "ai_agent.run_started",
  "ai_agent.run_completed",
  "ai_agent.run_failed",
  "channel.connected",
  "prospecting.changed",


  "prospecting.approach_sent",

  "prospecting.search_completed",
  "prospecting.site_enriched",


  "prospecting.settings_updated",


  "prospecting.exported",


  "prospecting.exit_offered",


  "prospecting.exit_offer_withdrawn",
  "channel.pairing_code_requested",
  "channel.social_configured",
  "channel.social_disconnected",
  "channel.social_disconnected",


  "channel.social_webhook_resynchronized",
  "channel.ai_access_updated",
  "channel.archive_updated",


  "channel.history_preview",
  "channel.history_import_started",
  "channel.history_import_cancelled",
  "channel.history_import_resumed",
  "channel.history_import_completed",
  "channel.history_import_failed",
  "channel.history_analysis_started",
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
  "catalog.presentation_changed",
  "catalog.capacity_changed",


  "metrics.friction_thresholds_changed",


  "request.next_step_set",
  "request.closed",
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

  "followup.scripts_expired",
  "followup_enrollment.created",
  "followup_enrollment.cancelled",


  "followup_enrollment.paused",
  "followup_enrollment.resumed",
  "followup_enrollment.snoozed",
  "followup_enrollment.step_skipped",
  "followup_enrollment.deal_selected",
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
  "platform_branding.updated",
  "platform.signup_mode_updated",


  "platform.config_changed",
  "platform.config_reset",


  "platform.behavior_updated",


  "platform.module_updated",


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


  "utm_capture.updated",


  "ad_insights_connection.deleted",
  "org.branding_updated",


  "org.art15_updated",



  "onboarding.board_configured",
  "onboarding.board_skipped",

  "onboarding.agent_tested",
  "onboarding.agent_test_skipped",
  "security.mfa_required",
  "security.mfa_waived",
  "security.mfa_disabled",


  "auth.signup_provision_rejected",



  "ai.budget_limit_changed",
  "ai.budget_enforcement_armed",
  "ai.budget_enforcement_disarmed",
  "contact.deleted",



  "retention.sweep_run",


  "calendar.google.connection_started",
  "calendar.google.connection_failed",
  "calendar.google.connection_completed",
  "calendar.google.disconnected",


  "calendar.appointment_type_created",
  "calendar.appointment_type_updated",
  "calendar.appointment_type_disabled",


  "calendar.appointment_type_reactivated",


  "calendar.team_edit_permission_changed",


  "calendar.waitlist_configured",
  "calendar.waitlist_joined",
  "calendar.waitlist_offer_answered",
  "calendar.waitlist_offer_expired",


  "calendar.meet_open_access_changed",


  "calendar.whatsapp_notice_sent",
  "calendar.whatsapp_notice_failed",
  "calendar.whatsapp_notice_configured",
  "calendar.whatsapp_notice_test",


  "calendar.reminder_sent",


  "calendar.day_blocked",
  "calendar.day_opened",
  "calendar.block_removed",

  "ai.stalled_case_reminded",
  "calendar.pending_appointment_expired",

  "finance.catalog_created",
  "finance.catalog_updated",
  "finance.catalog_deactivated",
  "tab.opened",
  "tab.updated",
  "tab.cancelled",
  "tab.item_added",
  "tab.item_removed",
  "tab.finalized",
  "tab.reversed",
  "finance.entry_created",
  "finance.entry_paid",
  "finance.entry_removed",


  "fees.contract_created",
  "fees.installment_created",
  "fees.installment_paid",
  "loyalty.point_awarded",
  "loyalty.point_redeemed",
  "finance.recurrence_generated",
  "tab.invoiced_in_batch",


  "calendar.google.renewal_run",


  "calendar.google.sync_run",
  "calendar.google_selection_updated",
  "calendar.google_catalog_updated",
  "calendar.meet_action_requested",
  "calendar.google_resolution_requested",



  "calendar.appointment_created",
  "calendar.appointment_outcome_recorded",
  "calendar.appointment_updated",
  "calendar.confirmation_sweep_run",
  "calendar.settings_updated",
  "calendar.address_saved",
  "calendar.appointment_rescheduled",
  "calendar.appointment_cancelled",


  "clock.tick_run",



  "org.operational_data_deleted",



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



  "crm_goal.created",
  "crm_goal.updated",



  "proposal.drafted",
  "proposal.edited",
  "proposal.assistant_applied",
  "proposal.sent",
  "proposal.revised",

  "proposal.document_edited",
  "proposal.document_field_filled",


  "proposal.template_confirmed",
  "proposal.discarded",
  "proposal.accepted",
  "proposal.rejected",

  "proposal.expired_batch",

  "proposal.promise_not_created_batch",
  "proposal.acceptance_rate_batch",


  "proposal.recovered_from_stuck",


  "proposal.whatsapp_notice_sent",
  "proposal.whatsapp_notice_failed",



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


  "module.installed",


  "crm.customer_by_appointment_changed",


  "crm.customer_by_sale_changed",


  "crm.internal_tags_changed",


  "crm.team_tags_changed",


  "tag_vocabulary.changed",


  "lead.moved_to_pipeline",

  "ai.case_chat_asked",

  "ai.case_alert_sent",
  "ai.case_alert_failed",
  "ai.case_alert_settings_changed",

  "ai.case_alert_test_sent",

  "ai.stalled_handoff_reminded",


  "ai.credential_updated",


  "channel.silent_channel_watcher_run",

  "ai.agentless_followup_reconciled",


  "ai.style_adjustment_changed",

  "tenant.created_by_provisioning",

  "tenant.provisioning_completed",

  "pipeline.unarchived",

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


  "ai.jev.enabled",
  "ai.jev.disabled",
  "ai.jev.mode_changed",


  "ai.jev.task_changed",
  "ai.jev.router_mode_changed",


  "ai.jev.source_changed",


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
  "ai.maps_credential_saved",
  "ai.maps_credential_removed",



  "settings.message_signature_updated",



  "conversions.meta_identity_updated",


  "conversation.exported",


  "billing.plan_saved",
  "billing.plan_archived",
  "billing.plan_changed",
  "billing.grace_period_granted",
  "billing.exemption_set",
  "billing.module_disabled",
  // checkout iniciado;
  "billing.provider_connected",
  "billing.mode_published",
  "billing.checkout_started",
  "billing.state_changed",
  "billing.subscription_cancelled",
  "billing.org_suspended",
  "billing.org_reactivated",
  "billing.round",
  "billing.dunning_schedule_saved",


  "billing.price_mismatch",


  "org.external_mcp_registered",


  "agent.mcp_server_saved",
  "agent.mcp_server_removed",
  "contact.mcp_access_granted",
  "contact.mcp_access_denied",
  "contact.mcp_access_revoked",


  "ai.codex_login_connected",

  "ai.codex_login_disconnected",



  "contact.marked_personal",
  "contact.unmarked_personal",



  "channel.go_live_allowed_on_update",
  "channel.go_live_update_transition",


  "settings.automation_ai_decide_updated",


  "settings.retained_text_profiles_updated",



  "settings.automatic_pipeline_entry_updated",



  "task_plans.settings_updated",



  "external_db_sources.updated",


  "external_db_recipes.updated",

  "external_db_recipes.previewed",


  "organization.deleted",


  "organization.deletion_completed",

  "platform_admin.tenant_members_viewed",
  "member.email_changed",



  "contact.field_auto_applied",


  "contact.portfolio_changed",


  "channel.group_ai_enabled",
  "channel.group_ai_disabled",



  "crm.empty_record_phone_changed",
  "crm.provided_name_changed",

  "crm.duplicates_by_name_changed",


  "crm.transfer_notice_changed",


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


  "notifications.lock_screen_changed",


  "notification_prefs.push_subscription_removed",
  "calendar.service_block",
  "calendar.service_configure",
  "calendar.service_refresh",
  "calendar.service_resource",
  "calendar.service_unblock",

  "message.retried",
  "conversions.meta_lead_birth_updated",


  "lead.participant_added",
  "lead.participant_removed",

  "lead.attachment_uploaded",
  "lead.attachment_deleted",


  "ai.case_alert_settings_removed",
  "lgpd.certificate_issued",


  "ai.case_reminder_configured",
  "cadence.created", "cadence.updated", "cadence.deleted", "cadence.activated", "cadence.paused",
  "cadence.lead_enrolled", "cadence.lead_unenrolled", "cadence.settings_updated", "cron.cadence_worker",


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


  "notice.created",


  "prospecting.whatsapp_checked",


  "platform.ai_template_updated",


  "ai.ai_template_applied",


  "settings.satisfaction_changed",


  "satisfaction.rating_received",

  "org.resend_account_connected",
  "org.resend_account_disconnected",


  "settings.ombudsman_updated",


  "payment.link_registered",
  "payment.confirmed",


  "message.reaction_sent",


  "pipeline.exported",
  "pipeline.imported",


  "ombudsman.status_updated",


  "automation.held_actions_dispatched",


  "scheduled_message.created",
  "scheduled_message.updated",
  "scheduled_message.cancelled",
  "scheduled_message.dispatched",
  "scheduled_message.failed",


  "company_people.unlinked",


  "ai.router_channel_moved",


  "price_table.created",
  "price_table.imported",
] as const;


export type AuditAction = (typeof AUDIT_ACTIONS)[number];
