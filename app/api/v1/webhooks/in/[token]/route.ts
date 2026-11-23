/** POST /api/v1/webhooks/in/[token] — public lead capture. */
import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

import type { SupabaseClient } from "@supabase/supabase-js";

import { comIdDaRequisicao, fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { createLeadHandler, moveLeadHandler, updateLeadHandler } from "@/app/api/v1/leads/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import { estamparAtribuicaoDoContato } from "@/lib/leads/atribuicao-de-anuncio";
import { classificarLeadInicial, type ResultadoClassificacaoInicial } from "@/lib/leads/classificacao-inicial";
import type { CreateLeadInput } from "@/lib/schemas";
import { mapInboundPayload, extrairAtribuicaoDoInbound, verifyInboundSignature, type FieldMap } from "@/lib/webhooks/inbound";
import { HEADER_ASSINATURA_DE_ENTRADA } from "@/lib/webhooks/assinatura";
import { encontrarContatoPorTelefoneComNome } from "@/lib/channels/contato-por-telefone";
import {
  buildContactConsentGrant,
  buildContactConsentDenial,
  isRespondiPayload,
  mapRespondiPayload,
  respondiLeadTitle,
  type RespondiMapped,
} from "@/lib/webhooks/respondi";
import {
  isRdStationPayload,
  mapRdStationPayload,
  type RdStationMapped,
} from "@/lib/webhooks/rdstation";
import { isElementorPayload, mapElementorPayload, type ElementorMapped } from "@/lib/webhooks/elementor";
import {
  motivoDaRecusaDaCriacao,
  origemDaPagina,
  registrarCaptacao,
  type MotivoDaRecusa,
} from "@/lib/webhooks/captacao";
import { ipDoClienteParaInet } from "@/lib/http/ip-do-cliente";
import { decryptWebhookSecret } from "@/lib/webhooks/secrets";
import { cardAbertoQueACaptacaoReusa } from "@/lib/automation/captacao-reusa-card-aberto";
import { ApiError } from "@/lib/api/types";
import { autorizarCaptacaoParaIA, camposDaCaptacao } from "@/lib/ai/elegibilidade/formulario";
import { autorizarContatoParaIA } from "@/lib/ai/elegibilidade/autorizacao";
import { kickLocalPipeline } from "@/lib/dev/kick-local-pipeline";
import {
  normalizarCamposNumericos,
  webhookFormFieldsSchema,
} from "@/lib/webhooks/formulario";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface RouteCtx {
  params: Promise<{ token: string }>;
}

const RATE_LIMIT_PER_MIN = 60;

// ponytail: mirrors the default phone aliases in lib/webhooks/inbound.ts —
// duplicated (not exported there) only so the route can flag a phone-looking …
const PHONE_ALIASES_FOR_LOGGING = ["phone", "telefone", "whatsapp", "celular", "phone_number", "tel"];

function findRawPhoneIfUnnormalized(payload: Record<string, unknown>, fieldMap: FieldMap): string | null {
  const aliases = [...(fieldMap.phone ?? []), ...PHONE_ALIASES_FOR_LOGGING];
  const lowered = new Map(Object.keys(payload).map((k) => [k.toLowerCase(), k]));
  for (const alias of aliases) {
    const key = lowered.get(alias.toLowerCase());
    if (key !== undefined) {
      const v = payload[key];
      if (typeof v === "string" && v.trim()) return v.trim();
    }
  }
  return null;
}

/** What an ALREADY SAVED lead has different from what this submission brought (#2316). */
function changedFields(
  current: Record<string, unknown>,
  incoming: Record<string, unknown>,
): Record<string, unknown> {
  const changed: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(incoming)) {
    if (String(current[key] ?? "") !== String(value)) changed[key] = value;
  }
  return changed;
}

/** The stage this submission ASKED FOR (#2316), resolved in the lead's OWN pipeline. */
async function targetStageForSubmission(
  admin: SupabaseClient,
  organizationId: string,
  pipelineId: string,
  currentStageId: string | null,
  requested: string | null,
): Promise<string | null> {
  if (!requested || !pipelineId) return null;
  const { data, error } = await admin
    .from("crm_stages")
    .select("id, name, position")
    .eq("organization_id", organizationId)
    .eq("pipeline_id", pipelineId)
    .order("position", { ascending: true });
  if (error) {
    // Opening the card must not die because of a stage field: the rest of the
    // submission keeps being applied and the refusal stays in the log.
    logger.error("[webhooks.in] não foi possível ler as etapas do funil do lead", {
      pipelineId,
      errorCode: error.code,
      errorMessage: error.message,
    });
    return null;
  }
  const stages = (data ?? []) as Array<{ id: string; name: string | null; position: number | null }>;
  const target =
    stages.find((e) => e.id === requested) ??
    stages.find((e) => (e.name ?? "").trim().toLowerCase() === requested.trim().toLowerCase());
  if (!target) {
    logger.warn("[webhooks.in] etapa pedida no envio não existe no funil do lead", {
      pipelineId,
      etapa: requested,
    });
    return null;
  }
  const currentIndex = stages.findIndex((e) => e.id === currentStageId);
  const targetIndex = stages.findIndex((e) => e.id === target.id);
  if (currentIndex < 0 || targetIndex <= currentIndex) return null;
  return target.id;
}

