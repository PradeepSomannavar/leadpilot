/** LGPD SLA alarm dispatcher. */

import * as Sentry from "@sentry/nextjs";

import { OUTPUT_NEUTRALS, type OutputBranding } from "@/lib/branding/saida";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email/roteador";
import { audit } from "@/lib/audit";
import { env } from "@/lib/env";
import { installationValue } from "@/lib/installation/config";
import { lawCitation, DEFAULT_COUNTRY, countryProfile, type CountryProfile } from "@/lib/legal/perfil-do-pais";
import { translate } from "@/lib/i18n/dicionario";
import { deadlineDay, daysUntilDeadline, daysOverdue as calculateDaysOverdue, deadlineInBrazil } from "./sla";
import type { LgpdRequest } from "./types";

export type AlarmThreshold = "data_request_d5" | "redact_d10";

export interface TriggerSlaAlarmArgs {
  request: LgpdRequest;
  threshold: AlarmThreshold;
  organizationDpoEmail?: string | null;

  organizationName?: string | null;

  marca: OutputBranding;

  country: string | null;
}

export interface TriggerSlaAlarmResult {
  alarmed: boolean;
  sentry: boolean;
  email: boolean;
  reason?: string;
}

const DEDUP_MS = 24 * 60 * 60 * 1_000; // 24 h

