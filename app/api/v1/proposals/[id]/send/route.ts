import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { deferUntilWindowOpens } from "@/lib/automation/janela-do-canal";
import { checkDailyLimit, spaceOutSend } from "@/lib/automation/throttle";
import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { alocarNumero } from "@/lib/propostas/numeracao";
import { decidirVersao } from "@/lib/propostas/versao";
import { salvarPdfDaProposta } from "@/lib/propostas/storage";
import { montarPdfDaProposta } from "@/lib/propostas/pdf-da-proposta";
import { montarDocumentoDaProposta } from "@/lib/propostas/documento/documento-da-proposta";
import { rotuloDoContato } from "@/lib/contacts/rotulo-do-contato";
import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import { agendaRetornoNoCrm } from "@/lib/followup/retorno-crm";
import { buscarPadroesDaOrganizacao } from "@/lib/propostas/padroes-da-organizacao";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { traduzir } from "@/lib/i18n/dicionario";
import { sePropostasDesligadas } from "@/lib/propostas/porta";
import { resolverAvisoDeRevisaoSeProntaOuEncerrada } from "@/lib/propostas/aviso-de-revisao";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

/**
 * N2 — translates the scheduling rejection code into a human-readable message
 * for the timeline (`proposal_followup_skipped`).
 */
function motivoDaRecusa(codigo: string): string {
  if (codigo === "instante_fora_da_janela") return "the calculated date falls outside the allowed scheduling window";
  if (codigo === "instante_no_passado") return "the calculated date has already passed";
  if (codigo === "instante_invalido") return "the calculated date is invalid";
  if (codigo === "negocio_nao_encontrado") return "the deal wasn't found";
  if (codigo === "negocio_sem_contato") return "the deal has no linked contact";
  if (codigo === "cliente_nao_encontrado") return "the contact wasn't found";
  return codigo;
}

