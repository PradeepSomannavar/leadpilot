
import { registerAction } from "@/lib/automation/actions";
import type { ActionCtx, ActionResultDetail } from "@/lib/automation/types";
import { carregarResumoParaAEquipe } from "@/lib/automation/resumo-do-evento";
import { instanteDoEnvio } from "@/lib/automation/instante-do-envio";
import { renderTemplate } from "@/lib/automation/template";
import {
  remetenteDaOrganizacaoDeSettings,
  SEM_REMETENTE_DA_ORGANIZACAO,
  type RemetenteDaOrganizacao,
} from "@/lib/email/remetente-da-organizacao";
import {
  carregarContaResend,
  enviarPelaContaDaOrganizacao,
} from "@/lib/email/resend-da-organizacao";
import { sendEmail, type EmailDeliveryError } from "@/lib/email/roteador";
import { logger } from "@/lib/logger";
import { recusaRegistrada } from "@/lib/lgpd/recusa-registrada";
import { checkRateLimit, peekRateLimit } from "@/lib/ai/dispatcher/rate-limit";


export const LIMITE_DE_EMAILS_POR_JANELA = 200;
export const JANELA_DO_LIMITE_SEG = 3600;

const bucketOfOrg = (ctx: ActionCtx) => `automacao-email:${ctx.organizationId}`;

async function postponeUntil(ctx: ActionCtx): Promise<string | null> {
  const sent = await peekRateLimit(bucketOfOrg(ctx), JANELA_DO_LIMITE_SEG);
  if (sent < LIMITE_DE_EMAILS_POR_JANELA) return null;
  const windowMs = JANELA_DO_LIMITE_SEG * 1000;
  return new Date((Math.floor(Date.now() / windowMs) + 1) * windowMs).toISOString();
}


type Recipient = "contato" | "dono_do_lead" | "membro_da_equipe" | "fixo";


const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function emailValid(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const clean = value.trim();
  return EMAIL.test(clean) ? clean : null;
}

interface ContextContact {
  id: string;
  is_blocked?: boolean;
  email?: string | null;
  consent?: unknown;
}


type ResolvedRecipient = { ok: true; endereco: string } | { ok: false; motivo: string };


async function resolveRecipient(
  ctx: ActionCtx,
  recipient: Recipient,
  fixed: string,
  memberId: string,
): Promise<ResolvedRecipient> {
  if (recipient === "fixo") return { ok: true, endereco: fixed };

  if (recipient === "membro_da_equipe") {
    if (memberId === "") return { ok: false, motivo: "sem_membro" };


    const { data: member, error: errorOfQuery } = await ctx.admin
      .from("user_organizations")
      .select("user_id")
      .eq("organization_id", ctx.organizationId)
      .eq("user_id", memberId)
      .is("revoked_at", null)
      .maybeSingle();


    if (errorOfQuery) return { ok: false, motivo: "membro_indeterminado" };
    if (!member) return { ok: false, motivo: "membro_fora_da_equipe" };
    try {
      const { data } = await ctx.admin.auth.admin.getUserById(memberId);
      const email = emailValid(data?.user?.email);
      return email ? { ok: true, endereco: email } : { ok: false, motivo: "membro_sem_email" };
    } catch {


      return { ok: false, motivo: "membro_sem_email" };
    }
  }

  if (recipient === "dono_do_lead") {
    const lead = ctx.context.lead as { owner_user_id?: string | null } | undefined;
    const ownerId = typeof lead?.owner_user_id === "string" ? lead.owner_user_id : null;
    if (!ownerId) return { ok: false, motivo: "dono_sem_email" };


    const { data: member, error: errorOfQuery } = await ctx.admin
      .from("user_organizations")
      .select("user_id")
      .eq("organization_id", ctx.organizationId)
      .eq("user_id", ownerId)
      .is("revoked_at", null)
      .maybeSingle();


    if (errorOfQuery) return { ok: false, motivo: "membro_indeterminado" };
    if (!member) return { ok: false, motivo: "dono_fora_da_equipe" };
    try {
      const { data } = await ctx.admin.auth.admin.getUserById(ownerId);
      const email = emailValid(data?.user?.email);
      return email ? { ok: true, endereco: email } : { ok: false, motivo: "dono_sem_email" };
    } catch {


      return { ok: false, motivo: "dono_sem_email" };
    }
  }

  const contact = ctx.context.contact as ContextContact | undefined;
  if (!contact) return { ok: false, motivo: "no_contact" };
  if (contact.is_blocked) return { ok: false, motivo: "contact_blocked" };

  if (recusaRegistrada(contact.consent)) return { ok: false, motivo: "consent_declined" };
  const email = emailValid(contact.email);
  return email ? { ok: true, endereco: email } : { ok: false, motivo: "no_email" };
}


function codeOfFailure(errorLocal: EmailDeliveryError | undefined): string {
  switch (errorLocal) {
    case "not_configured":
      return "email_nao_configurado";
    case "rate_limited":
      return "email_limite_atingido";
    case "sender_rejected":
      return "remetente_recusado";
    case "dominio_nao_verificado":
      return "dominio_nao_verificado";
    default:
      return "email_recusado";
  }
}


