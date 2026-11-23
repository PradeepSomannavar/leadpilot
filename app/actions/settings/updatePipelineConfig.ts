"use server";

import { supportWriteError } from "@/lib/impersonate/support";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";

import { createClient } from "@/lib/supabase/server";
import { audit } from "@/lib/audit";
import { respostaParaOperador } from "@/lib/erros/para-operador";
import { pipelineConfigPatchSchema, type PipelineConfigPatch } from "@/lib/schemas/settings";
import { loadAuthUser, mfaEmDivida, resolveActiveOrg } from "@/lib/auth/server";
import { podeAdministrarEmpresa } from "@/lib/auth/pode-administrar-empresa";
import {
  mensagemDasRegrasQuePerdemOCampo,
  regrasDeDataQuePerdemOCampo,
} from "@/lib/automation/campo-do-gatilho-de-data";

export type UpdatePipelineConfigResult =
  { ok: true } | { ok: false; error: string; details?: unknown };

export async function updatePipelineConfig(
  pipelineId: string,
  patch: PipelineConfigPatch,
): Promise<UpdatePipelineConfigResult> {
  if (!pipelineId || typeof pipelineId !== "string") {
    return { ok: false, error: "invalid_request" };
  }
  const parsed = pipelineConfigPatchSchema.safeParse(patch);
  if (!parsed.success) {
    return { ok: false, error: "validation_failed", details: parsed.error.flatten() };
  }

  const authUser = await loadAuthUser();
  if (!authUser) return { ok: false, error: "unauthenticated" };
  if (supportWriteError(authUser.support)) return { ok: false, error: "forbidden" };
  const activeOrg = await resolveActiveOrg(authUser);
  if (!activeOrg) return { ok: false, error: "forbidden_tenant" };
  if (!podeAdministrarEmpresa(authUser, activeOrg)) {
    return { ok: false, error: "forbidden_role" };
  }
  if (await mfaEmDivida()) return { ok: false, error: "mfa_required" };

  const supabase = await createClient();
  const hdrs = await headers();
  const requestId = hdrs.get("x-request-id");

  const { data: row, error: readErr } = await supabase
    .from("crm_pipelines")
    .select("vocabulary, settings, organization_id")
    .eq("id", pipelineId)
    .maybeSingle();
  if (readErr) {
    return respostaParaOperador(readErr, {
      contexto: "[pipeline.config] failed to read the pipeline",
      idioma: authUser.idioma,
      campos: { pipeline_id: pipelineId },
    });
  }
  if (!row) return { ok: false, error: "not_found" };
  if (row.organization_id !== activeOrg.orgId) {
    return { ok: false, error: "forbidden_tenant" };
  }

  const nextVocabulary = parsed.data.vocabulary
    ? { ...((row.vocabulary as Record<string, unknown> | null) ?? {}), ...parsed.data.vocabulary }
    : ((row.vocabulary as Record<string, unknown> | null) ?? {});

  const currentSettings = (row.settings as Record<string, unknown> | null) ?? {};
  const nextSettings: Record<string, unknown> = { ...currentSettings };
  if (parsed.data.fields !== undefined) nextSettings.fields = parsed.data.fields;
  if (parsed.data.lost_reasons !== undefined) nextSettings.lost_reasons = parsed.data.lost_reasons;
  // #4437 — the pipeline's OWN categories. The key is saved as received,
  // including an EMPTY list:
  if (parsed.data.lost_reason_categories !== undefined) {
    nextSettings.lost_reason_categories = parsed.data.lost_reason_categories;
  }
  if (parsed.data.won_reasons !== undefined) nextSettings.won_reasons = parsed.data.won_reasons;
  if (parsed.data.won_reason_required !== undefined) {
    nextSettings.won_reason_required = parsed.data.won_reason_required;
  }
  if (parsed.data.comanda_no_ganho !== undefined) {
    nextSettings.comanda_no_ganho = parsed.data.comanda_no_ganho;
  }
  if (parsed.data.reabertura !== undefined) nextSettings.reabertura = parsed.data.reabertura;
  if (parsed.data.reabertura_campos !== undefined) {
    nextSettings.reabertura_campos = parsed.data.reabertura_campos;
  }
  // #4076 — the window in which a recently lost deal returns as the SAME card. `0`
  // means disabled and is saved as received:
  if (parsed.data.reabrir_perdido_dias !== undefined) {
    nextSettings.reabrir_perdido_dias = parsed.data.reabrir_perdido_dias;
  }
  // Inbox entry (issue #3011): the STAGE where a new conversation becomes a card
  // in this pipeline.
  if (parsed.data.entrada_do_inbox !== undefined) {
    nextSettings.entrada_do_inbox = parsed.data.entrada_do_inbox;
  }
  // #2995 — the board's cutoff for old closed deals. `0` has meaning ("disabled"),
  // so the key is saved as received:
  if (parsed.data.ocultar_encerrados_dias !== undefined) {
    nextSettings.ocultar_encerrados_dias = parsed.data.ocultar_encerrados_dias;
  }
  // CARD SHORTCUTS (#3487). The key is saved as received, including an EMPTY list:
  if (parsed.data.atalhos !== undefined) {
    nextSettings.atalhos = parsed.data.atalhos;
  }

  // A field becoming a Contact field that an active date-trigger rule reads (#2791):
  // the rule would remain enabled and silently stop firing.
  if (parsed.data.fields !== undefined) {
    const lose = await regrasDeDataQuePerdemOCampo(
      supabase,
      activeOrg.orgId,
      pipelineId,
      currentSettings,
      nextSettings,
    );
    if ("erro" in lose) return { ok: false, error: lose.erro };
    if (lose.nomes.length > 0) {
      return { ok: false, error: mensagemDasRegrasQuePerdemOCampo(lose.nomes, authUser.idioma) };
    }
  }

  const { error } = await supabase
    .from("crm_pipelines")
    .update({ vocabulary: nextVocabulary, settings: nextSettings })
    .eq("id", pipelineId);
  // #3747: the screen message comes from the mapper; Postgres text stays in the log.
  if (error) {
    return respostaParaOperador(error, {
      contexto: "[pipeline.config] failed to save the pipeline settings",
      idioma: authUser.idioma,
      campos: { pipeline_id: pipelineId },
    });
  }

  await audit({
    action: "pipeline.config_updated",
    actorUserId: authUser.id,
    organizationId: activeOrg.orgId,
    resourceType: "pipeline",
    resourceId: pipelineId,
    requestId,
    metadata: {
      vocabulary_changed: !!parsed.data.vocabulary,
      fields_count: parsed.data.fields?.length ?? null,
      lost_reasons_count: parsed.data.lost_reasons?.length ?? null,
      // #4437: how many categories the pipeline declares. Their names do NOT enter
      // the audit — the vocabulary is business data and the count answers …
      lost_reason_categories_count: parsed.data.lost_reason_categories?.length ?? null,
      won_reasons_count: parsed.data.won_reasons?.length ?? null,
      won_reason_required: parsed.data.won_reason_required ?? null,
      reabertura: parsed.data.reabertura ?? null,
      // #4076: the window (or `0` to disable) is an operator decision whose effect
      // is reopening an existing card, so it is recorded.
      reabrir_perdido_dias: parsed.data.reabrir_perdido_dias ?? null,
      entrada_do_inbox_ativa: parsed.data.entrada_do_inbox?.ativa ?? null,
      // #2995: how many cards the board stops showing is an operator decision —
      // the audit records the number (or `0` to disable).
      ocultar_encerrados_dias: parsed.data.ocultar_encerrados_dias ?? null,
      // #3487: how many shortcuts the pipeline offers. Their CONTENT is
      // intentionally excluded from the audit — assembled links contain customer data, and …
      atalhos_count: parsed.data.atalhos?.length ?? null,
    },
  });

  revalidatePath("/app/settings/tenant/pipelines");
  return { ok: true };
}