export async function triggerSlaAlarm(
  args: TriggerSlaAlarmArgs,
): Promise<TriggerSlaAlarmResult> {
  const { request, threshold, organizationDpoEmail, organizationName, marca: brand } = args;
  const profile = countryProfile(args.country);
  const inBrazil = profile.codigo === DEFAULT_COUNTRY;

  // 1. 24-hour dedup guard
  const lastAlarmRaw = request.request_payload?.last_alarm_at;
  if (lastAlarmRaw && typeof lastAlarmRaw === "string") {
    const lastAlarmMs = new Date(lastAlarmRaw).getTime();
    if (!Number.isNaN(lastAlarmMs) && Date.now() - lastAlarmMs < DEDUP_MS) {
      return { alarmed: false, sentry: false, email: false, reason: "dedup_24h" };
    }
  }



  const now = new Date();
  const daysOverdue = calculateDaysOverdue(request.due_at, now);

  const daysToDue = daysUntilDeadline(request.due_at, now);

  // 3. Sentry warning — zero PII in payload
  let sentryOk = false;
  try {
    Sentry.captureMessage("LGPD SLA threshold reached", {
      level: "warning",
      tags: {
        request_id: request.id,
        organization_id: request.organization_id,
        request_type: request.request_type,
        threshold,
      },
      extra: {
        received_at: request.received_at,
        due_at: request.due_at,
        attempts: request.attempts,
        days_overdue: daysOverdue,
        status: request.status,
      },
    });
    sentryOk = true;
  } catch (err) {
    console.warn("[lgpd-sla-alarm] Sentry.captureMessage failed", err);
  }

  // 4. Email DPO
  const recipientEmail =
    organizationDpoEmail || (await installationValue("LGPD_DPO_EMAIL")).valor;
  let emailOk = false;

  if (!recipientEmail) {
    console.warn("[lgpd-sla-alarm] dpo_email_missing — skipping email for request", request.id);
  } else {
    try {
      const shortId = request.id.slice(0, 8);
      const orgName = escapeHtml(organizationName || brand.nome);
      const appUrl = env.NEXT_PUBLIC_APP_URL;


      const requestUrl = `${appUrl}/lgpd/pedido/${request.id}`;



      const language = "en";
      const t = (textLocal: string) => translate(textLocal, "en");


      const ofStore = !inBrazil && request.request_type === "store_redact";


      const tag = inBrazil
        ? "[LGPD]"
        : ofStore
          ? t("[Store erasure]")
          : t("[Data subject request]");


      const monthLegalExpired = monthLegalOfRequestExpired(request.received_at, now);
      const outsideBrazilFooter = ofStore
        ? t("System internal deadline.")
        : outsideBrazilInternalDeadline(profile, monthLegalExpired, t);


      const label = "Right exercised";
      const footerHtml = inBrazil
        ? `${label}: LGPD Law No. 13,709/2018, Art. 18. Mandatory SLA under current regulations.`
        : outsideBrazilFooter;
      const footerText = inBrazil
        ? `${label}: LGPD Law No. 13,709/2018, Art. 18.`
        : outsideBrazilFooter;

      const subject = `${tag} ${t("Request {id} close to the deadline").replace("{id}", shortId)}`;

      const thresholdLabel =
        threshold === "data_request_d5"
          ? t("D+5 (data access)")
          : t("D+10 (anonymization/deletion)");



      const dueFmt = deadlineInBrazil(request.due_at) ?? new Date(request.due_at).toISOString().slice(0, 10);



      const sourceRaw = organizationName || brand.nome;
      const templateOfPhrase = inBrazil
        ? "The LGPD request {id} from {org} reached the threshold {limiar}."
        : t("Request {id} from {org} reached the {limiar} threshold.");


      const phraseHtml = templateOfPhrase
        .replace("{id}", `<strong>#${shortId}</strong>`)
        .replace("{limiar}", `<strong>${thresholdLabel}</strong>`)
        .replace("{org}", () => `<strong>${orgName}</strong>`);
      const phraseText = templateOfPhrase
        .replace("{id}", `#${shortId}`)
        .replace("{limiar}", thresholdLabel)
        .replace("{org}", () => sourceRaw);


      const noteOfDelay = t("This request is {n} day(s) overdue.").replace(
        "{n}",
        String(daysOverdue),
      );
      const overdueNote =
        daysOverdue > 0
          ? `<p style="color:#dc2626;font-weight:600;">⚠ ${noteOfDelay}</p>`
          : `<p>${t("The deadline is {data}.").replace("{data}", `<strong>${dueFmt}</strong>`)}</p>`;


      const noteOfDeadlineText = daysOverdue > 0 ? noteOfDelay : t("Deadline: {data}.").replace("{data}", dueFmt);

      const html = `<!doctype html>
<html lang="${language}">
<body style="font-family:-apple-system,Helvetica,Arial,sans-serif;color:${OUTPUT_NEUTRALS.texto};line-height:1.5;max-width:560px;margin:0 auto;padding:24px;">
  <h2 style="margin:0 0 12px;font-size:18px;">${tag} ${t("SLA alert — Request {id}").replace("{id}", `#${shortId}`)}</h2>
  <p>${t("Hello,")}</p>
  <p>${phraseHtml}</p>
  ${overdueNote}
  <p>${t("Current status:")} <code>${request.request_type}</code> / <code>${request.status}</code></p>
  <p style="margin:24px 0;">
    <a href="${requestUrl}" style="background:${brand.accent};color:${brand.accentFg};padding:10px 18px;border-radius:6px;text-decoration:none;display:inline-block;">${t("View request in the dashboard")}</a>
  </p>
  <p style="font-size:12px;color:${OUTPUT_NEUTRALS.suave};">${footerHtml}</p>
</body>
</html>`;


      const text = `${tag} ${t("SLA alert — Request {id}").replace("{id}", `#${shortId}`)}

${phraseText}
${noteOfDeadlineText}

${t("Status:")} ${request.request_type} / ${request.status}

${t("Go to:")} ${requestUrl}

${footerText}`;

      const result = await sendEmail({
        to: recipientEmail,
        subject,
        html,
        text,
        fromName: brand.nome,
        tags: [
          { name: "kind", value: "lgpd_sla_alarm" },
          { name: "threshold", value: threshold },
          { name: "request_short", value: shortId },
        ],
      });

      emailOk = result.ok;
      if (!result.ok) {
        console.warn("[lgpd-sla-alarm] email send failed", result.error, result.details);
      }
    } catch (err) {
      console.warn("[lgpd-sla-alarm] email exception", err);
    }
  }

  // 5. Update request_payload.last_alarm_at (programmatic org filter)
  try {
    const supabaseAdmin = createAdminClient();
    const { error } = await supabaseAdmin.rpc("jsonb_set_last_alarm_at", {
      p_id: request.id,
      p_organization_id: request.organization_id,
    });

    // RPC may not exist yet — fall back to raw update
    if (error) {
      await supabaseAdmin
        .from("lgpd_requests")
        .update({
          request_payload: {
            ...((request.request_payload as Record<string, unknown>) ?? {}),
            last_alarm_at: new Date().toISOString(),
          },
        })
        .eq("id", request.id)
        .eq("organization_id", request.organization_id); // programmatic filter — never from body
    }
  } catch (err) {
    console.warn("[lgpd-sla-alarm] failed to update last_alarm_at", err);
  }

  // 6. Audit
  const alarmed = sentryOk || emailOk;
  try {
    await audit({
      action: "lgpd.sla_alarm_triggered",
      organizationId: request.organization_id,
      resourceType: "lgpd_request",
      resourceId: request.id,
      bypassedRls: true,
      metadata: {
        threshold,
        days_to_due: daysToDue,
        sentry: sentryOk,
        email: emailOk,
      },
    });
  } catch (err) {
    console.warn("[lgpd-sla-alarm] audit write failed", err);
  }

  return { alarmed, sentry: sentryOk, email: emailOk };
}


function outsideBrazilInternalDeadline(
  profile: CountryProfile,
  monthLegalExpired: boolean,
  t: (text: string) => string,
): string {
  const rgpd = profile.lei?.nome === "RGPD" && lawCitation(profile) !== null;
  if (!rgpd) return t("System internal deadline, shorter than the legal deadline.");
  if (monthLegalExpired) return t("The GDPR Art. 12(3) deadline (one month) has passed.");
  return t("System internal deadline, shorter than the legal deadline (GDPR: one month, Art. 12(3)).");
}


function monthLegalOfRequestExpired(receivedAt: string | null | undefined, now: Date): boolean {
  const lastDay = lastDayOfMonthLegal(receivedAt);
  if (lastDay === null) return false;


  return calculateDaysOverdue(lastDay, now) > 0;
}


function lastDayOfMonthLegal(receivedAt: string | null | undefined): string | null {
  if (!receivedAt) return null;
  const receivedMs = Date.parse(receivedAt);
  if (!Number.isFinite(receivedMs)) return null;
  const received = new Date(receivedMs);
  const last = new Date(receivedMs);
  last.setUTCMonth(last.getUTCMonth() + 1);
  if (last.getUTCDate() !== received.getUTCDate()) {


    last.setUTCDate(0);
  }
  return deadlineDay(last);
}


function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
