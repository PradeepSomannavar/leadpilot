/** Ação `send_email` (#2726) — o e-mail como SAÍDA das regras. */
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

/**
 * Teto de e-mails de automação por organização, por janela. O remetente é da
 * INSTALAÇÃO (compartilhado entre empresas), então uma regra desgovernada de …
 */
export const LIMITE_DE_EMAILS_POR_JANELA = 200;
export const JANELA_DO_LIMITE_SEG = 3600;

const baldeDaOrg = (ctx: ActionCtx) => `automacao-email:${ctx.organizationId}`;

async function postponeUntil(ctx: ActionCtx): Promise<string | null> {
  const enviados = await peekRateLimit(baldeDaOrg(ctx), JANELA_DO_LIMITE_SEG);
  if (enviados < LIMITE_DE_EMAILS_POR_JANELA) return null;
  const janelaMs = JANELA_DO_LIMITE_SEG * 1000;
  return new Date((Math.floor(Date.now() / janelaMs) + 1) * janelaMs).toISOString();
}

/** Quem recebe: o contato, o responsável do negócio, uma pessoa da equipe ou um endereço gravado na regra. */
type Destinatario = "contato" | "dono_do_lead" | "membro_da_equipe" | "fixo";

/**
 * Endereço com cara de endereço. NÃO é validação de entregabilidade — é o
 * piso: `to:
 */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function emailValido(valor: unknown): string | null {
  if (typeof valor !== "string") return null;
  const limpo = valor.trim();
  return EMAIL.test(limpo) ? limpo : null;
}

interface ContatoDoContexto {
  id: string;
  is_blocked?: boolean;
  email?: string | null;
  consent?: unknown;
}

/** O veredito do destinatário — o `motivo` é o que vira `detail.reason`. */
type DestinatarioResolvido = { ok: true; endereco: string } | { ok: false; motivo: string };

/** PARA QUEM este envio sai, com as recusas na frente. */
async function resolverDestinatario(
  ctx: ActionCtx,
  destinatario: Destinatario,
  fixo: string,
  membroId: string,
): Promise<DestinatarioResolvido> {
  if (destinatario === "fixo") return { ok: true, endereco: fixo };

  if (destinatario === "membro_da_equipe") {
    if (membroId === "") return { ok: false, motivo: "sem_membro" };
    // O VÍNCULO, conferido AGORA (#2794). A regra é salva uma vez e dispara
    // para sempre;
    const { data: membro, error: erroDaConsulta } = await ctx.admin
      .from("user_organizations")
      .select("user_id")
      .eq("organization_id", ctx.organizationId)
      .eq("user_id", membroId)
      .is("revoked_at", null)
      .maybeSingle();
    // Consulta que não voltou não é "não é membro": não envia, e diz que foi a
    // consulta (frase de `membro_indeterminado`), não a configuração.
    if (erroDaConsulta) return { ok: false, motivo: "membro_indeterminado" };
    if (!membro) return { ok: false, motivo: "membro_fora_da_equipe" };
    try {
      const { data } = await ctx.admin.auth.admin.getUserById(membroId);
      const email = emailValido(data?.user?.email);
      return email ? { ok: true, endereco: email } : { ok: false, motivo: "membro_sem_email" };
    } catch {
      // Mesma tolerância do caminho do dono: o acesso da pessoa nunca derruba o
      // envio inteiro — aqui ele só não tem endereço para mandar.
      return { ok: false, motivo: "membro_sem_email" };
    }
  }

  if (destinatario === "dono_do_lead") {
    const lead = ctx.context.lead as { owner_user_id?: string | null } | undefined;
    const ownerId = typeof lead?.owner_user_id === "string" ? lead.owner_user_id : null;
    if (!ownerId) return { ok: false, motivo: "dono_sem_email" };
    // Só quem ainda é da equipe recebe: revogar um membro não limpa
    // `crm_leads.owner_user_id`, então o responsável gravado pode ser um …
    const { data: membro, error: erroDaConsulta } = await ctx.admin
      .from("user_organizations")
      .select("user_id")
      .eq("organization_id", ctx.organizationId)
      .eq("user_id", ownerId)
      .is("revoked_at", null)
      .maybeSingle();
    // Consulta que não voltou não é "não é membro": não envia, e diz que foi a
    // consulta (frase de `membro_indeterminado`), não a configuração.
    if (erroDaConsulta) return { ok: false, motivo: "membro_indeterminado" };
    if (!membro) return { ok: false, motivo: "dono_fora_da_equipe" };
    try {
      const { data } = await ctx.admin.auth.admin.getUserById(ownerId);
      const email = emailValido(data?.user?.email);
      return email ? { ok: true, endereco: email } : { ok: false, motivo: "dono_sem_email" };
    } catch {
      // Mesma tolerância de `call-webhook.ts`: o apelido/contato do dono nunca
      // derruba o envio inteiro — aqui ele só não tem endereço para mandar.
      return { ok: false, motivo: "dono_sem_email" };
    }
  }

  const contact = ctx.context.contact as ContatoDoContexto | undefined;
  if (!contact) return { ok: false, motivo: "no_contact" };
  if (contact.is_blocked) return { ok: false, motivo: "contact_blocked" };
  // Recusa registrada — não "grant ausente". Ver `guarda-do-contato.ts`. Nos dois formatos.
  if (recusaRegistrada(contact.consent)) return { ok: false, motivo: "consent_declined" };
  const email = emailValido(contact.email);
  return email ? { ok: true, endereco: email } : { ok: false, motivo: "no_email" };
}

