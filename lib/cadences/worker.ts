
import { restrictedContact } from "./contact-guard";
import { audit } from "@/lib/audit";
import { withinWindow } from "./window";
import { advanceBusinessDays } from "./business-days";
import { stepToExecute, firstOnSide, nextSibling } from "./next-step";
import { renderWithLead } from "./renderizar";
import { signCadenceLink } from "./token";
import type { Cadence, Step } from "./types";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { contactName } from "@/lib/contacts/contact-label";
import { sendEmail } from "@/lib/email/router";
import { env } from "@/lib/env";
import { cadencesOn } from "@/lib/cadences/module";
import { isModuleEnabled } from "@/lib/installation/modules";
import { logger } from "@/lib/logger";
import type { createAdminClient } from "@/lib/supabase/admin";
import { z } from "zod";

type Admin = ReturnType<typeof createAdminClient>;


const recipientReservedSchema = z.object({ destinatario_id: z.string().uuid(), email: z.string().min(1) });



const DAILY_EMAIL_LIMIT_BUCKET = "cadencia-email-diario";
const DAILY_LIMIT_WINDOW_SECONDS = 24 * 60 * 60;

const LIMIT_WAIT_MINUTES = 60;

export interface EnrollmentRow {
  id: string;
  organization_id: string;
  cadence_id: string;
  lead_id: string;
  contact_id: string;
  passo_atual_id: string | null;
  ultimo_email_em: string | null;
  ultimo_email_passo_id: string | null;
  aberturas: number;
  aberturas_ultimo_email?: number;
  emails_enviados: number;
  tentativas: number;
  inscrito_por: string | null;
  rastreio_consentido?: boolean;
  envio_pendente_passo_id?: string | null;
  processamento_id?: string | null;
}

export interface TickResult {
  processadas: number;
  emailsEnviados: number;
  concluidas: number;
  paradas: number;
  falhas: number;
}

async function loadCadence(admin: Admin, cadenceId: string, orgId: string) {
  const { data } = await admin
    .from("email_cadences")
    .select("id, status, steps, configuration")
    .eq("id", cadenceId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!data) return null;
  const row = data as { id: string; status: string; steps: Step[]; configuration: Cadence["configuracao"] };
  return { id: row.id, status: row.status, passos: row.steps, configuracao: row.configuration };
}


export function replySubject(steps: Step[], lastStepId: string | null): string {
  if (!lastStepId) return "Re:";
  const target = stepToExecute(steps, lastStepId);
  const subject = target && target.tipo === "email" ? target.assunto.trim() : "";
  return subject ? `Re: ${subject}` : "Re:";
}

function bodyAtHtml(text: string): string {
  const escaped = text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return escaped.replace(/\n/g, "<br>\n");
}

