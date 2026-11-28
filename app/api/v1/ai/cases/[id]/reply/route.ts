import { withServiceBoundary } from "@/lib/atendimento/fronteira-server";
import { parseServiceBoundary, StaleServiceBoundaryError } from "@/lib/atendimento/fronteira";
import { registrarRespostaDeCasoObsoleto } from "@/lib/atendimento/aviso-caso-obsoleto";
import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * POST /api/v1/ai/cases/:id/reply — a human's action on an open case
 * (spec 15 §7/§9, Wave 5). Three actions:
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import {
  resolveCaseFromHuman,
  markAwaitingLead,
  escalateCase,
} from "@/lib/agent-engine/agent/human-cases";
import { performHumanHandoff } from "@/lib/agent-engine/agent/human-handoff";
import { avisarLeadDoCrm } from "@/lib/ai/handoff/aviso-ao-lead";
import {
  checkpointDoBanco,
  montarBriefingDaPassagem,
  type CheckpointParaBriefing,
} from "@/lib/escalacao/briefing-da-passagem";
import { createAdminClient } from "@/lib/supabase/admin";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { createLogger } from "@/lib/agent-engine/obs/logger";
import { enqueueJob } from "@/lib/agent-engine/queue/queue";
import { audit } from "@/lib/audit";
import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

interface RouteParams {
  params: Promise<{ id: string }>;
}

const bodySchema = z
  .object({
    action: z.enum(["resolved", "need_lead_info", "escalate"]),
    body: z.string().trim().min(1).max(4000),
  })
  .strict();

const NEW_STATUS: Record<z.infer<typeof bodySchema>["action"], string> = {
  resolved: "resolved",
  need_lead_info: "awaiting_lead",
  escalate: "escalated",
};

interface CaseRow {
  context_snapshot: Record<string, unknown> | null;
  status: string;
  title: string;
  summary: string;
  blocker: string;
  conversation_id: string;
  contact_id: string | null;
}

