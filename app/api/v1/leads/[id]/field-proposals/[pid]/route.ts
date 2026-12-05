/**
 * POST /api/v1/leads/[id]/field-proposals/[pid] — the HUMAN decides what the
 * AI read from a document (issue #3316): `accept` writes to the card, `dismiss` rejects.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { updateLeadHandler } from "@/app/api/v1/leads/_handler";
import { ApiError } from "@/lib/api/types";
import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { pipelineFields, fieldsByScope } from "@/lib/leads/campos-do-funil";
import { pipelineSettings } from "@/lib/leads/campos-exigidos";
import { checkExtractedField, expiredProposal } from "@/lib/leads/proposta-de-campos-por-documento";
import {
  rejectionMessage,
  type RecusaDePadrao,
} from "@/lib/leads/padrao-do-campo";
import { createClient } from "@/lib/supabase/server";
import { translate } from "@/lib/i18n/dicionario";
import type { CustomFieldDef } from "@/lib/schemas/settings";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ id: string; pid: string }>;
}

const Body = z.object({
  decision: z.enum(["accept", "dismiss"]),
  /**
   * Why it was rejected. This is the feedback loop — without it, the signal "the AI read it wrong"
   * becomes just a number, and that number doesn't change anyone's prompt.
   */
  motivo: z.string().max(300).optional(),
  /**
   * The value CORRECTED by the person, when they correct instead of accepting it as
   * is.
   */
  valor: z.string().max(2000).optional(),
});

/** The value to write, already converted to the pipeline field TYPE. */
function confirmedValue(
  def: CustomFieldDef,
  proposed: unknown,
  correction: string | undefined,
): { ok: true; valor: unknown } | { ok: false; recusa: RecusaDePadrao } {
  const entrada = correction ?? (
    typeof proposed === "number"
      ? proposed
      : Array.isArray(proposed) ? proposed.join(", ") : String(proposed ?? "")
  );
  const verdict = checkExtractedField(def, entrada);
  if (verdict.ok) return verdict;
  return {
    ok: false,
    recusa: {
      campo: def.key,
      rotulo: def.label ?? def.key,
      // `RecusaDePadrao` only accepts the `padrao` pair; format/list rejections
      // are raised as `fora_do_padrao` — the phrase `mensagemDaRecusa` already returns …
      motivo: verdict.motivo === "padrao_invalido" ? "padrao_invalido" : "fora_do_padrao",
      ...(def.mensagem_padrao ? { mensagemPadrao: def.mensagem_padrao } : {}),
    },
  };
}