export async function POST(_req: NextRequest, ctx: Ctx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "crm_proposals" });
  if (!authz.ok) return authz.response;
  const disabledResponse = await sePropostasDesligadas(authz.org.orgId, requestId);
  if (disabledResponse) return disabledResponse;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { id } = await ctx.params;
  const admin = createAdminClient();

  const { data: proposal } = await admin
    .from("crm_proposals")
    .select("*")
    .eq("organization_id", authz.org.orgId)
    .eq("id", id)
    .maybeSingle();
  if (!proposal) return fail("not_found", t("Proposal not found."), 404, { requestId });

  // Use this call for validation: it throws for any status other than
  // `rascunho`, and the catch below converts it to 409.
  try {
    decidirVersao(proposal as never);
  } catch {
    return fail("proposal_context_stale", t("This proposal can't be sent in this state."), 409, { requestId });
  }

  const { data: items } = await admin
    .from("crm_proposal_items")
    .select("*")
    .eq("organization_id", authz.org.orgId)
    .eq("proposal_id", id)
    .order("position");
  if (!items || items.length === 0) {
    return fail("validation_failed", t("The proposal has no items."), 422, { requestId });
  }

  // §5.2 — sending is rejected if any item has no price; include the list.
  if (proposal.pricing_status === "missing") {
    const withoutPrice = items
      .filter((it) => (it as { preco_unitario_cents: number | null }).preco_unitario_cents === null)
      .map((it) => (it as { descricao: string }).descricao);
    return fail(
      "validation_failed",
      t(`Item with no price set: ${withoutPrice.join(", ")}. Set the price before sending.`),
      422,
      { requestId },
    );
  }

  // C1 from the 27/09 spec — without a CONFIRMED template, there is no document.
  if (!proposal.template_slug) {
    return fail("validation_failed", t("Choose and confirm the proposal's template before sending."), 422, { requestId });
  }

  // §7 item 2 of the spec — sending a document full of "[to be determined]"
  // is worse than not sending one.
  const { data: contactForDocument } = proposal.template_slug && proposal.contact_id
    ? await admin
        .from("contacts")
        .select("name, display_name")
        .eq("organization_id", authz.org.orgId)
        .eq("id", proposal.contact_id)
        .maybeSingle()
    : { data: null };
  const document = await montarDocumentoDaProposta(admin, authz.org.orgId, proposal as never, contactForDocument ?? null);
  if (document && document.camposFaltando.length > 0) {
    return fail(
      "validation_failed",
      t("{n} document field(s) are missing before sending: {lista}. Open the proposal and fill them in.")
        .replace("{n}", String(document.camposFaltando.length))
        .replace("{lista}", document.camposFaltando.map((c) => t(c.rotulo)).join(", ")),
      422,
      { requestId },
    );
  }

  // D5, final item in the table: the proposal stores the conversation from
  // the turn that created it (Task 7). Prefer THAT conversation; use the fallback
  // only when the proposal has no saved conversation.
  const { data: conversation } = proposal.conversation_id
    ? await admin
        .from("conversations")
        .select("id, channel_session_id")
        .eq("organization_id", authz.org.orgId)
        .eq("id", proposal.conversation_id)
        .eq("contact_id", proposal.contact_id)
        .maybeSingle()
    : await admin
        .from("conversations")
        .select("id, channel_session_id")
        .eq("organization_id", authz.org.orgId)
        .eq("contact_id", proposal.contact_id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
  if (!conversation) return fail("validation_failed", t("No conversation with this contact to send to."), 422, { requestId });

  // ─── THROTTLE FIRST — before allocating a number or generating a PDF (fix 1/2) ───
  const outsideWindow = await deferUntilWindowOpens(admin, authz.org.orgId, conversation.channel_session_id);
  if (outsideWindow) {
    return fail("validation_failed", t("Outside the configured sending hours. Try again later."), 422, { requestId });
  }
  const dailyLimit = await checkDailyLimit(admin, authz.org.orgId, conversation.channel_session_id);
  if (!dailyLimit.allowed) {
    return fail("validation_failed", t("This connection's daily message limit has been reached."), 422, { requestId });
  }

  // `maybeSingle` — D10: an orphaned proposal (null lead_id/contact_id) must
  // not break sending a v2 with a "row not found" error.
  const { data: lead } = proposal.lead_id
    ? await admin
        .from("crm_leads")
        .select("id, contact_id, value_cents")
        .eq("organization_id", authz.org.orgId)
        .eq("id", proposal.lead_id)
        .maybeSingle()
    : { data: null };
  const { data: contact } = await admin
    .from("contacts")
    .select("name, display_name, email, phone_number")
    .eq("organization_id", authz.org.orgId)
    .eq("id", proposal.contact_id)
    .maybeSingle();

  // C4/D4: only `rascunho` reaches this point (`decidirVersao` throws for
  // every other status, producing the 409 above).
  const targetProposal = proposal;

  // ─── Set `enviando` and allocate a number (D3+D9) — reserve the number on
  // entering `enviando`, not when delivery is confirmed ───
  let numberAndYear: { numero: number; ano: number };
  if (targetProposal.numero != null && targetProposal.ano != null) {
    // Retry after a previous failure (D3): the number was already reserved
    // and RETAINED when returning to draft; calling the counter again would spend another.
    numberAndYear = { numero: targetProposal.numero, ano: targetProposal.ano };
    await admin.from("crm_proposals")
      .update({ status: "enviando", ultima_falha_envio: null })
      .eq("organization_id", authz.org.orgId).eq("id", targetProposal.id);
  } else {
    numberAndYear = await alocarNumero(admin, { orgId: authz.org.orgId, propostaId: targetProposal.id });
    await admin.from("crm_proposals")
      .update({ status: "enviando", ultima_falha_envio: null })
      .eq("organization_id", authz.org.orgId).eq("id", targetProposal.id);
  }

  const recipientName = rotuloDoContato(contact, t);

  // M5 — snapshot of the template/document used for this send (spec §5.5).
  const templateSnapshot: unknown = document ? document.modelo : null;
  const renderedSnapshot: unknown = document
    ? { secoes: document.secoes, variaveisFaltando: document.pendencias }
    : null;

  // Saving the message's media path is also a "failure at any step" (D3,
  // point 3). Without this try/catch, the proposal could remain stuck in
  // `enviando` until cron runs.
  let pdfPath: string;
  let signedUrl: string;
  let message: Awaited<ReturnType<typeof sendMessageHandler>>;
  try {
    // PDF generation uses the SAME function called by the UI preview
    // (`lib/propostas/pdf-da-proposta.ts`):
    const montagem = await montarPdfDaProposta(admin, authz.org.orgId, targetProposal, {
      numero: numberAndYear.numero,
      ano: numberAndYear.ano,
      t,
    });
    if (!montagem.ok) throw new Error(montagem.motivo);
    const pdfBuffer = montagem.buffer;
    const saved = await salvarPdfDaProposta(admin, {
      orgId: authz.org.orgId, propostaId: targetProposal.id, buffer: pdfBuffer,
    });
    pdfPath = saved.path;
    signedUrl = saved.signedUrl;

    await spaceOutSend(conversation.channel_session_id);

    message = await sendMessageHandler(
      admin,
      { organization_id: authz.org.orgId, actor: { type: "user", id: authz.user.id }, requestId, idioma: authz.user.idioma },
      { conversation_id: conversation.id, type: "document", media_url: signedUrl, media_mime: "application/pdf" },
    );

    // A later attachment click (GET /api/v1/messages/[id]/media) can reuse
    // a signed URL only when the message has `media_storage_path`.
    await admin
      .from("messages")
      .update({ media_storage_path: pdfPath })
      .eq("organization_id", authz.org.orgId)
      .eq("id", message.id);
  } catch (error) {
    const { data: revertida } = await admin
      .from("crm_proposals")
      .update({
        status: "rascunho",
        ultima_falha_envio: error instanceof Error ? error.message : "Unknown failure while sending.",
      })
      .eq("organization_id", authz.org.orgId).eq("id", targetProposal.id)
      .select("*").single();
    return ok(revertida, { requestId });
  }

  // ─── Determine the outcome from the status RETURNED by the message, never
  // from the absence of an exception (D3 — "worse than it looks") ───
  if (message.status === "failed") {
    const { data: revertida } = await admin
      .from("crm_proposals")
      .update({
        status: "rascunho",
        pdf_path: pdfPath,
        message_id: message.id,
        ultima_falha_envio: message.error_message ?? "Unknown failure while sending.",
      })
      .eq("organization_id", authz.org.orgId).eq("id", targetProposal.id)
      .select("*").single();
    return ok(revertida, { requestId });
  }

  if (message.status === "queued") {
    const { data: queued } = await admin
      .from("crm_proposals")
      .update({ pdf_path: pdfPath, message_id: message.id })
      .eq("organization_id", authz.org.orgId).eq("id", targetProposal.id)
      .select("*").single();
    return ok(queued, { requestId });
  }

  // sent | delivered | read → actually sent.
  const { data: sent } = await admin
    .from("crm_proposals")
    .update({
      status: "enviada", pdf_path: pdfPath, sent_at: new Date().toISOString(),
      sent_by_user_id: authz.user.id, message_id: message.id, destinatario_nome: recipientName,
      template_snapshot: templateSnapshot, rendered_snapshot: renderedSnapshot,
    })
    .eq("organization_id", authz.org.orgId).eq("id", targetProposal.id)
    .select("*").single();

  // N2 (review notice): a sent proposal is no longer a draft, so review no
  // longer applies. Fire-and-forget; never fail an already-confirmed send.
  void resolverAvisoDeRevisaoSeProntaOuEncerrada(admin, authz.org.orgId, targetProposal.id, { forcar: true });

  // D4 — v2 was ACTUALLY sent: v1 is retired (becomes `substituida`). Only here:
  let followUpInheritedFromV1: string | null = null;
  if (targetProposal.substitui_id) {
    const { data: v1BeforeReplacement } = await admin
      .from("crm_proposals")
      .select("retorno_id")
      .eq("organization_id", authz.org.orgId)
      .eq("id", targetProposal.substitui_id)
      .maybeSingle();
    followUpInheritedFromV1 = (v1BeforeReplacement as { retorno_id: string | null } | null)?.retorno_id ?? null;

    await admin
      .from("crm_proposals")
      .update({ status: "substituida" })
      .eq("organization_id", authz.org.orgId)
      .eq("id", targetProposal.substitui_id)
      .eq("status", "enviada");
  }

  const totalDoLead = targetProposal.total_cents;
  const valueBefore = lead?.value_cents ?? null;
  if (proposal.lead_id) {
    await admin.from("crm_leads").update({ value_cents: totalDoLead }).eq("organization_id", authz.org.orgId).eq("id", proposal.lead_id);
    await emitLeadActivity(admin, {
      organizationId: authz.org.orgId, leadId: proposal.lead_id, contactId: proposal.contact_id,
      type: "proposal_sent", sourceModule: "proposals", sourceId: targetProposal.id,
      actor: { type: "user", id: authz.user.id },
      reason: `Proposal ${numberAndYear.numero}/${numberAndYear.ano} sent to the customer`,
    });
    await emitLeadActivity(admin, {
      organizationId: authz.org.orgId, leadId: proposal.lead_id, contactId: proposal.contact_id,
      type: "proposal_value_changed", sourceModule: "proposals", sourceId: targetProposal.id,
      actor: { type: "user", id: authz.user.id },
      reason: `Deal value updated from ${valueBefore ?? "—"} to ${totalDoLead} cents (proposal sent)`,
    });

    // N2 — schedule the automatic follow-up on send (never block sending:
    // any scheduling rejection/error is fire-and-forget).
    try {
      const defaults = await buscarPadroesDaOrganizacao(admin, authz.org.orgId);
      const promise = `Retomar a proposta ${numberAndYear.numero}/${numberAndYear.ano}`;
      const scheduledFor = new Date(Date.now() + defaults.followupDias * 24 * 60 * 60 * 1000).toISOString();
      // never after the proposal's expiration date.
      const withinValidity = !targetProposal.valid_until || scheduledFor.slice(0, 10) <= targetProposal.valid_until;
      if (withinValidity) {
        const result = await agendaRetornoNoCrm(
          { admin, orgId: authz.org.orgId, actor: { type: "api_token", id: "proposal:send" } },
          { leadId: proposal.lead_id },
          { motivo: promise, prometidoPara: scheduledFor, promessa: promise },
        );
        if (result.ok) {
          await admin.from("crm_proposals").update({ retorno_id: result.retorno.id }).eq("organization_id", authz.org.orgId).eq("id", targetProposal.id);
        } else if (result.codigo === "ja_existe_retorno" && followUpInheritedFromV1) {
          // The existing follow-up belongs to the v1 we just replaced:
          await admin.from("crm_proposals").update({ retorno_id: followUpInheritedFromV1 }).eq("organization_id", authz.org.orgId).eq("id", targetProposal.id);
        } else if (result.codigo !== "ja_existe_retorno") {
          // `ja_existe_retorno`: the deal already has a follow-up (it is valid
          // and has its own activity), so there is nothing to record.
          await emitLeadActivity(admin, {
            organizationId: authz.org.orgId, leadId: proposal.lead_id, contactId: proposal.contact_id,
            type: "proposal_followup_skipped", sourceModule: "proposals", sourceId: targetProposal.id,
            actor: { type: "user", id: authz.user.id },
            reason: `Automatic follow-up not scheduled: ${motivoDaRecusa(result.codigo)}.`,
          });
        }
      }
    } catch (error) {
      // Truly best-effort: WhatsApp has delivered and the proposal is already
      // `enviada`. An unexpected error here must not undo the confirmed send.
      logger.warn("proposal.send: follow-up automático falhou sem bloquear o envio", {
        organizationId: authz.org.orgId, propostaId: targetProposal.id,
        erro: error instanceof Error ? error.message : String(error),
      });
    }
  }
  // Orphaned proposal (null lead_id — D10): there is no deal to update or
  // activity to record, but the proposal still becomes `enviada` normally.

  void audit({
    action: "proposal.sent", actorUserId: authz.user.id, organizationId: authz.org.orgId,
    resourceType: "crm_proposals", resourceId: targetProposal.id, requestId,
    metadata: { numero: numberAndYear.numero, ano: numberAndYear.ano },
  });

  return ok(sent, { requestId });
}