async function executeStepEmail(
  admin: Admin,
  step: Extract<Step, { tipo: "email" }>,
  ctx: {
    inscricao: EnrollmentRow;
    cadencia: NonNullable<Awaited<ReturnType<typeof loadCadence>>>;
    contato: { name: string | null };
    nomeDoVendedor: string | null;
    emailDoVendedor: string | null;
    requestId: string;
  },
): Promise<{ ok: boolean; erro?: string }> {
  const { inscricao: enrollment, cadencia: cadence, contato: contact, nomeDoVendedor: nameOfSalesperson, emailDoVendedor: emailOfSalesperson } = ctx;

  const subject = step.mesmaConversa
    ? renderWithLead(replySubject(cadence.passos, enrollment.ultimo_email_passo_id), { nomeDoContato: contact.name, nomeDoVendedor: nameOfSalesperson, segmento: cadence.configuracao.tagDoSegmento })
    : renderWithLead(step.assunto, {
        nomeDoContato: contact.name,
        nomeDoVendedor: nameOfSalesperson,
        segmento: cadence.configuracao.tagDoSegmento,
      });
  const bodyRendered = renderWithLead(step.corpo, {
    nomeDoContato: contact.name,
    nomeDoVendedor: nameOfSalesperson,
    segmento: cadence.configuracao.tagDoSegmento,
  });

  if (/\{\{\s*[a-z_]+\s*\}\}/.test(`${subject}\n${bodyRendered}`)) return { ok: false, erro: "cadencia_variable_missing" };

  const linkPixel = signCadenceLink({
    enrollment_id: enrollment.id,
    organization_id: enrollment.organization_id,
    cadence_id: enrollment.cadence_id,
    lead_id: enrollment.lead_id,
    passo_id: step.id,
  }, "abertura");

  if (!(await cadencesOn(admin, enrollment.organization_id))) return { ok: false, erro: "cadencia_desligada" };

  const { data: reservation, error: errorReservation } = await admin.rpc("fn_cadence_reserve_recipient", {
    p_organization_id: enrollment.organization_id, p_enrollment_id: enrollment.id,
    p_processamento_id: enrollment.processamento_id, p_passo_id: step.id,
  });
  if (errorReservation?.message === "cadencia_claim_lost") throw new Error("cadencia_claim_lost");
  if (errorReservation?.message === "cadencia_modulo_indisponivel") return { ok: false, erro: "cadencia_desligada" };
  if (errorReservation?.message === "cadencia_descadastrado" || errorReservation?.message === "cadencia_contato_restrito") return { ok: false, erro: "cadencia_contact_restricted" };
  const recipient = recipientReservedSchema.safeParse(reservation);
  if (errorReservation || !recipient.success) return { ok: false, erro: "cadencia_send_not_reserved" };

  const linkUnsubscribe = signCadenceLink({ destinatario_id: recipient.data.destinatario_id }, "descadastro");
  const base = env.NEXT_PUBLIC_APP_URL.replace(/\/$/, "");
  const urlPixel = `${base}/api/v1/webhooks/cadencia-pixel/${linkPixel}`;
  const urlUnsubscribe = `${base}/api/v1/webhooks/cadencia-descadastro/${linkUnsubscribe}`;

  const html =
    `${bodyAtHtml(bodyRendered)}<p style="margin-top:24px;font-size:11px;color:#888">Don't want to receive these emails anymore? <a href="${urlUnsubscribe}">Unsubscribe</a></p>${(enrollment.rastreio_consentido === true
      ? `<p>You authorized open tracking for this email. It can be revoked by unsubscribing.</p><img src="${urlPixel}" width="1" height="1" alt="" style="display:none" />`
      : "")}`;

  const result = await sendEmail({
    to: recipient.data.email,
    subject: subject || "(no subject)",
    html,
    text: `${bodyRendered}

---
Don't want to receive these emails anymore? ${urlUnsubscribe}`,
    fromName: nameOfSalesperson ?? undefined,
    replyTo: emailOfSalesperson ?? undefined,

    headers: { "List-Unsubscribe": `<${urlUnsubscribe}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
    tags: [
      { name: "cadencia_id", value: enrollment.cadence_id },
      { name: "enrollment_id", value: enrollment.id },
    ],
  });

  if (!result.ok) {
    logger.error("[cadencia-worker] envio de e-mail falhou", {
      enrollment_id: enrollment.id,
      codigo: result.error,
      via: result.via,
    });
    return { ok: false, erro: result.error ?? "send_failed" };
  }

  await admin.from("email_cadence_events").insert({
    organization_id: enrollment.organization_id,
    cadence_id: enrollment.cadence_id,
    enrollment_id: enrollment.id,
    lead_id: enrollment.lead_id,
    event_type: "email_sent",
    step_id: step.id,
    metadata: { via: result.via },
  });

  return { ok: true };
}


export function evaluateBranch(
  step: Extract<Step, { tipo: "ramo" }>,
  enrollment: EnrollmentRow,
  now: Date,
  openingsInDeadline?: number,
): boolean | null {
  const since = enrollment.ultimo_email_em ? new Date(enrollment.ultimo_email_em) : null;
  const deadlineExpired = since
    ? now.getTime() - since.getTime() >= step.condicao.dentroDeDias * 24 * 60 * 60 * 1000
    : true;

  if (step.condicao.tipo === "abriu") {
    if ((openingsInDeadline ?? enrollment.aberturas_ultimo_email ?? enrollment.aberturas) >= step.condicao.vezes) return true;
    return deadlineExpired ? false : null;
  }


  return deadlineExpired ? false : null;
}


async function processEnrollment(admin: Admin, enrollment: EnrollmentRow, now: Date, requestId: string) {
  if (!(await cadencesOn(admin, enrollment.organization_id))) {
    await releaseWithoutAdvance(admin, enrollment, now, 60);
    return { desfecho: "adiada" as const };
  }
  if (enrollment.envio_pendente_passo_id) {
    await stopEnrollment(admin, enrollment, "falha", "cadencia_delivery_unconfirmed");
    return { desfecho: "falha" as const };
  }
  const cadence = await loadCadence(admin, enrollment.cadence_id, enrollment.organization_id);
  if (!cadence) {
    await releaseWithoutAdvance(admin, enrollment, now, 60);
    return { desfecho: "adiada" as const };
  }
  if (cadence.status !== "active" && cadence.status !== "ativa") {


    await releaseWithoutAdvance(admin, enrollment, now, 60);
    return { desfecho: "adiada" as const };
  }

  if (cadence.configuracao.paradas.ganhoOuPerdido) {
    const { data: lead } = await admin
      .from("crm_leads")
      .select("status")
      .eq("id", enrollment.lead_id)
      .eq("organization_id", enrollment.organization_id)
      .maybeSingle();
    if (lead && (lead as { status: string }).status !== "open") {
      await stopEnrollment(admin, enrollment, "ganho_ou_perdido");
      return { desfecho: "parada" as const };
    }
  }

  const step = stepToExecute(cadence.passos, enrollment.passo_atual_id);
  if (!step) {
    await completeEnrollment(admin, enrollment);
    return { desfecho: "concluida" as const };
  }

  if (step.tipo === "email") {
    if (!withinWindow(cadence.configuracao, now)) {
      await releaseWithoutAdvance(admin, enrollment, now, 1);
      return { desfecho: "adiada" as const };
    }
    const limitOfCadence = await checkRateLimit(
      `cadencia-email:${enrollment.organization_id}:${enrollment.cadence_id}`,
      cadence.configuracao.limiteDiarioPorCaixa,
      DAILY_LIMIT_WINDOW_SECONDS,
    );
    const limit = await checkRateLimit(
      DAILY_EMAIL_LIMIT_BUCKET,
      env.CADENCE_EMAILS_PER_DAY_LIMIT,
      DAILY_LIMIT_WINDOW_SECONDS,
    );
    if (!limit.allowed || !limitOfCadence.allowed) {
      await admin.from("email_cadence_events").insert({
        organization_id: enrollment.organization_id,
        cadence_id: enrollment.cadence_id,
        enrollment_id: enrollment.id,
        lead_id: enrollment.lead_id,
        event_type: "daily_limit_reached",
        step_id: step.id,
        metadata: { escopo: !limitOfCadence.allowed ? "cadencia" : "instalacao", limite: !limitOfCadence.allowed ? cadence.configuracao.limiteDiarioPorCaixa : env.CADENCE_EMAILS_PER_DAY_LIMIT, contagem: !limitOfCadence.allowed ? limitOfCadence.count : limit.count },
      });
      await releaseWithoutAdvance(admin, enrollment, now, LIMIT_WAIT_MINUTES);
      return { desfecho: "adiada" as const };
    }

    const { data: contactRow } = await admin
      .from("contacts")
      .select("email, name, display_name, is_anonymized, is_blocked, is_personal, consent")
      .eq("id", enrollment.contact_id)
      .eq("organization_id", enrollment.organization_id)
      .maybeSingle();
    const contact = contactRow as
      | { email: string | null; name: string | null; display_name: string | null; is_anonymized: boolean; is_blocked: boolean; is_personal: boolean; consent: unknown }
      | null;
    if (!contact || !contact.email || contact.is_anonymized) {
      await stopEnrollment(admin, enrollment, "sem_email");
      return { desfecho: "parada" as const };
    }

    if (restrictedContact(contact)) {
      await stopEnrollment(admin, enrollment, "falha", "cadencia_contact_restricted");
      return { desfecho: "parada" as const };
    }

    let nameOfSalesperson: string | null = null;
    let emailOfSalesperson: string | null = null;
    const { data: leadRow } = await admin
      .from("crm_leads")
      .select("owner_user_id")
      .eq("id", enrollment.lead_id)
      .eq("organization_id", enrollment.organization_id)
      .maybeSingle();
    const ownerId = (leadRow as { owner_user_id: string | null } | null)?.owner_user_id;
    if (ownerId) {
      try {
        const { data } = await admin.auth.admin.getUserById(ownerId);
        nameOfSalesperson = (data?.user?.user_metadata?.full_name as string | undefined) ?? null;
        emailOfSalesperson = data?.user?.email ?? null;
      } catch {
        // Sem nome/e-mail do dono: o envio segue com o remetente padrão da instalação.
      }
    }

    const sending = await executeStepEmail(admin, step, {
      inscricao: enrollment,
      cadencia: cadence,
      contato: { name: contactName(contact) },
      nomeDoVendedor: nameOfSalesperson,
      emailDoVendedor: emailOfSalesperson,
      requestId,
    });

    if (!sending.ok && sending.erro === "cadencia_desligada") {
      await releaseWithoutAdvance(admin, enrollment, now, 60);
      return { desfecho: "adiada" as const };
    }
    if (!sending.ok) {
      await stopEnrollment(admin, enrollment, "falha", sending.erro ?? "send_failed");
      return { desfecho: "falha" as const };
    }

    const next = nextSibling(cadence.passos, step.id);
    await advance(admin, enrollment, {
      passoAtualId: next?.id ?? null,
      proximoEm: now,
      extras: {
        pending_send_step_id: null,
        last_email_opens: 0,
        last_email_at: now.toISOString(),
        last_email_step_id: step.id,
        emails_sent: enrollment.emails_enviados + 1,
        attempts: 0,
      },
      concluirSeSemProximo: next === null,
    });
    return { desfecho: "email_enviado" as const };
  }

  if (step.tipo === "espera") {
    const next = nextSibling(cadence.passos, step.id);
    await advance(admin, enrollment, {
      passoAtualId: next?.id ?? null,
      proximoEm: advanceBusinessDays(now, step.diasUteis, cadence.configuracao.fuso),
      concluirSeSemProximo: next === null,
    });
    return { desfecho: "avancou" as const };
  }

  if (step.tipo === "tarefa") {
    await createStepTask(admin, step, enrollment, cadence.configuracao, now, requestId);
    const next = nextSibling(cadence.passos, step.id);
    await advance(admin, enrollment, {
      passoAtualId: next?.id ?? null,
      proximoEm: now,
      concluirSeSemProximo: next === null,
    });
    return { desfecho: "avancou" as const };
  }

  if (step.tipo === "ramo") {


    let inDeadline = 0;
    if (step.condicao.tipo === "abriu" && enrollment.ultimo_email_em && enrollment.ultimo_email_passo_id) {
      const limitLocal = new Date(new Date(enrollment.ultimo_email_em).getTime() + step.condicao.dentroDeDias * 86_400_000).toISOString();
      const { count, error } = await admin.from("email_cadence_events").select("id", { count: "exact", head: true })
        .eq("organization_id", enrollment.organization_id).eq("enrollment_id", enrollment.id)
        .eq("event_type", "opened").eq("step_id", enrollment.ultimo_email_passo_id)
        .gte("created_at", enrollment.ultimo_email_em).lte("created_at", limitLocal);
      if (error || typeof count !== "number") throw new Error("cadencia_open_count_failed");
      inDeadline = count;
    }
    const decision = evaluateBranch(step, enrollment, now, inDeadline);
    if (decision === null) {


      await releaseWithoutAdvance(admin, enrollment, now, 15);
      return { desfecho: "adiada" as const };
    }
    const side = decision ? "sim" : "nao";
    const next = firstOnSide(step, side);
    await admin.from("email_cadence_events").insert({
      organization_id: enrollment.organization_id,
      cadence_id: enrollment.cadence_id,
      enrollment_id: enrollment.id,
      lead_id: enrollment.lead_id,
      event_type: decision ? "branch_yes" : "branch_no",
      step_id: step.id,
    });
    await advance(admin, enrollment, {
      passoAtualId: next?.id ?? null,
      proximoEm: now,
      concluirSeSemProximo: next === null,
    });
    return { desfecho: "avancou" as const };
  }


  await stopEnrollment(admin, enrollment, "falha", "WhatsApp steps aren't sent by the worker yet.");
  return { desfecho: "falha" as const };
}

async function createStepTask(
  admin: Admin, step: Extract<Step, { tipo: "tarefa" }>, enrollment: EnrollmentRow,
  configuration: Cadence["configuracao"], now: Date, requestId: string,
) {
  const { data: leadRow } = await admin.from("crm_leads").select("owner_user_id")
    .eq("id", enrollment.lead_id).eq("organization_id", enrollment.organization_id).maybeSingle();
  const ownerId = (leadRow as { owner_user_id: string | null } | null)?.owner_user_id ?? enrollment.inscrito_por;
  const { data: contact } = await admin.from("contacts").select("name, display_name")
    .eq("id", enrollment.contact_id).eq("organization_id", enrollment.organization_id).maybeSingle();
  let nameOfSalesperson: string | null = null;
  if (ownerId && step.titulo.includes("{{vendedor}}")) {
    const { data } = await admin.auth.admin.getUserById(ownerId);
    nameOfSalesperson = (data?.user?.user_metadata?.full_name as string | undefined) ?? null;
  }
  const title = renderWithLead(step.titulo, { nomeDoContato: contactName(contact), nomeDoVendedor: nameOfSalesperson, segmento: configuration.tagDoSegmento });
  if (/\{\{\s*[a-z_]+\s*\}\}/.test(title)) throw new Error("cadencia_variable_missing");
  const { data, error } = await admin.rpc("fn_cadence_create_task", {
    p_organization_id: enrollment.organization_id, p_enrollment_id: enrollment.id,
    p_processamento_id: enrollment.processamento_id, p_passo_id: step.id, p_titulo: title,
    p_due_date: advanceBusinessDays(now, step.prazoDias, configuration.fuso).toISOString(), p_assigned_to: ownerId,
  });
  if (error || !data) throw new Error(error?.message === "cadencia_claim_lost" ? "cadencia_claim_lost" : "cadencia_task_create_failed");
  if (!data.criada_agora || !data.tarefa) return;
  void audit({ action: "crm_task.created", organizationId: enrollment.organization_id, resourceType: "crm_task", resourceId: data.tarefa.id, bypassedRls: true, requestId, metadata: { origem: "cadencias", cadence_id: enrollment.cadence_id, enrollment_id: enrollment.id, passo_id: step.id } });
  const [{ applicationPort: applicationPort }, { recordTaskActivity: recordActivityOfTask }] = await Promise.all([import("@/lib/db"), import("@/lib/tasks/activity")]);
  await recordActivityOfTask(applicationPort(), { organizationId: enrollment.organization_id, tarefa: data.tarefa, tipo: "task_created", actor: { type: "webhook_source", id: "cadencias" } });
}

async function advance(
  admin: Admin,
  enrollment: EnrollmentRow,
  args: {
    passoAtualId: string | null;
    proximoEm: Date;
    extras?: Record<string, unknown>;
    concluirSeSemProximo: boolean;
  },
) {
  const finished = args.concluirSeSemProximo && args.passoAtualId === null;
  const { data, error } = await admin
    .from("email_cadence_enrollments")
    .update({
      current_step_id: args.passoAtualId,
      next_run_at: args.proximoEm.toISOString(),
      processing_until: null,
      processing_id: null,
      updated_at: new Date().toISOString(),
      ...args.extras,
      ...(finished ? { status: "completed", completed_at: new Date().toISOString() } : {}),
    })
    .eq("id", enrollment.id)
    .eq("organization_id", enrollment.organization_id).eq("status", "active").eq("processing_id", enrollment.processamento_id ?? "00000000-0000-0000-0000-000000000000").select("id").maybeSingle();
  if (error) throw new Error("cadencia_progress_write_failed");
  if (!data) throw new Error("cadencia_claim_lost");
  if (finished) await admin.from("email_cadence_events").insert({ organization_id: enrollment.organization_id, cadence_id: enrollment.cadence_id, enrollment_id: enrollment.id, lead_id: enrollment.lead_id, event_type: "completed" });
}

async function completeEnrollment(admin: Admin, enrollment: EnrollmentRow) {
  const now = new Date().toISOString();
  const { data: changed, error: errorWrite } = await admin
    .from("email_cadence_enrollments")
    .update({ status: "completed", completed_at: now, processing_until: null, processing_id: null, updated_at: now })
    .eq("id", enrollment.id)
    .eq("organization_id", enrollment.organization_id).eq("status", "active").eq("processing_id", enrollment.processamento_id ?? "00000000-0000-0000-0000-000000000000").select("id").maybeSingle();
  if (errorWrite) throw new Error("cadencia_progress_write_failed");
  if (!changed) return;
  await admin.from("email_cadence_events").insert({
    organization_id: enrollment.organization_id,
    cadence_id: enrollment.cadence_id,
    enrollment_id: enrollment.id,
    lead_id: enrollment.lead_id,
    event_type: "completed",
  });
}

async function stopEnrollment(
  admin: Admin,
  enrollment: EnrollmentRow,
  reason: "sem_email" | "ganho_ou_perdido" | "falha",
  errorLocal?: string,
) {
  const stopReasonMap = { sem_email: "no_email", ganho_ou_perdido: "won_or_lost", falha: "failure" } as const;
  const dbReason = stopReasonMap[reason];
  const now = new Date().toISOString();
  const { data: changed, error: errorWrite } = await admin
    .from("email_cadence_enrollments")
    .update({
      status: "stopped",
      stop_reason: dbReason,
      stopped_at: now,
      processing_until: null,
      processing_id: null,
      updated_at: now,
      ...(errorLocal ? { last_error: errorLocal } : {}),
    })
    .eq("id", enrollment.id)
    .eq("organization_id", enrollment.organization_id).eq("status", "active").eq("processing_id", enrollment.processamento_id ?? "00000000-0000-0000-0000-000000000000").select("id").maybeSingle();
  if (errorWrite) throw new Error("cadencia_progress_write_failed");
  if (!changed) return;
  await admin.from("email_cadence_events").insert({
    organization_id: enrollment.organization_id,
    cadence_id: enrollment.cadence_id,
    enrollment_id: enrollment.id,
    lead_id: enrollment.lead_id,
    event_type: "stopped",
    metadata: errorLocal ? { motivo: reason, erro: errorLocal } : { motivo: reason },
  });
}

async function registerAttemptFailure(admin: Admin, enrollment: EnrollmentRow, errorLocal: string, now: Date) {
  const attempts = enrollment.tentativas + 1;


  if (attempts >= 3) {
    await stopEnrollment(admin, enrollment, "falha", errorLocal);
    return;
  }
  const { data: changed, error: errorWrite } = await admin
    .from("email_cadence_enrollments")
    .update({
      attempts,
      last_error: errorLocal,
      next_run_at: new Date(now.getTime() + attempts * 5 * 60 * 1000).toISOString(),
      processing_until: null,
      processing_id: null,
      updated_at: now.toISOString(),
    })
    .eq("id", enrollment.id)
    .eq("organization_id", enrollment.organization_id).eq("status", "active").eq("processing_id", enrollment.processamento_id ?? "00000000-0000-0000-0000-000000000000").select("id").maybeSingle();
  if (errorWrite) throw new Error("cadencia_progress_write_failed");
  if (!changed) return;
  await admin.from("email_cadence_events").insert({
    organization_id: enrollment.organization_id,
    cadence_id: enrollment.cadence_id,
    enrollment_id: enrollment.id,
    lead_id: enrollment.lead_id,
    event_type: "email_failed",
    metadata: { erro: errorLocal, tentativa: attempts },
  });
}

async function releaseWithoutAdvance(admin: Admin, enrollment: EnrollmentRow, now: Date, minutes: number) {
  await admin
    .from("email_cadence_enrollments")
    .update({
      next_run_at: new Date(now.getTime() + minutes * 60 * 1000).toISOString(),
      processing_until: null,
      processing_id: null,
    })
    .eq("id", enrollment.id)
    .eq("organization_id", enrollment.organization_id).eq("status", "active").eq("processing_id", enrollment.processamento_id ?? "00000000-0000-0000-0000-000000000000");
}

export async function processCadences(admin: Admin, now: Date, requestId: string): Promise<TickResult> {
  const empty: TickResult = { processadas: 0, emailsEnviados: 0, concluidas: 0, paradas: 0, falhas: 0 };
  if (!(await isModuleEnabled(admin, "cadencias"))) return empty;
  const { data: candidates, error: readError } = await admin.rpc("fn_cadences_claim", { p_agora: now.toISOString() });
  if (readError || !Array.isArray(candidates)) throw new Error("cadencia_queue_claim_failed");
  const result: TickResult = empty;
  for (const row of candidates as EnrollmentRow[]) {
    if (!row.processamento_id) throw new Error("cadencia_invalid_claim");


    result.processadas++;
    try {
      const outcome = await processEnrollment(admin, row, now, requestId);
      if (outcome.desfecho === "email_enviado") result.emailsEnviados++;
      if (outcome.desfecho === "concluida") result.concluidas++;
      if (outcome.desfecho === "parada") result.paradas++;
      if (outcome.desfecho === "falha") result.falhas++;
    } catch (errorLocal) {
      if (errorLocal instanceof Error && errorLocal.message === "cadencia_claim_lost") continue;
      logger.error("[cadencia-worker] inscrição falhou", {
        enrollment_id: row.id,
        erro: "cadencia_processing_failed",
      });
      const code = errorLocal instanceof Error && ["cadencia_variable_missing", "cadencia_task_create_failed", "cadencia_open_count_failed"].includes(errorLocal.message) ? errorLocal.message : "cadencia_processing_failed";
      if (code === "cadencia_variable_missing") await stopEnrollment(admin, row, "falha", code);
      else await registerAttemptFailure(admin, row, code, now);
      result.falhas++;
    }
  }
  return result;
}
