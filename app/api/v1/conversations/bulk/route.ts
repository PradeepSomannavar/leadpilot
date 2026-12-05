import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/conversations/bulk — the Inbox batch layer (#2484, slice F1). */
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";

import { ApiError } from "@/lib/api/types";
import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { translate } from "@/lib/i18n/dicionario";
import { bulkConversationActionSchema, validateRequest } from "@/lib/schemas";
import type { BulkConversationActionInput } from "@/lib/schemas";

import { POST as closeOneConversation } from "../[id]/close/route";
import { POST as markAsRead } from "../[id]/mark-read/route";
import { POST as pauseAutomatic } from "../[id]/pause-ai/route";
import { POST as returnToAutomatic } from "../[id]/reactivate-bot/route";
import { POST as transferOneConversation } from "../[id]/transfer/route";
import { PATCH as updateOneConversation } from "../[id]/route";

export const dynamic = "force-dynamic";

/**
 * How many conversations one call accepts. Issue #2484 asks for a "per-call
 * ceiling (e.g. 100)";
 */
export const TETO_DO_LOTE = 100;

/** One report row: what happened to ONE id. */
interface ItemResult {
  id: string;
  feito: boolean;
  /** Refusal code (`not_found`, `state_conflict`, …) — only when refused. */
  codigo?: string;
  /** The reason, in the caller's language. */
  motivo?: string;
  /** `X-Request-Id` of the sub-call: correlation with the item's audit entry. */
  request_id?: string;
}

/** Turns the per-item handler's response into one report row. */
async function classify(res: Response, id: string): Promise<ItemResult> {
  const requestId = res.headers.get("X-Request-Id") ?? undefined;
  if (res.ok) return { id, feito: true, request_id: requestId };
  let codigo = "internal_error";
  let motivo = "Couldn't complete the action on this conversation.";
  try {
    const body = (await res.json()) as { error?: { code?: string; message?: string } };
    if (body.error?.code) codigo = body.error.code;
    if (body.error?.message) motivo = body.error.message;
  } catch {
    // Response without a JSON body: the code and default message are enough.
  }
  return { id, feito: false, codigo, motivo, request_id: requestId };
}

/** Builds the synthetic request for the sub-call. */
function requestForItem(
  id: string,
  path: string,
  method: "POST" | "PATCH",
  body: Record<string, unknown>,
): NextRequest {
  return new NextRequest(`http://localhost/api/v1/conversations/${id}${path}`, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const itemContext = (id: string) => ({ params: Promise.resolve({ id }) });

/** Runs the chosen action through the single-conversation handler. */
async function runOnItem(
  action: BulkConversationActionInput["action"],
  id: string,
  toUserId: string | undefined,
  reason: string | undefined,
): Promise<Response> {
  switch (action) {
    case "close":
      return closeOneConversation(requestForItem(id, "/close", "POST", {}), itemContext(id));
    case "archive":
      // #923 archiving goes through the SAME versioned status PATCH — there is no
      // dedicated route, and creating a second one just for the batch would be the …
      return updateOneConversation(
        requestForItem(id, "", "PATCH", { status: "archived" }),
        itemContext(id),
      );
    case "mark-read":
      return markAsRead(requestForItem(id, "/mark-read", "POST", {}), itemContext(id));
    case "pause-ai":
      return pauseAutomatic(requestForItem(id, "/pause-ai", "POST", {}), itemContext(id));
    case "reactivate-bot":
      return returnToAutomatic(
        requestForItem(id, "/reactivate-bot", "POST", {}),
        itemContext(id),
      );
    case "transfer":
      return transferOneConversation(
        requestForItem(id, "/transfer", "POST", {
          to_user_id: toUserId,
          ...(reason ? { reason } : {}),
        }),
        itemContext(id),
      );
  }
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();

  // The CALL's gate. The per-item handlers revalidate role and org — this check
  // exists so a `viewer` gets one refusal instead of N refused items:
  const authz = await requireRole("agent", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);

  let input: BulkConversationActionInput;
  try {
    input = await validateRequest(bulkConversationActionSchema, req);
  } catch (error) {
    if (error instanceof ApiError) {
      return fail(error.code, error.message, error.status, {
        details: error.details as Record<string, unknown> | undefined,
        requestId,
      });
    }
    throw error;
  }

  if (input.ids.length > TETO_DO_LOTE) {
    return fail(
      "bulk_too_large",
      `${t("Maximum")} ${TETO_DO_LOTE} ${t("conversas por chamada.")}`,
      422,
      { requestId },
    );
  }

  // One item at a time, in the requested order: each conversation's audit entry
  // carries its own sub-call's request_id, and the report order is the id order.
  const results: ItemResult[] = [];
  for (const id of input.ids) {
    try {
      const res = await runOnItem(
        input.action,
        id,
        "to_user_id" in input ? input.to_user_id : undefined,
        "reason" in input ? input.reason : undefined,
      );
      results.push(await classify(res, id));
    } catch (error) {
      // Last-resort defense: a handler that THROWS instead of responding refuses
      // the item, never the call. The batch continues for the other ids.
      results.push({
        id,
        feito: false,
        codigo: "internal_error",
        motivo: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const completed = results.filter((r) => r.feito).length;

  return ok(
    {
      acao: input.action,
      teto: TETO_DO_LOTE,
      total: results.length,
      feitos: completed,
      recusados: results.length - completed,
      resultados: results,
    },
    { requestId },
  );
}
