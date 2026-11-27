import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import type { AuditAction } from "@/lib/audit/actions";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import {
  TETO_DE_CLIENTES_POR_RODADA,
  previaDaAnaliseDoHistoricoSchema,
  type PreviaDaAnaliseDoHistorico,
} from "@/lib/channels/historico/analise";
import { calcularPrevia, lerSessaoDoHistorico, type SessaoDoHistorico } from "@/lib/channels/historico/previa";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };

/** Importing the number's history (#999), from the Connections screen. */
const TABLE = "importacoes_de_historico";
const ARCHIVE_DISABLED = "Turn on 'Keep history' and connect the number again";

/** The organization's session, or an error response (404 if no session, 500 if the database failed). */
async function sessionOrError(
  admin: ReturnType<typeof createAdminClient>,
  orgId: string,
  id: string,
  requestId: string,
): Promise<{ sessao: SessaoDoHistorico } | { resposta: Response }> {
  try {
    const session = await lerSessaoDoHistorico(admin, orgId, id);
    if (!session) return { resposta: fail("not_found", "Channel not found.", 404, { requestId }) };
    return { sessao: session };
  } catch (err) {
    logger.error("[historico] leitura da sessão falhou", { requestId, detail: err instanceof Error ? err.message : "erro" });
    return { resposta: fail("internal_error", "Couldn't read the channel.", 500, { requestId }) };
  }
}

/**
 * Import scope (Spec 32): `so_crm` includes only chats for contacts that already have an active
 * CRM record, without creating a new record. This has been the default since Spec 32:
 */
const ESCOPO = z.enum(["todos", "so_crm"]);

const bodySchema = z.discriminatedUnion("acao", [
  z.object({
    acao: z.literal("previa"),
    dias: z.union([z.literal(30), z.literal(90), z.literal(180), z.literal(365)]),
    escopo: ESCOPO.default("so_crm"),
  }),
  z.object({ acao: z.literal("importar"), importacaoId: z.uuid() }),
  z.object({ acao: z.literal("cancelar"), importacaoId: z.uuid() }),
  z.object({ acao: z.literal("retomar"), importacaoId: z.uuid() }),
  // `clientesConfirmados` is the count the screen SHOWED and the administrator
  // confirmed (decision 315, alternative A).
  z.object({
    acao: z.literal("analisar"),
    importacaoId: z.uuid(),
    clientesConfirmados: z.number().int().min(1).max(TETO_DE_CLIENTES_POR_RODADA),
  }),
]);

/**
 * States where a history import is still "in progress" for the number. Recovery imports start as
 * `aguardando` and the cron advances them to `rodando`:
 */
const IN_PROGRESS = ["aguardando", "rodando"] as const;

/** Where each action can start, where it goes, and what it audits. */
const TRANSITIONS = {
  importar: { de: ["previa"], para: "rodando", acao: "channel.historico_import_started" },
  cancelar: { de: ["previa", "rodando", "erro", "aguardando"], para: "cancelada", acao: "channel.historico_import_cancelled" },
  retomar: { de: ["erro"], para: "rodando", acao: "channel.historico_import_resumed" },
} as const satisfies Record<string, { de: readonly string[]; para: string; acao: AuditAction }>;

/**
 * Is there an import in progress for this number (manual or recovery)? A read error
 * becomes an error, not "available": the check fails closed.
 */
async function hasImportInProgress(
  admin: ReturnType<typeof createAdminClient>,
  orgId: string,
  channelId: string,
): Promise<{ ocupado: boolean } | { erro: true }> {
  const { data, error } = await admin
    .from(TABLE)
    .select("id")
    .eq("organization_id", orgId)
    .eq("channel_session_id", channelId)
    .in("status", [...IN_PROGRESS])
    .limit(1)
    .maybeSingle();
  if (error) return { erro: true };
  return { ocupado: data !== null };
}

/** Analysis-round preview (`fn_previa_historico_analise`, migration 9350): */
async function readAnalysisPreview(
  admin: ReturnType<typeof createAdminClient>,
  orgId: string,
  importId: string,
): Promise<{ previa: PreviaDaAnaliseDoHistorico } | { erro: true }> {
  const { data, error } = await admin.rpc("fn_previa_historico_analise", {
    p_org: orgId,
    p_importacao: importId,
    p_limite: TETO_DE_CLIENTES_POR_RODADA,
  });
  const parsed = previaDaAnaliseDoHistoricoSchema.safeParse(data);
  if (error || !parsed.success) return { erro: true };
  return { previa: parsed.data };
}