export async function POST(req: NextRequest, { params }: RouteParams): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "agent_cases" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { org, user } = authz;
  const { id: caseId } = await params;

  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return fail("invalid_request", t("Invalid body."), 400, { requestId });
  }
  const parsed = bodySchema.safeParse(payload);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid body."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }
  const { action, body } = parsed.data;

  let pool;
  try {
    pool = getRequestPool();
  } catch {
    return fail("unavailable", t("Case response unavailable (config)."), 503, { requestId });
  }

  const { rows } = await pool.query<CaseRow>(
    `select ac.status, ac.title, ac.summary, ac.blocker, ac.conversation_id, ac.context_snapshot, conv.contact_id
       from agent_cases ac
       join conversations conv
         on conv.id = ac.conversation_id and conv.organization_id = ac.organization_id
      where ac.organization_id = $1 and ac.id = $2`,
    [org.orgId, caseId],
  );
  const caseRow = rows[0];
  if (caseRow === undefined) {
    return fail("not_found", t("Case not found."), 404, { requestId });
  }
  if (caseRow.status !== "awaiting_human") {
    return fail(
      "invalid_state",
      t("The case isn't awaiting a response from the agent (awaiting_human)."),
      409,
      { requestId },
    );
  }
  if (caseRow.contact_id === null) {
    return fail("unprocessable_entity", t("The case's conversation has no associated contact."), 422, {
      requestId,
    });
  }
  const { conversation_id: conversationId, contact_id: contactId } = caseRow;

  if (action === "escalate") {
    const boundary = parseServiceBoundary(caseRow.context_snapshot?.service_boundary);
    try {
      if (boundary && (boundary.organization_id !== org.orgId || boundary.contact_id !== contactId || boundary.conversation_id !== conversationId)) throw new StaleServiceBoundaryError();
      await withServiceBoundary(pool, boundary, async () => {
    const leadNotice = await avisarLeadDoCrm(createAdminClient(), {
      organizationId: org.orgId,
      conversationId,
      contactId,
      reason: body,
      serviceBoundary: boundary!,
    });

    // Handoff runs BEFORE closing the case, intentionally in this order:
    const briefing = montarBriefingDaPassagem({
      checkpoint: await conversationCheckpoint(pool, org.orgId, contactId),
      motivo: { codigo: "caso_escalado", texto: body },
      caso: {
        titulo: caseRow.title,
        summary: caseRow.summary,
        blocker: caseRow.blocker,
        razaoHumana: body,
      },
    });
    await performHumanHandoff(
      pool,
      { tenantId: org.orgId, leadId: contactId, conversationId },
      {
        reason: body,
        conversationSummary: briefing.body,
        passagem: {
          origem: "caso_escalado",
          motivoCodigo: "caso_escalado",
          briefing,
          casoId: caseId,
        },
        avisoAoLead: leadNotice,
        log: createLogger(),
      },
    );
      });
    } catch (error) {
      if (!(error instanceof StaleServiceBoundaryError)) throw error;
      // The human response is recorded, but does not change the new customer service session.
      const registered = await registrarRespostaDeCasoObsoleto(pool, org.orgId, caseId, user.id, body);
      if (!registered) return fail("invalid_state", "This case has already been answered by someone else.", 409, { requestId });
      await audit({ action: "ai.case_replied", actorUserId: user.id, organizationId: org.orgId,
        resourceType: "agent_case", resourceId: caseId, requestId, metadata: { case_action: action, service_stale: true } });
      return ok({ status: "resolved", delivery: "service_stale" }, { requestId });
    }
    const escalated = await escalateCase(pool, org.orgId, caseId, user.id, body);
    if (!escalated) {
      // Lost the race between the read and update. Handoff already happened (and is
      // idempotent), so we do not falsely claim that the case was escalated:
      return fail("invalid_state", t("This case has already been answered by someone else."), 409, {
        requestId,
      });
    }
  } else {
    // Transition and enqueue in the SAME commit (the same principle as the engine's
    // completeJob):
    const client = await pool.connect();
    // #2506: a query exceeding query_timeout rejects without destroying the socket
    // (pg 8.23).
    let transactionError: Error | undefined;
    let transitioned: boolean;
    try {
      await client.query("begin");
      transitioned =
        action === "resolved"
          ? await resolveCaseFromHuman(client, org.orgId, caseId, user.id, body)
          : await markAwaitingLead(client, org.orgId, caseId, user.id, body);
      if (transitioned) {
        await enqueueJob(client, org.orgId, {
          kind: "case_reply_turn",
          leadId: contactId,
          payload: { case_id: caseId, action, body },
        });
        await client.query("commit");
      } else {
        await client.query("rollback");
      }
    } catch (err) {
      transactionError = err instanceof Error ? err : new Error(String(err));
      await client.query("rollback");
      throw err;
    } finally {
      client.release(transactionError);
    }
    if (!transitioned) {
      return fail("invalid_state", t("This case has already been answered by someone else."), 409, {
        requestId,
      });
    }
  }

  await audit({
    action: "ai.case_replied",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "agent_case",
    resourceId: caseId,
    requestId,
    metadata: { case_action: action },
  });

  return ok({ status: NEW_STATUS[action] }, { requestId });
}

/** The conversation's durable checkpoint, used to build the briefing. */
async function conversationCheckpoint(
  pool: ReturnType<typeof getRequestPool>,
  organizationId: string,
  contactId: string,
): Promise<CheckpointParaBriefing | null> {
  try {
    const { rows } = await pool.query(
      `select commitments, objections, next_action, rolling_summary, declaracao
         from lead_checkpoints
        where organization_id = $1 and contact_id = $2
        order by seq desc limit 1`,
      [organizationId, contactId],
    );
    return checkpointDoBanco(rows[0] ?? null);
  } catch {
    return null;
  }
}