export async function POST(req: NextRequest, ctx: RouteCtx): Promise<NextResponse> {
  const requestId = randomUUID();
  const { token } = await ctx.params;
  if (!token || token.length < 8) {
    return fail("not_found", "unknown webhook token", 404, { requestId });
  }

  const rl = await checkRateLimit(`webhook_in:${token}`, RATE_LIMIT_PER_MIN, 60);
  if (!rl.allowed) {
    return fail("rate_limited", "Too many requests.", 429, {
      requestId,
      headers: { "Retry-After": "60" },
    });
  }

  const admin = createAdminClient();
  const { data: source, error: srcErr } = await admin
    .from("webhook_sources")
    .select("id, name, organization_id, secret_encrypted, default_pipeline_id, default_stage_id, field_map, form_fields, redirect_to, is_active, authorize_ai_on_capture, update_existing_lead_on_capture, reuse_open_lead_on_capture")
    .eq("path_token", token)
    .maybeSingle();
  if (srcErr) return fail("internal_error", srcErr.message, 500, { requestId });
  if (!source || !source.is_active) {
    return fail("not_found", "unknown webhook token", 404, { requestId });
  }

  const rawBody = await req.text();
  const contentType = req.headers.get("content-type") ?? "";
  const isForm = contentType.includes("application/x-www-form-urlencoded");
  let payload: Record<string, unknown>;
  if (isForm) {
    payload = Object.fromEntries(new URLSearchParams(rawBody));
  } else {
    try {
      payload = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {};
    } catch {
      return fail("invalid_request", "invalid_json", 400, { requestId });
    }
  }

  // THE ORIGIN, read once and used in every outcome below — including the
  // ones that refuse.
  const captureOrigin = {
    remoteIp: ipDoClienteParaInet(req.headers),
    userAgent: req.headers.get("user-agent"),
    origin: origemDaPagina(req.headers),
    requestId,
  };
  const captureSource = {
    organizationId: source.organization_id as string,
    webhookSourceId: source.id as string,
    sourceName: (source.name as string) ?? "Unnamed source",
  };

  const sigHeader = req.headers.get(HEADER_ASSINATURA_DE_ENTRADA);
  // secret encrypted at rest (migration 0041). The source that HAS a secret requires
  // a signature;
  let sourceSecret: string | null = null;
  let recusa: MotivoDaRecusa | null = null;
  if (source.secret_encrypted) {
    sourceSecret = await decryptWebhookSecret(admin, source.secret_encrypted as unknown as string);
    if (sourceSecret === null) {
      logger.error("[webhooks.in] segredo da fonte não decifra — captação recusada até recadastrar a assinatura", {
        organizationId: source.organization_id,
        webhookSourceId: source.id,
        requestId,
      });
      recusa = "assinatura_indecifravel";
    } else if (!verifyInboundSignature(rawBody, sigHeader, sourceSecret)) {
      recusa = "assinatura_invalida";
    }
  }
  if (recusa) {
    await audit({
      action: "webhook.inbound_invalid_signature",
      organizationId: source.organization_id,
      resourceType: "webhook_source",
      resourceId: source.id,
      requestId,
      metadata: { reason: recusa },
    });
    await registrarCaptacao(admin, {
      ...captureSource,
      ...captureOrigin,
      outcome: "recusado",
      rejectReason: recusa,
    });
    return fail("unauthenticated", "invalid_signature", 401, { requestId });
  }

  const headersJson: Record<string, string> = {};
  req.headers.forEach((value, key) => {
    const k = key.toLowerCase();
    if (k.startsWith("authorization") || k === "cookie") return;
    headersJson[key] = value;
  });
  await admin.from("webhook_events_log").insert({
    organization_id: source.organization_id,
    provider: "generic",
    webhook_path_token: token,
    http_method: "POST",
    headers: headersJson,
    raw_body: rawBody,
    payload_parsed: payload,
    signature_header: sigHeader ?? null,
    // Only a source with no secret, or a signature that checked out, gets past here.
    valid_signature: true,
    event_type: "lead_capture.received",
    external_id: null,
    status: "received",
    attempts: 0,
  });

  // Respondi sends `{ form: {...}, respondent: { answers: {...} } }` — two
  // nested levels that the generic mapper discards by design (it only reads …
  const respondiMapped: RespondiMapped | null = isRespondiPayload(payload)
    ? mapRespondiPayload(payload)
    : null;

  // RD Station sends `{ leads: [ {...} ] }` — same problem as Respondi (the
  // generic mapper only reads top-level keys). It detects the shape ONCE;
  const rdStationMapped: RdStationMapped | null =
    respondiMapped === null && isRdStationPayload(payload)
      ? mapRdStationPayload(payload)
      : null;

  // Elementor Pro sends `fields[<id>][value]` (brackets, one line per
  // property) — same problem: no top-level key is called `nome`.
  const elementorMapped: ElementorMapped | null =
    respondiMapped === null && rdStationMapped === null && isElementorPayload(payload)
      ? mapElementorPayload(payload)
      : null;

  // Idempotency (spec §5): `external_id` is a reserved field of the submission — whoever
  // integrates through a system (Zapier/n8n/store) sends the unique ID of the send and the …
  const externalIdRaw = payload["external_id"];
  const externalId =
    typeof externalIdRaw === "string" && externalIdRaw.trim()
      ? externalIdRaw.trim().slice(0, 255)
      // The SAME cut as the branch above. The asymmetry was one line and the
      // outcome was not:
      : (respondiMapped?.externalId?.slice(0, 255) ??
        rdStationMapped?.externalId?.slice(0, 255) ??
        null);

  const respondWithLead = (leadId: string): NextResponse => {
    if (isForm && source.redirect_to) {
      return comIdDaRequisicao(NextResponse.redirect(source.redirect_to as string, 303), requestId);
    }
    return ok({ lead_id: leadId }, { requestId });
  };

  /**
   * The lead that already exists with this `external_id` — with whatever the resend needs
   * to decide between UPDATING (#2316) and a plain resend:
   */
  type ExistingLead = {
    id: string;
    contactId: string | null;
    /**
     * The source that CREATED this card (#2316). It is the durable column
     * `crm_leads.webhook_source_id` (migration 0683), and not the history of …
     */
    webhookSourceId: string | null;
    title: string | null;
    customFields: Record<string, unknown>;
    pipelineId: string;
    stageId: string | null;
  };

  const CARD_BY_ID_COLUMNS =
    "id, contact_id, webhook_source_id, title, custom_fields, pipeline_id, stage_id";
  const buildCardById = (data: Record<string, unknown>): ExistingLead => ({
    id: data.id as string,
    contactId: (data.contact_id as string | null) ?? null,
    webhookSourceId: (data.webhook_source_id as string | null) ?? null,
    title: (data.title as string | null) ?? null,
    customFields: (data.custom_fields as Record<string, unknown> | null) ?? {},
    pipelineId: (data.pipeline_id as string) ?? "",
    stageId: (data.stage_id as string | null) ?? null,
  });
  /**
   * The card this `external_id` ALREADY IDENTIFIES (#2316) — the ruler that governs
   * the resend and the reserved `stage`.
   */
  const findLeadByExternalId = async (): Promise<ExistingLead | null> => {
    if (!externalId) return null;
    const { data } = await admin
      .from("crm_leads")
      .select(CARD_BY_ID_COLUMNS)
      .eq("organization_id", source.organization_id)
      .eq("source", "webhook")
      .eq("external_id", externalId)
      .maybeSingle();
    if (data) return buildCardById(data);
    const { data: carimbado } = await admin
      .from("crm_leads")
      .select(CARD_BY_ID_COLUMNS)
      .eq("organization_id", source.organization_id)
      .eq("webhook_source_id", source.id)
      .eq("external_id", externalId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    return carimbado ? buildCardById(carimbado) : null;
  };

  const fieldMap = (source.field_map ?? {}) as FieldMap;
  // external_id is not lead data — it leaves the payload before the mapping so it
  // does not become a custom_field (the receipt log above keeps the original). …
  const { external_id: _reservedExternalId, stage: _reservedStage, ...payloadForMapping } = payload;
  /** What the submission asked for in stage, read from the RAW body. */
  const requestedStage =
    typeof _reservedStage === "string" && _reservedStage.trim() ? _reservedStage.trim() : null;
  // The mapping comes BEFORE the deduplication (it used to come after) because the history
  // records the DATA of the repeated submission too — without that, the retry of a …
  const mapped =
    respondiMapped ??
    rdStationMapped ??
    elementorMapped ??
    mapInboundPayload(externalId ? payloadForMapping : payload, fieldMap);
  if (!mapped.phone) {
    const rawPhone = findRawPhoneIfUnnormalized(payload, fieldMap);
    if (rawPhone) mapped.source_metadata.raw_phone = rawPhone;
  }

  const configuredFields = webhookFormFieldsSchema.safeParse(source.form_fields ?? []);
  const tipagem = normalizarCamposNumericos(payload, configuredFields.success ? configuredFields.data : []);
  if (tipagem.invalidKeys.length > 0) {
    await registrarCaptacao(admin, {
      ...captureSource,
      ...captureOrigin,
      capturedName: mapped.name,
      capturedPhone: mapped.phone,
      capturedEmail: mapped.email,
      fields: camposDaCaptacao(mapped.custom_fields, payload, source.authorize_ai_on_capture),
      utm: mapped.source_metadata,
      leadId: null,
      contactId: null,
      outcome: "recusado",
      rejectReason: "campo_numerico_invalido",
    });
    return fail("invalid_request", "The answer to a numeric field has an invalid format.", 422, {
      requestId,
      details: { fields: tipagem.invalidKeys },
    });
  }
  Object.assign(mapped.custom_fields, tipagem.values);

  /** What the form brought, the way the history screen shows it. */
  // The acceptance is capture evidence, not a business reply on the card.
  if (source.authorize_ai_on_capture) {
    for (const key of ["ai_service_consent", "submission_status", "ai_service_consent_version"]) {
      delete mapped.custom_fields[key];
    }
  }

  const captureData = {
    capturedName: mapped.name,
    capturedPhone: mapped.phone,
    capturedEmail: mapped.email,
    fields: camposDaCaptacao(mapped.custom_fields, payload, source.authorize_ai_on_capture),
    utm: mapped.source_metadata,
  };

  /** The closing of a resend: the `external_id` already points to a card (#2316). */
  const closeResend = async (
    lead: ExistingLead,
    submissionContactId: string | null,
  ): Promise<NextResponse> => {
    /** The usual resend: nothing changes on the card, 200 with the existing lead. */
    const closeAsResend = async (): Promise<NextResponse> => {
      await registrarCaptacao(admin, {
        ...captureSource,
        ...captureOrigin,
        ...captureData,
        leadId: lead.id,
        contactId: submissionContactId ?? lead.contactId,
        outcome: "duplicado",
      });
      return respondWithLead(lead.id);
    };

    // GATE 1 — the option belongs to the source, and starts off.
    if (!source.update_existing_lead_on_capture) return closeAsResend();
    // GATE 2 — only the card THIS source created.
    if (lead.webhookSourceId !== source.id) return closeAsResend();
    // GATE 3 — a card of an ANONYMIZED data subject does not get data back.
    if (lead.contactId) {
      const { data: titular, error: subjectError } = await admin
        .from("contacts")
        .select("is_anonymized")
        .eq("organization_id", source.organization_id)
        .eq("id", lead.contactId)
        .maybeSingle();
      if (subjectError || titular?.is_anonymized === true) return closeAsResend();
    }

    const fields = changedFields(lead.customFields, mapped.custom_fields);
    // The title comes from the name only on the paths that use the generic mapper (RD
    // Station and Elementor too):
    const titleChanged = !respondiMapped && !!mapped.name && mapped.name !== lead.title;
    const targetStage = await targetStageForSubmission(
      admin,
      source.organization_id as string,
      lead.pipelineId,
      lead.stageId,
      requestedStage,
    );

    // Same submission repeated: nothing is recreated — the tool that resent it gets
    // success and stops trying.
    if (Object.keys(fields).length === 0 && !titleChanged && targetStage === null) {
      return closeAsResend();
    }

    const ctxDoLead: HandlerCtx = {
      organization_id: source.organization_id,
      actor: { type: "webhook_source", id: source.id },
      requestId,
    };
    try {
      if (Object.keys(fields).length > 0 || titleChanged) {
        await updateLeadHandler(
          admin,
          ctxDoLead,
          lead.id,
          {
            ...(titleChanged && mapped.name ? { title: mapped.name } : {}),
            ...(Object.keys(fields).length > 0 ? { custom_fields: fields } : {}),
          },
          // #3508: the form belongs to a third party and the pipeline list is ours — the
          // value that does not match goes in as it came, instead of turning the card …
          { manterForaDaLista: true },
        );
      }
      if (targetStage) {
        await moveLeadHandler(admin, ctxDoLead, lead.id, { to_stage_id: targetStage });
      }
    } catch (err) {
      // The card ALREADY exists and this submission came from a tool that resends:
      logger.error("[webhooks.in] reenvio com dado novo não pôde atualizar o card", {
        organizationId: source.organization_id,
        webhookSourceId: source.id,
        leadId: lead.id,
        requestId,
        error: err instanceof Error ? err.message : String(err),
      });
    }

    await registrarCaptacao(admin, {
      ...captureSource,
      ...captureOrigin,
      ...captureData,
      leadId: lead.id,
      contactId: submissionContactId ?? lead.contactId,
      outcome: "atualizado",
    });
    return respondWithLead(lead.id);
  };

  const deduped = await findLeadByExternalId();
  if (deduped) {
    return closeResend(deduped, null);
  }

  if (!mapped.name && !mapped.phone && !mapped.email) {
    // The most important outcome to record: whoever pasted the address into a
    // form with field names we do not recognize gets 400 and, until …
    await registrarCaptacao(admin, {
      ...captureSource,
      ...captureOrigin,
      // The RAW payload, and not `mapped.custom_fields`: what whoever debugs needs
      // to see is exactly which names the fields arrived with.
      fields: payload,
      outcome: "recusado",
      rejectReason: "sem_campo_mapeavel",
    });
    return fail("invalid_request", "No mappable field (name/phone/email).", 400, { requestId });
  }

  // Contact: upsert by phone (if any) — reuses the canonical E.164 column.
  // is_merged_into null:
  /**
   * What THIS submission states about consent — or nothing, which is the most
   * important case to get right.
   */
  const submissionConsent = (() => {
    if (!respondiMapped) return null;
    if (respondiMapped.consent.detectedVia === "not_found") return null;
    const formId = respondiMapped.custom_fields.respondi_form_id ?? null;
    return respondiMapped.consent.granted
      ? buildContactConsentGrant(formId)
      : buildContactConsentDenial(formId);
  })();

  let contactId: string | undefined;
  // Name of the ALREADY EXISTING contact this submission matched (not the one just
  // created — a new contact never conflicts with itself).
  let existingContactName: string | null | undefined;
  // Was it born in this request? The INSERT already writes the consent in the right shape;
  // the reconciliation below exists only for whoever ALREADY was a contact.
  let contactCreatedHere = false;

  /** What both paths (phone and email) return — a single type. */
  type FoundContact = { data: { id: string; name: string | null } | null };

  // Both lookup indexes stay OUTSIDE `if (mapped.phone)` because the email
  // is also a contact identifier (#3719).

  // ⚠️ WHICH SPELLING WINS is decided by `escolherContatoCanonico`, and not by the
  // database. This used to be `.in(variants).limit(1)` WITHOUT `order by`:
  const selectActiveByPhone = async (): Promise<FoundContact> => ({
    data: mapped.phone
      ? await encontrarContatoPorTelefoneComNome(admin, source.organization_id, mapped.phone)
      : null,
  });

  // uniq_contacts_org_email (baseline.sql) is a SECOND partial unique index,
  // independent of uniq_contacts_org_phone — an INSERT may collide on it …
  const selectActiveByEmail = (): PromiseLike<FoundContact> | null => {
    if (!mapped.email) return null;
    return admin
      .from("contacts")
      .select("id, name")
      .eq("organization_id", source.organization_id)
      .eq("email_normalized", mapped.email.trim().toLowerCase())
      .is("is_merged_into", null)
      .maybeSingle();
  };

  /** THE SUBMISSION COMPLETES THE CONTACT IT REUSES (#3719). */
  const completeFromSubmission = async (
    contactToComplete: string,
    column: "phone_number" | "email",
    value: string,
  ): Promise<boolean> => {
    const { data: saved, error: writeError } = await admin
      .from("contacts")
      .update({ [column]: value })
      .eq("id", contactToComplete)
      .eq("organization_id", source.organization_id)
      .eq("is_personal", false)
      .eq("is_anonymized", false)
      .is(column, null)
      .select("id")
      .maybeSingle();
    if (writeError) {
      logger.error("[webhooks.inbound] contact fill failed", {
        webhookSourceId: source.id,
        organizationId: source.organization_id,
        contactId: contactToComplete,
        column: column,
        errorCode: writeError.code,
        errorMessage: writeError.message,
      });
      return false;
    }
    // `null` = the contact already had a value and the `is(coluna, null)` guard matched
    // no rows. There was no transition, so there is no event to emit.
    return Boolean(saved);
  };

  /** THE CONTACT GAINED A PHONE THROUGH THIS SUBMISSION — and the automation needs to know. */
  const completePhoneFromSubmission = async (contactToComplete: string): Promise<void> => {
    if (!mapped.phone) return;
    if (!(await completeFromSubmission(contactToComplete, "phone_number", mapped.phone))) return;
    const { error: eventError } = await admin.rpc("emit_event", {
      p_event_type: "contact.phone_added",
      p_entity_kind: "contact",
      p_entity_id: contactToComplete,
      p_payload: { phone_number: mapped.phone },
      p_metadata: { request_id: requestId },
      p_organization_id: source.organization_id,
    });
    if (eventError) {
      logger.error("[webhooks.inbound] emit_event contact.phone_added failed", {
        webhookSourceId: source.id,
        organizationId: source.organization_id,
        contactId: contactToComplete,
        errorMessage: eventError.message,
      });
    }
  };

  // Explicit consent only when Respondi confirmed a grant — a refusal
  // NEVER becomes a grant by omission. And the refusal IS WRITTEN, not omitted:
  const newContactFields = (contactName: string) => ({
    name: contactName,
    email: mapped.email,
    source: "webhook",
    source_metadata: { ...mapped.source_metadata, webhook_source_id: source.id },
    ...(submissionConsent ? { consent: submissionConsent } : {}),
  });

  if (mapped.phone) {
    const { data: existing } = await selectActiveByPhone();
    if (existing) {
      contactId = existing.id as string;
      existingContactName = existing.name as string | null;
      // Found by PHONE: it is the identifier and it rules. The submission's email
      // only completes the record if it has none — and never replaces what already …
      if (mapped.email) await completeFromSubmission(contactId, "email", mapped.email);
    } else {
      const { data: created, error: insertErr } = await admin
        .from("contacts")
        .insert({
          organization_id: source.organization_id,
          ...newContactFields(mapped.name ?? mapped.phone),
          phone_number: mapped.phone,
        })
        .select("id")
        .maybeSingle();
      if (insertErr) {
        if (insertErr.code === "23505") {
          // Race OR real duplication: another contact already exists with the same
          // PHONE (classic race:
          const { data: winnerByPhone } = await selectActiveByPhone();
          if (winnerByPhone) {
            contactId = winnerByPhone.id as string;
            existingContactName = winnerByPhone.name as string | null;
            if (mapped.email) await completeFromSubmission(contactId, "email", mapped.email);
          } else {
            const byEmail = selectActiveByEmail();
            const { data: winnerByEmail } = byEmail ? await byEmail : { data: null };
            contactId = (winnerByEmail?.id as string | undefined) ?? undefined;
            existingContactName = (winnerByEmail?.name as string | null | undefined) ?? undefined;
            // ⭐ THE SECOND DEFECT OF #3719 WAS HERE. The winner came through the
            // EMAIL index, and the phone of THIS submission was brand new:
            if (contactId) await completePhoneFromSubmission(contactId);
          }
        } else {
          logger.error("[webhooks.inbound] contact insert failed", {
            webhookSourceId: source.id,
            organizationId: source.organization_id,
            errorCode: insertErr.code,
            errorMessage: insertErr.message,
          });
        }
      } else {
        contactId = (created?.id as string | undefined) ?? undefined;
        contactCreatedHere = contactId !== undefined;
      }
    }
  } else if (mapped.email) {
    // Without a phone, the EMAIL is the only identifier of the submission — and it is the
    // most common case of a lead magnet (material, newsletter, e-book).
    const byEmail = selectActiveByEmail();
    const { data: existing } = byEmail ? await byEmail : { data: null };
    if (existing) {
      contactId = existing.id as string;
      existingContactName = existing.name as string | null;
    } else {
      const { data: created, error: insertErr } = await admin
        .from("contacts")
        .insert({
          organization_id: source.organization_id,
          ...newContactFields(mapped.name ?? mapped.email),
        })
        .select("id")
        .maybeSingle();
      if (insertErr) {
        if (insertErr.code === "23505") {
          // Two simultaneous submissions of the same email without a phone:
          const competitor = selectActiveByEmail();
          const { data: winner } = competitor ? await competitor : { data: null };
          contactId = (winner?.id as string | undefined) ?? undefined;
          existingContactName = (winner?.name as string | null | undefined) ?? undefined;
        } else {
          logger.error("[webhooks.inbound] contact insert failed", {
            webhookSourceId: source.id,
            organizationId: source.organization_id,
            errorCode: insertErr.code,
            errorMessage: insertErr.message,
          });
        }
      } else {
        contactId = (created?.id as string | undefined) ?? undefined;
        contactCreatedHere = contactId !== undefined;
      }
    }
  }

  /** THE AD ATTRIBUTION of the form lead (issues #2317 and #3149). */
  if (contactId) {
    const attribution = extrairAtribuicaoDoInbound(mapped.source_metadata);
    if (attribution) {
      await estamparAtribuicaoDoContato(admin, source.organization_id, contactId, attribution);
    }
  }

  /** The contact that ALREADY EXISTED also gets the reply from THIS submission. */
  if (submissionConsent && contactId && !contactCreatedHere) {
    const { error: eConsent } = await admin
      .from("contacts")
      .update({ consent: submissionConsent })
      .eq("id", contactId)
      .eq("organization_id", source.organization_id);
    if (eConsent) {
      logger.error("[webhooks.inbound] consent write failed", {
        webhookSourceId: source.id,
        organizationId: source.organization_id,
        contactId,
        error: eConsent.message,
      });
    }
  }

  // Initial classification (Respondi only for now — the disqualification/review
  // reasons and the budget field are specific to the form …
  let initialClassification: ResultadoClassificacaoInicial | null = null;
  if (respondiMapped) {
    initialClassification = classificarLeadInicial({
      customFields: respondiMapped.custom_fields,
      phoneNormalizado: mapped.phone,
      consentGranted: respondiMapped.consent.granted,
      consentPerguntado: respondiMapped.consent.detectedVia !== "not_found",
      contatoExistente: existingContactName !== undefined ? { name: existingContactName } : null,
      nomeDoEnvio: mapped.name,
    });
    mapped.custom_fields.classificacao_inicial_status = initialClassification.status;
    if (initialClassification.status === "desqualificado") {
      mapped.custom_fields.classificacao_inicial_motivo = initialClassification.motivo;
    } else if (initialClassification.status === "revisao_humana") {
      mapped.custom_fields.classificacao_inicial_motivo = initialClassification.motivo;
    } else {
      mapped.custom_fields.classificacao_inicial_classe = initialClassification.classe;
      if (initialClassification.percentual !== null) {
        mapped.custom_fields.classificacao_inicial_percentual = String(
          Math.round(initialClassification.percentual),
        );
      }
    }
  }

  /**
   * The defect measured in v1.86.0: capture created a NEW card on every submission without
   * `external_id`, even when the matched contact (by phone or email) already …
   */
  const openCard = await cardAbertoQueACaptacaoReusa(admin, {
    opcaoDaFonteLigada: Boolean(source.reuse_open_lead_on_capture),
    organizationId: source.organization_id as string,
    contactId: contactId ?? null,
    pipelineId: source.default_pipeline_id as string,
  });
  // Gate 3 of the comment above, in two questions (columns read by
  // `negocioAbertoDoContato`) …
  const fromSourceOrNone =
    !openCard?.webhook_source_id || openCard.webhook_source_id === source.id;
  if (
    openCard &&
    fromSourceOrNone &&
    (!externalId || !openCard.external_id || openCard.external_id === externalId)
  ) {
    /** THE SUBMISSION'S `external_id` GOES TO THE ADOPTED CARD (#3357). */
    if (externalId) {
      const { error: stampError } = await admin
        .from("crm_leads")
        .update({ external_id: externalId, webhook_source_id: source.id })
        .eq("organization_id", source.organization_id)
        .eq("id", openCard.id)
        .is("external_id", null);
      if (stampError) {
        logger.error("[webhooks.in] external_id do envio não pôde ser carimbado no card adotado", {
          organizationId: source.organization_id,
          webhookSourceId: source.id,
          leadId: openCard.id,
          requestId,
          error: stampError.message,
        });
      }
    }
    // Only what CHANGED goes to the card — the SAME comparison as the resend (#2316).
    const fields = changedFields(openCard.custom_fields, mapped.custom_fields);
    // The title follows the rule of the sibling option: written only when the submission's name
    // differs from what the card has, and never on Respondi, which has its own format …
    const titleChanged = !respondiMapped && !!mapped.name && mapped.name !== openCard.title;
    // The stage is the SAME one where the new card would be born (`default_stage_id`), and only
    // forward:
    const destinationStage = await targetStageForSubmission(
      admin,
      source.organization_id as string,
      source.default_pipeline_id as string,
      openCard.stage_id,
      source.default_stage_id as string | null,
    );
    const ctxDoCard: HandlerCtx = {
      organization_id: source.organization_id,
      actor: { type: "webhook_source", id: source.id },
      requestId,
    };
    try {
      if (Object.keys(fields).length > 0 || titleChanged) {
        await updateLeadHandler(
          admin,
          ctxDoCard,
          openCard.id,
          {
            ...(titleChanged && mapped.name ? { title: mapped.name } : {}),
            ...(Object.keys(fields).length > 0 ? { custom_fields: fields } : {}),
          },
          // #3508: same exception as the resend — the card that already exists is updated
          // without refusing the value that is not in the pipeline list.
          { manterForaDaLista: true },
        );
      }
      if (destinationStage) {
        await moveLeadHandler(admin, ctxDoCard, openCard.id, { to_stage_id: destinationStage });
      }
    } catch (err) {
      // The card ALREADY exists and the submission came from a tool that resends:
      logger.error("[webhooks.in] captação que reusa o card aberto não pôde atualizá-lo", {
        organizationId: source.organization_id,
        webhookSourceId: source.id,
        leadId: openCard.id,
        requestId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    await registrarCaptacao(admin, {
      ...captureSource,
      ...captureOrigin,
      ...captureData,
      leadId: openCard.id,
      contactId: contactId ?? openCard.contact_id,
      outcome: "atualizado",
    });
    return respondWithLead(openCard.id);
  }

  const leadInput: CreateLeadInput & {
    custom_fields?: Record<string, unknown>;
    source_metadata?: Record<string, unknown>;
    external_id?: string;
    webhook_source_id?: string;
  } = {
    pipeline_id: source.default_pipeline_id,
    stage_id: source.default_stage_id,
    title: respondiMapped
      ? respondiLeadTitle(respondiMapped)
      : (mapped.name ?? mapped.phone ?? mapped.email ?? "Unnamed lead"),
    contact_id: contactId,
    tags: [],
    source: "webhook",
    custom_fields: mapped.custom_fields,
    source_metadata: { ...mapped.source_metadata, webhook_source_id: source.id },
    // The column that answers "whose card is this" for the update by
    // integration (migration 0683).
    webhook_source_id: source.id,
    ...(externalId ? { external_id: externalId } : {}),
  };

  let lead: Record<string, unknown>;
  try {
    lead = await createLeadHandler(
      admin,
      {
        organization_id: source.organization_id,
        actor: { type: "webhook_source", id: source.id },
        requestId,
      },
      leadInput,
      // The form lead enters the pipeline even with a required field blank
      // (#2295) and even with a value outside the field's `padrao` (#2730):
      { exigirCamposDaEtapa: false, exigirPadraoDoCampo: false, manterForaDaLista: true },
    );
  } catch (err) {
    if (err instanceof ApiError) {
      // Retry race: two simultaneous POSTs with the same external_id
      // both go through the fast-path;
      if (externalId && err.message?.includes("uniq_crm_leads_org_source_external")) {
        const vencedor = await findLeadByExternalId();
        if (vencedor) {
          // This request's contact when it exists (it was resolved above);
          return closeResend(vencedor, contactId ?? null);
        }
      }
      await registrarCaptacao(admin, {
        ...captureSource,
        ...captureOrigin,
        ...captureData,
        contactId: contactId ?? null,
        outcome: "recusado",
        // The label says what REALLY failed (#2297, path 4):
        rejectReason: motivoDaRecusaDaCriacao(err),
      });
      return fail(err.code, err.message ?? "erro", err.status, { requestId });
    }
    throw err;
  }

  await admin
    .from("webhook_sources")
    .update({ last_received_at: new Date().toISOString() })
    .eq("organization_id", source.organization_id)
    .eq("id", source.id);

  await audit({
    action: "webhook.lead_received",
    organizationId: source.organization_id,
    resourceType: "crm_lead",
    resourceId: String(lead.id),
    requestId,
    metadata: { webhook_source_id: source.id },
  });

  // Consent refusal is a signal, not the absence of a signal (same rule as the
  // timeline for veto/handoff):
  if (respondiMapped && !respondiMapped.consent.granted) {
    const activity = await emitLeadActivity(admin, {
      organizationId: source.organization_id,
      leadId: String(lead.id),
      contactId: contactId ?? null,
      type: "consent_declined",
      sourceModule: "webhook",
      sourceId: source.id,
      actor: { type: "webhook_source", id: source.id },
      reason: "The respondent didn't give contact consent in the Respondi form.",
      payload: {
        webhook_source_id: source.id,
        detected_via: respondiMapped.consent.detectedVia,
        raw_answer: respondiMapped.consent.rawAnswer,
      },
    });
    if (!activity.ok) {
      logger.error("[webhooks.inbound] consent_declined activity failed", {
        webhookSourceId: source.id,
        organizationId: source.organization_id,
        leadId: String(lead.id),
        error: activity.error,
      });
    }
  }

  // Initial classification: disqualification and a request for human review are also
  // signal, not the absence of signal — same reasoning as consent_declined …
  if (initialClassification && initialClassification.status !== "classificado") {
    const kind = initialClassification.status === "desqualificado" ? "lead_disqualified" : "lead_needs_review";
    const classificationActivity = await emitLeadActivity(admin, {
      organizationId: source.organization_id,
      leadId: String(lead.id),
      contactId: contactId ?? null,
      type: kind,
      sourceModule: "webhook",
      sourceId: source.id,
      actor: { type: "webhook_source", id: source.id },
      reason:
        initialClassification.status === "desqualificado"
          ? `Disqualified in the initial screening: ${initialClassification.motivo}.`
          : `Human review requested in the initial screening: ${initialClassification.motivo}.`,
      payload: { webhook_source_id: source.id, motivo: initialClassification.motivo },
    });
    if (!classificationActivity.ok) {
      logger.error("[webhooks.inbound] classificacao_inicial activity failed", {
        webhookSourceId: source.id,
        organizationId: source.organization_id,
        leadId: String(lead.id),
        error: classificationActivity.error,
      });
    }
  }
  await registrarCaptacao(admin, {
    ...captureSource,
    ...captureOrigin,
    ...captureData,
    leadId: String(lead.id),
    contactId: contactId ?? null,
    outcome: "criado",
  });

  // AI ELIGIBILITY (case 1): a Respondi submission is an eligible
  // source — it authorizes the contact to be served automatically.
  const consentDenied =
    respondiMapped != null &&
    respondiMapped.consent.detectedVia !== "not_found" &&
    !respondiMapped.consent.granted;
  if (source.authorize_ai_on_capture && contactId) {
    const authorized = sourceSecret !== null && await autorizarCaptacaoParaIA(admin, {
      organizationId: source.organization_id, sourceId: source.id,
      leadId: String(lead.id), contactId, requestId,
    });
    const aiActivity = await emitLeadActivity(admin, {
      organizationId: source.organization_id, leadId: String(lead.id), contactId,
      type: "note", sourceModule: "webhook", sourceId: source.id,
      actor: { type: "webhook_source", id: source.id },
      reason: authorized
        ? "AI support authorized by the explicit consent in this form."
        : "This submission did not grant a new AI authorization. Check the consent and the contact's status before configuring support.",
      payload: { webhook_source_id: source.id, request_id: requestId, ai_authorized: authorized },
    });
    if (!aiActivity.ok) {
      logger.warn("[webhooks.inbound] autorização por formulário sem atividade", {
        organization_id: source.organization_id, request_id: requestId,
      });
    }
  } else if (!source.authorize_ai_on_capture && respondiMapped && contactId && !consentDenied) {
    const formId = respondiMapped.custom_fields.respondi_form_id ?? "form";
    const submissionId = respondiMapped.custom_fields.respondi_respondent_id ?? "s";
    await autorizarContatoParaIA(admin, {
      organizationId: source.organization_id,
      contactId,
      reason: `respondi:${formId}:${submissionId}`,
    });
  }

  // Capture: drains lead.created and enrolls in the flow in this same request.
  // Without this, in an installation without a 1-min cron (HTTP clock), the trigger stays pending.
  await kickLocalPipeline(
    admin,
    contactId
      ? { organizationId: source.organization_id, contactId }
      : undefined,
  );

  return respondWithLead(String(lead.id));
}