/** O CÓDIGO da falha que vai para a tela, um por vocabulário do provedor. */
function codigoDaFalha(erro: EmailDeliveryError | undefined): string {
  switch (erro) {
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

/** Códigos de falha já registrados neste processo — sem isto, um banco fora do ar enche o log. */
const avisosDeRemetenteRegistrados = new Set<string>();

/** O REMETENTE com que este e-mail sai (#3287, fatia 1). */
async function remetenteDaAutomacao(ctx: ActionCtx): Promise<RemetenteDaOrganizacao> {
  const { data, error } = await ctx.admin
    .from("organizations")
    .select("settings")
    .eq("id", ctx.organizationId)
    .maybeSingle();
  if (error) {
    // Recusa que NÃO derruba o envio: o e-mail sai como sempre saiu, e o motivo
    // fica no log — mesma disciplina de `lib/branding/saida.ts`, onde a leitura …
    if (!avisosDeRemetenteRegistrados.has(error.code ?? "?")) {
      avisosDeRemetenteRegistrados.add(error.code ?? "?");
      logger.warn("remetente da automação: não deu para ler a organização; vale o remetente da plataforma", {
        codigo: error.code,
        detalhe: error.message,
      });
    }
    return SEM_REMETENTE_DA_ORGANIZACAO;
  }
  return remetenteDaOrganizacaoDeSettings((data as { settings?: unknown } | null)?.settings ?? null);
}

function escaparHtml(texto: string): string {
  return texto
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** O corpo nos DOIS formatos que a tela oferece. */
function corpoParaHtml(corpo: string, formato: string): string {
  if (formato === "html") return corpo;
  return escaparHtml(corpo).replace(/\n/g, "<br />\n");
}

function corpoParaTexto(corpo: string, formato: string): string {
  if (formato === "texto") return corpo;
  return corpo.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

/** O contexto das variáveis do envio: o do evento, mais `{{resumo}}`. */
async function contextoDoEnvio(
  ctx: ActionCtx,
  assunto: string,
  corpo: string,
): Promise<Record<string, unknown>> {
  const usaResumo =
    /\{\{\s*resumo\s*\}\}/.test(assunto) || /\{\{\s*resumo\s*\}\}/.test(corpo);
  if (!usaResumo) return ctx.context;

  const resumo = await carregarResumoParaAEquipe({
    admin: ctx.admin,
    organizationId: ctx.organizationId,
    regra: ctx.ruleName,
    contexto: ctx.context,
  });
  return resumo === null ? ctx.context : { ...ctx.context, resumo };
}

async function execute(
  ctx: ActionCtx,
  config: Record<string, unknown>,
): Promise<ActionResultDetail> {
  const bruto = config.destinatario;
  const destinatario: Destinatario | null =
    bruto === "contato" ||
    bruto === "dono_do_lead" ||
    bruto === "membro_da_equipe" ||
    bruto === "fixo"
      ? bruto
      : null;
  const assunto = typeof config.assunto === "string" ? config.assunto.trim() : "";
  const corpo = typeof config.corpo === "string" ? config.corpo.trim() : "";
  const formato = config.formato === "html" ? "html" : "texto";
  const fixo = typeof config.email_fixo === "string" ? config.email_fixo.trim() : "";
  const membroId = typeof config.membro_id === "string" ? config.membro_id.trim() : "";

  // Mesma recusa de `send-whatsapp.ts`: sem o essencial a regra não roda, e
  // dizer "failed silencioso" aqui deixaria quem opera procurando o transporte.
  const semDestino =
    !destinatario ||
    !assunto ||
    !corpo ||
    (destinatario === "fixo" && !fixo) ||
    (destinatario === "membro_da_equipe" && !membroId);
  if (semDestino) {
    return { type: "send_email", status: "failed", error: "missing_config" };
  }

  const para = await resolverDestinatario(ctx, destinatario, fixo, membroId);
  if (!para.ok) {
    return { type: "send_email", status: "skipped", detail: { reason: para.motivo } };
  }

  const contexto = await contextoDoEnvio(ctx, assunto, corpo);
  // #3687 — `{{saudacao}}` resolve no instante do envio (o mesmo das outras
  // telas). Sem o token no texto, nenhuma leitura extra: `undefined`.
  const agora = await instanteDoEnvio(ctx.admin, ctx.organizationId, assunto, corpo);
  const assuntoPronto = renderTemplate(assunto, contexto, undefined, agora);
  const corpoPronto = renderTemplate(corpo, contexto, undefined, agora);
  // No HTML, cada valor de fora (contato, negócio) entra como texto.
  const corpoHtml =
    formato === "html" ? renderTemplate(corpo, contexto, escaparHtml, agora) : corpoPronto;

  // A consulta do `postponeUntil` é só o atalho; quem decide é esta contagem.
  // `skipped`, não `postponed`:
  const teto = await checkRateLimit(baldeDaOrg(ctx), LIMITE_DE_EMAILS_POR_JANELA, JANELA_DO_LIMITE_SEG);
  if (!teto.allowed) {
    return { type: "send_email", status: "skipped", detail: { reason: "email_limite_atingido", destinatario } };
  }
  // Depois do teto, de propósito: recusa por limite não paga a leitura do
  // `settings` da organização. Quem não vai enviar não precisa saber o remetente.
  const remetente = await remetenteDaAutomacao(ctx);
  const pedido = {
    to: para.endereco,
    subject: assuntoPronto,
    html: corpoParaHtml(corpoHtml, formato),
    text: corpoParaTexto(corpoPronto, formato),
    // O remetente da ORGANIZAÇÃO (#3287, fatia 1): quando ela configurou um
    // nome de exibição e/ou um "responder para", o e-mail da automação sai com …
    ...(remetente.fromName ? { fromName: remetente.fromName } : {}),
    ...(remetente.replyTo ? { replyTo: remetente.replyTo } : {}),
    // Mesma tag da cobrança, com o valor que diz de ONDE veio: no painel da
    // Resend dá para separar o envio de automação do convite de equipe.
    tags: [{ name: "origem", value: "automacao" }],
  };
  // DE QUEM o e-mail sai (#3287, fatia da conta própria): se a organização
  // conectou a CONTA Resend DELA, este envio sai por ela — o domínio no `From:` …
  let conta;
  try {
    conta = await carregarContaResend(ctx.admin, ctx.organizationId);
  } catch {
    return {
      type: "send_email",
      status: "failed",
      error: "conta_de_email_indisponivel",
      detail: { destinatario, via: "resend" },
    };
  }
  const resultado = conta
    ? { ...(await enviarPelaContaDaOrganizacao(conta, pedido)), via: "resend" as const }
    : await sendEmail(pedido);

  const base = { destinatario, via: resultado.via ?? null };
  if (!resultado.ok) {
    return {
      type: "send_email",
      status: "failed",
      error: codigoDaFalha(resultado.error),
      // A frase do provedor é detalhe TÉCNICO (aba Atividade mostra em corpo
      // menor):
      detail: { ...base, error: resultado.details ?? null },
    };
  }
  return {
    type: "send_email",
    status: "success",
    detail: { ...base, email_id: resultado.id ?? null },
  };
}

registerAction({ type: "send_email", postponeUntil, execute });