export async function GET(_req: NextRequest, { params }: Context): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireRole("admin", { requestId, resource: "channel_sessions", allowPlatformAdmin: "leitura" });
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return fail("validation_failed", "Invalid channel.", 422, { requestId });
  const admin = createAdminClient();
  const sessionResult = await sessionOrError(admin, auth.org.orgId, id, requestId);
  if ("resposta" in sessionResult) return sessionResult.resposta;
  const { sessao: session } = sessionResult;
  // The latest manual import (as always) and, separately, the open recovery import.
  // The screen needs both:
  const { data, error } = await admin
    .from(TABLE)
    .select("*")
    .eq("organization_id", auth.org.orgId)
    .eq("channel_session_id", id)
    .eq("origem", "manual")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) return fail("internal_error", "Couldn't read the import.", 500, { requestId });
  const { data: recoveryImport, error: recoveryError } = await admin
    .from(TABLE)
    .select("*")
    .eq("organization_id", auth.org.orgId)
    .eq("channel_session_id", id)
    .eq("origem", "queda")
    .in("status", [...IN_PROGRESS])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (recoveryError) return fail("internal_error", "Couldn't read the import.", 500, { requestId });
  let analysis: Record<string, number> | null = null;
  let analysisPreview: PreviaDaAnaliseDoHistorico | null = null;
  if (data && (data as { status?: string }).status === "concluida") {
    const importId = (data as { id: string }).id;
    const { data: summary, error: summaryError } = await admin.rpc("fn_resumo_historico_analise", {
      p_org: auth.org.orgId,
      p_importacao: importId,
    });
    if (summaryError) return fail("internal_error", "Couldn't read the analysis.", 500, { requestId });
    analysis = (summary ?? null) as Record<string, number> | null;
    // The count and estimate shown on screen BEFORE confirmation.
    const isAnalyzing = (analysis?.pending ?? 0) + (analysis?.running ?? 0) > 0;
    if (!isAnalyzing) {
      const parsed = await readAnalysisPreview(admin, auth.org.orgId, importId);
      if ("erro" in parsed) return fail("internal_error", "Couldn't read the analysis.", 500, { requestId });
      analysisPreview = parsed.previa;
    }
  }
  return ok(
    {
      guardar_historico: session.guardarHistorico,
      importacao: data ?? null,
      recuperacao_da_queda: recoveryImport ?? null,
      analise: analysis,
      previa_analise: analysisPreview,
    },
    { requestId },
  );
}

