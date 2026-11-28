import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/ai/cases/:id/close — CLOSE WITHOUT NOTIFYING THE CUSTOMER (#3810). */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { encerrarChamadoPelaPessoa } from "@/lib/agent-engine/agent/human-cases";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { audit } from "@/lib/audit";
import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

interface RouteParams {
  params: Promise<{ id: string }>;
}

/** `note` is REQUIRED and short (2000, not the 4000-character reply): */
const bodySchema = z
  .object({
    note: z.string().trim().min(1).max(2000),
  })
  .strict();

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
    // 400, not 422 (which `.../reply` returns for a body outside the schema):
    // there is ONE field here, and the only reason to reject is a missing note.
    return fail("invalid_request", t("Write the closing note."), 400, {
      requestId,
      details: parsed.error.flatten(),
    });
  }
  const { note } = parsed.data;

  let pool;
  try {
    pool = getRequestPool();
  } catch {
    return fail("unavailable", t("Closing cases is unavailable (config)."), 503, {
      requestId,
    });
  }

  const { rows } = await pool.query<{ status: string }>(
    `select status from agent_cases where organization_id = $1 and id = $2`,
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

  // Transition + note + bell in the SAME commit. A `cancelled` case is terminal:
  const client = await pool.connect();
  // #2506: a query exceeding query_timeout rejects without destroying the socket
  // (pg 8.23).
  let transactionError: Error | undefined;
  let closed: boolean;
  try {
    await client.query("begin");
    closed = await encerrarChamadoPelaPessoa(client, org.orgId, caseId, user.id, note);
    if (closed) await client.query("commit");
    else await client.query("rollback");
  } catch (err) {
    transactionError = err instanceof Error ? err : new Error(String(err));
    await client.query("rollback");
    throw err;
  } finally {
    client.release(transactionError);
  }
  if (!closed) {
  // Lost the race between the read and update: another attendant closed the case.
    return fail("invalid_state", t("This case has already been answered by someone else."), 409, {
      requestId,
    });
  }

  await audit({
    action: "ai.case_closed_without_reply",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "agent_case",
    resourceId: caseId,
    requestId,
    metadata: { case_action: "closed_without_reply", outcome: "sem_necessidade" },
  });

  return ok({ status: "cancelled" }, { requestId });
}