const noticesOfSenderRecorded = new Set<string>();


async function senderOfAutomation(ctx: ActionCtx): Promise<RemetenteDaOrganizacao> {
  const { data, error } = await ctx.admin
    .from("organizations")
    .select("settings")
    .eq("id", ctx.organizationId)
    .maybeSingle();
  if (error) {


    if (!noticesOfSenderRecorded.has(error.code ?? "?")) {
      noticesOfSenderRecorded.add(error.code ?? "?");
      logger.warn("remetente da automação: não deu para ler a organização; vale o remetente da plataforma", {
        codigo: error.code,
        detalhe: error.message,
      });
    }
    return SEM_REMETENTE_DA_ORGANIZACAO;
  }
  return remetenteDaOrganizacaoDeSettings((data as { settings?: unknown } | null)?.settings ?? null);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}


function bodyToHtml(body: string, format: string): string {
  if (format === "html") return body;
  return escapeHtml(body).replace(/\n/g, "<br />\n");
}

function bodyToText(body: string, format: string): string {
  if (format === "texto") return body;
  return body.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}


async function contextOfSending(
  ctx: ActionCtx,
  subject: string,
  body: string,
): Promise<Record<string, unknown>> {
  const usesSummary =
    /\{\{\s*resumo\s*\}\}/.test(subject) || /\{\{\s*resumo\s*\}\}/.test(body);
  if (!usesSummary) return ctx.context;

  const summary = await carregarResumoParaAEquipe({
    admin: ctx.admin,
    organizationId: ctx.organizationId,
    regra: ctx.ruleName,
    contexto: ctx.context,
  });
  return summary === null ? ctx.context : { ...ctx.context, resumo: summary };
}

async function execute(
  ctx: ActionCtx,
  config: Record<string, unknown>,
): Promise<ActionResultDetail> {
  const raw = config.destinatario;
  const recipient: Recipient | null =
    raw === "contato" ||
    raw === "dono_do_lead" ||
    raw === "membro_da_equipe" ||
    raw === "fixo"
      ? raw
      : null;
  const subject = typeof config.assunto === "string" ? config.assunto.trim() : "";
  const body = typeof config.corpo === "string" ? config.corpo.trim() : "";
  const format = config.formato === "html" ? "html" : "texto";
  const fixed = typeof config.email_fixo === "string" ? config.email_fixo.trim() : "";
  const memberId = typeof config.membro_id === "string" ? config.membro_id.trim() : "";



  const withoutDestination =
    !recipient ||
    !subject ||
    !body ||
    (recipient === "fixo" && !fixed) ||
    (recipient === "membro_da_equipe" && !memberId);
  if (withoutDestination) {
    return { type: "send_email", status: "failed", error: "missing_config" };
  }

  const para = await resolveRecipient(ctx, recipient, fixed, memberId);
  if (!para.ok) {
    return { type: "send_email", status: "skipped", detail: { reason: para.motivo } };
  }

  const context = await contextOfSending(ctx, subject, body);


  const now = await instanteDoEnvio(ctx.admin, ctx.organizationId, subject, body);
  const subjectReady = renderTemplate(subject, context, undefined, now);
  const bodyReady = renderTemplate(body, context, undefined, now);

  const bodyHtml =
    format === "html" ? renderTemplate(body, context, escapeHtml, now) : bodyReady;



  const limit = await checkRateLimit(bucketOfOrg(ctx), LIMITE_DE_EMAILS_POR_JANELA, JANELA_DO_LIMITE_SEG);
  if (!limit.allowed) {
    return { type: "send_email", status: "skipped", detail: { reason: "email_limite_atingido", destinatario: recipient } };
  }


  const sender = await senderOfAutomation(ctx);
  const request = {
    to: para.endereco,
    subject: subjectReady,
    html: bodyToHtml(bodyHtml, format),
    text: bodyToText(bodyReady, format),


    ...(sender.fromName ? { fromName: sender.fromName } : {}),
    ...(sender.replyTo ? { replyTo: sender.replyTo } : {}),


    tags: [{ name: "origem", value: "automacao" }],
  };


  let account;
  try {
    account = await carregarContaResend(ctx.admin, ctx.organizationId);
  } catch {
    return {
      type: "send_email",
      status: "failed",
      error: "conta_de_email_indisponivel",
      detail: { destinatario: recipient, via: "resend" },
    };
  }
  const result = account
    ? { ...(await enviarPelaContaDaOrganizacao(account, request)), via: "resend" as const }
    : await sendEmail(request);

  const base = { destinatario: recipient, via: result.via ?? null };
  if (!result.ok) {
    return {
      type: "send_email",
      status: "failed",
      error: codeOfFailure(result.error),


      detail: { ...base, error: result.details ?? null },
    };
  }
  return {
    type: "send_email",
    status: "success",
    detail: { ...base, email_id: result.id ?? null },
  };
}

registerAction({ type: "send_email", postponeUntil, execute });