export async function POST(req: NextRequest, { params }: Context): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  const auth = await requireRole("admin", { requestId, resource: "channel_sessions", allowPlatformAdmin: true });
  if (!auth.ok) return auth.response;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return fail("validation_failed", "Invalid channel.", 422, { requestId });
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail("validation_failed", "Invalid import request.", 422, { requestId });

  const orgId = auth.org.orgId;
  const admin = createAdminClient();
  const sessionResult = await sessionOrError(admin, orgId, id, requestId);
  if ("resposta" in sessionResult) return sessionResult.resposta;
  const { sessao: session } = sessionResult;
  const auditar = (action: AuditAction, metadata: Record<string, unknown>) =>
    void audit({
      action,
      actorUserId: auth.user.id,
      organizationId: orgId,
      resourceType: "channel_session",
      resourceId: id,
      requestId,
      metadata,
    });

  const request = parsed.data;
  if (request.acao === "previa") {
    if (!session.guardarHistorico || !session.nomeNoCanal) return fail("state_conflict", ARCHIVE_DISABLED, 409, { requestId });
    // With a `rodando` import (or recovery, `aguardando`) for this number, a new preview
    // would become the latest in GET and hide the import in progress. Two tabs.
    const inProgress = await hasImportInProgress(admin, orgId, id);
    if ("erro" in inProgress) return fail("internal_error", "Couldn't read the import.", 500, { requestId });
    if (inProgress.ocupado) return fail("state_conflict", "There's already an import in progress on this number.", 409, { requestId });
    let previa;
    try {
      previa = await calcularPrevia(admin, orgId, request.escopo, session.nomeNoCanal, request.dias);
    } catch (err) {
      logger.warn("[historico] prévia falhou", { requestId, detail: err instanceof Error ? err.message : "erro" });
      return fail("channel_unavailable", "The channel's server didn't respond. Try again in a moment.", 502, { requestId });
    }
    const { data, error } = await admin
      .from(TABLE)
      .insert({
        organization_id: orgId,
        channel_session_id: id,
        status: "previa",
        dias: request.dias,
        escopo: request.escopo,
        previa,
        criada_por: auth.user.id,
      } as never)
      .select("*")
      .single();
    if (error || !data) return fail("internal_error", "Couldn't save the preview.", 500, { requestId });
    const imported = data as { id: string };
    auditar("channel.historico_previa", { importacao_id: imported.id, dias: request.dias, previa });
    return ok({ importacao: imported }, { requestId });
  }

  if (request.acao === "analisar") {
    const { data: importRecord, error: importError } = await admin
      .from(TABLE)
      .select("id, status, origem")
      .eq("id", request.importacaoId)
      .eq("organization_id", orgId)
      .eq("channel_session_id", id)
      .maybeSingle();
    if (importError) return fail("internal_error", "Couldn't read the import.", 500, { requestId });
    if (!importRecord) return fail("not_found", "Import not found.", 404, { requestId });
    if (importRecord.status !== "concluida" || importRecord.origem !== "manual") {
      return fail("invalid_state_transition", "Only a completed manual import can be analyzed.", 409, { requestId });
    }
    const parsed = await readAnalysisPreview(admin, orgId, request.importacaoId);
    if ("erro" in parsed) return fail("internal_error", "Couldn't read the analysis.", 500, { requestId });
    const { previa } = parsed;
    // One round at a time: two tabs (or clicks) would add two rounds and
    // exceed the cap confirmed by the administrator.
    if (previa.em_andamento > 0) {
      return fail("state_conflict", "An analysis round is still in progress.", 409, { requestId });
    }
    if (previa.nesta_rodada === 0) {
      return fail("state_conflict", "There are no customers to analyze in this import.", 409, { requestId });
    }
    const { data: summary, error: summaryError } = await admin.rpc("fn_resumo_historico_analise", {
      p_org: orgId,
      p_importacao: request.importacaoId,
    });
    if (summaryError) return fail("internal_error", "Couldn't read the analysis.", 500, { requestId });
    // The limit is what the administrator confirmed. If the count has grown since the
    // screen, the excess waits for the next round; if it has shrunk, process what remains.
    const { data: enfileiradas, error } = await admin.rpc("fn_enqueue_historico_analise", {
      p_org: orgId,
      p_importacao: request.importacaoId,
      p_limite: request.clientesConfirmados,
    });
    if (error) return fail("internal_error", "Couldn't start the analysis.", 500, { requestId });
    const customersInRound = Number(enfileiradas ?? 0);
    auditar("channel.historico_analysis_started", {
      importacao_id: request.importacaoId,
      clientes_confirmados: request.clientesConfirmados,
      clientes_na_rodada: customersInRound,
      clientes_para_a_proxima_rodada: Math.max(previa.nesta_rodada + previa.restantes - customersInRound, 0),
      pulados_por_recusa_de_ia: previa.pulados_recusa,
      pulados_por_estado_mais_novo: previa.pulados_mais_novos,
      teto_da_rodada: TETO_DE_CLIENTES_POR_RODADA,
      estimativa_cents: previa.estimativa_cents,
      // The REAL cost of earlier rounds in this import (`llm_calls` from its
      // jobs): every new round records how much the earlier rounds cost.
      gasto_ate_aqui_cents: Number((summary as { gasto_cents?: number } | null)?.gasto_cents ?? 0),
      gasto_do_mes_cents: previa.gasto_do_mes_cents,
      teto_mensal_cents: previa.teto_mensal_cents,
    });
    return ok({ importacao: importRecord, clientes_na_rodada: customersInRound }, { requestId });
  }

  const t = TRANSITIONS[request.acao];
  if (request.acao === "importar" && !session.guardarHistorico) {
    return fail("state_conflict", ARCHIVE_DISABLED, 409, { requestId });
  }
  // When recovery is open, the manual import waits: recovery already has its turn.
  if (request.acao === "importar") {
    const inProgress = await hasImportInProgress(admin, orgId, id);
    if ("erro" in inProgress) return fail("internal_error", "Couldn't read the import.", 500, { requestId });
    if (inProgress.ocupado) return fail("state_conflict", "There's already an import in progress on this number.", 409, { requestId });
  }
  const importQuery = () =>
    admin.from(TABLE).select("id, status").eq("id", request.importacaoId).eq("organization_id", orgId).eq("channel_session_id", id);

  const { data: current, error: readError } = await importQuery().maybeSingle();
  if (readError) return fail("internal_error", "Couldn't read the import.", 500, { requestId });
  if (!current) return fail("not_found", "Import not found.", 404, { requestId });

  const patch: Record<string, unknown> = { status: t.para, updated_at: new Date().toISOString() };
  if (request.acao === "retomar") patch.erro = null;
  const { data: updated, error } = await admin
    .from(TABLE)
    .update(patch as never)
    .eq("id", request.importacaoId)
    .eq("organization_id", orgId)
    .eq("channel_session_id", id)
    .in("status", [...t.de])
    .select("*");
  if (error) {
    if ((error as { code?: string }).code === "23505") {
      return fail("state_conflict", "There's already an import in progress on this number.", 409, { requestId });
    }
    return fail("internal_error", "Couldn't change the import.", 500, { requestId });
  }
  const importRecord = (updated ?? [])[0] as { id: string; status: string } | undefined;
  if (!importRecord) {
    return fail("invalid_state_transition", "This import can no longer do that.", 409, { requestId });
  }
  auditar(t.acao, { importacao_id: importRecord.id, de: (current as { status: string }).status, para: t.para });
  return ok({ importacao: importRecord }, { requestId });
}