export async function POST(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id: leadId, pid } = await ctx.params;

  // `agent`: same access as PATCHing the deal itself. Confirming a card value
  // edits the dossier, and dossier edits belong to the attendant.
  const guard = await requireRole("agent", { requestId, resource: "crm_leads" });
  if (!guard.ok) return guard.response;
  const t = (text: string) => translate(text, guard.user.idioma);
  const orgId = guard.org.orgId;
  const userId = guard.user.id;

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("invalid_body", t("decision is required (accept | dismiss)."), 400, { requestId });
  }
  const { decision, motivo, valor: correction } = parsed.data;

  const supabase = await createClient();
  // Read the SERVER clock once: proposal expiry and the decision are
  // compared against the same instant inside this handler.
  const now = new Date();

  interface ReadProposal {
    id: string;
    lead_id: string;
    campo: string;
    valor_proposto: unknown;
    status: string;
    expires_at: string | null;
    attachment_id: string | null;
  }

  const { data: proposal, error: readError } = await supabase
    .from("lead_field_proposals")
    .select("id, lead_id, campo, valor_proposto, status, expires_at, attachment_id")
    .eq("id", pid)
    .eq("lead_id", leadId)
    .eq("organization_id", orgId)
    .maybeSingle();

  if (readError) return fail("internal_error", readError.message, 500, { requestId });
  if (!proposal) return fail("not_found", t("Suggestion not found."), 404, { requestId });
  const p = proposal as ReadProposal;

  // `expires_at` MATTERS AT DECISION TIME (bug measured in #3415: nothing checked
  // the column, so an expired proposal could still be decided — and confirming one …
  if (p.status === "pending" && expiredProposal(p, now)) {
    const { data: closed } = await supabase
      .from("lead_field_proposals")
      .update({ status: "expired", decided_at: now.toISOString() })
      .eq("id", p.id)
      .eq("status", "pending")
      .select("id")
      .maybeSingle();
    // If `encerrada` is null, someone decided at the same instant: the response below
    // still applies at this tick (the deadline had already passed), and the record …
    void closed;
    await audit({
      action: "lead.field_rejected",
      actorUserId: userId,
      organizationId: orgId,
      resourceType: "crm_lead",
      resourceId: leadId,
      requestId,
      metadata: { proposal_id: p.id, campo: p.campo, motivo: "prazo", origem: "documento" },
    });
    return fail("proposal_expired", t("This suggestion expired due to its deadline."), 409, { requestId });
  }

  if (p.status !== "pending") {
    return fail(
      "proposal_not_pending",
      p.status === "expired"
        ? t("This suggestion expired due to its deadline.")
        : t("This suggestion has already been decided."),
      409,
      { requestId },
    );
  }

  // ── DISMISS ──────────────────────────────────────────────────────────────
  if (decision === "dismiss") {
    const { data: decided, error } = await supabase
      .from("lead_field_proposals")
      .update({
        status: "dismissed",
        decided_at: new Date().toISOString(),
        decided_by_user_id: userId,
        motivo_recusa: motivo ?? null,
      })
      .eq("id", p.id)
      .eq("status", "pending")
      .select("id")
      .maybeSingle();
    if (error) return fail("internal_error", error.message, 500, { requestId });
    if (!decided) {
      return fail("proposal_not_pending", t("This suggestion has already been decided."), 409, { requestId });
    }
    await audit({
      action: "lead.field_rejected",
      actorUserId: userId,
      organizationId: orgId,
      resourceType: "crm_lead",
      resourceId: leadId,
      requestId,
      // ⚠️ METADATA ONLY. `valor_recusado` that used to exist here was the bug
      // measured in #3415:
      metadata: {
        proposal_id: p.id,
        campo: p.campo,
        origem: "documento",
        attachment_id: p.attachment_id,
        tem_motivo: Boolean(motivo && motivo.trim() !== ""),
      },
    });
    return ok({ decision: "dismissed", campo: p.campo }, { requestId });
  }

  // BEFORE deciding the proposal: the value must fit today's pipeline.
  const { data: lead, error: leadErr } = await supabase
    .from("crm_leads")
    .select("id, pipeline_id")
    .eq("organization_id", orgId)
    .eq("id", leadId)
    .maybeSingle();
  if (leadErr) return fail("internal_error", leadErr.message, 500, { requestId });
  if (!lead) return fail("not_found", t("Deal not found."), 404, { requestId });

  const settings = await pipelineSettings(supabase, (lead as { pipeline_id?: string | null }).pipeline_id);
  const defs = fieldsByScope(
    pipelineFields(
      settings && typeof settings === "object" && !Array.isArray(settings)
        ? (settings as Record<string, unknown>)
        : null,
    ),
    "negocio",
  );
  const def = defs.find((d) => d.key === p.campo);
  if (!def) {
    // The pipeline CHANGED after the proposal: the field left the card (or became a
    // contact field).
    return fail(
      "campo_fora_do_funil",
      t("This field is no longer declared in the deal's pipeline — discard the suggestion."),
      422,
      { requestId },
    );
  }

  const checked = confirmedValue(def, p.valor_proposto, correction);
  if (!checked.ok) {
    const refusals: RecusaDePadrao[] = [checked.recusa];
    const codigo =
      checked.recusa.motivo === "padrao_invalido"
        ? "custom_field_pattern_invalid"
        : "custom_field_pattern_mismatch";
    return fail(codigo, rejectionMessage(checked.recusa), 422, {
      details: { recusas: refusals.map((r) => ({ campo: r.campo, motivo: r.motivo })) },
      requestId,
    });
  }

  // THE LOCK: only one decision wins, and the database decides which one.
  const { data: decided, error: decisionError } = await supabase
    .from("lead_field_proposals")
    .update({
      status: "accepted",
      decided_at: new Date().toISOString(),
      decided_by_user_id: userId,
    })
    .eq("id", p.id)
    .eq("status", "pending")
    .select("id")
    .maybeSingle();

  if (decisionError) return fail("internal_error", decisionError.message, 500, { requestId });
  if (!decided) {
    const { data: exists } = await supabase
      .from("lead_field_proposals")
      .select("status")
      .eq("id", p.id)
      .eq("lead_id", leadId)
      .eq("organization_id", orgId)
      .maybeSingle();
    if (exists) {
      const st = (exists as { status: string }).status;
      return fail(
        "proposal_not_pending",
        st === "expired"
          ? t("This suggestion expired due to its deadline.")
          : t("This suggestion has already been decided."),
        409,
        { requestId },
      );
    }
    return fail("not_found", t("Suggestion not found."), 404, { requestId });
  }

  // THE WRITE: through the existing path, with `padrao` (#2730) and the merge
  // it performs.
  try {
    await updateLeadHandler(
      supabase,
      { organization_id: orgId, actor: { type: "user", id: userId }, requestId, idioma: guard.user.idioma },
      leadId,
      { custom_fields: { [p.campo]: checked.valor } },
    );
  } catch (err) {
    await supabase
      .from("lead_field_proposals")
      .update({ status: "pending", decided_at: null, decided_by_user_id: null })
      .eq("id", p.id)
      .eq("status", "accepted");
    if (err instanceof ApiError) {
      return fail(err.code, err.message, err.status, { requestId });
    }
    return fail("internal_error", t("It wasn't possible to save the data."), 500, { requestId });
  }

  await audit({
    action: "lead.field_confirmed",
    actorUserId: userId,
    organizationId: orgId,
    resourceType: "crm_lead",
    resourceId: leadId,
    requestId,
    // ⚠️ METADATA ONLY — `valor_gravado` that used to exist here was the bug in
    // #3415.
    metadata: {
      proposal_id: p.id,
      campo: p.campo,
      origem: "documento",
      attachment_id: p.attachment_id,
      corrigido_pela_pessoa: correction !== undefined,
    },
  });

  return ok({ decision: "accepted", campo: p.campo, valor: checked.valor }, { requestId });
}
