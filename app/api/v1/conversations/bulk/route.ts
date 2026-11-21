import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/conversations/bulk — a camada de lote da Inbox (#2484, fatia F1). */
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";

import { ApiError } from "@/lib/api/types";
import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { bulkConversationActionSchema, validateRequest } from "@/lib/schemas";
import type { BulkConversationActionInput } from "@/lib/schemas";

import { POST as fecharUmaConversa } from "../[id]/close/route";
import { POST as marcarComoLida } from "../[id]/mark-read/route";
import { POST as pausarAutomatico } from "../[id]/pause-ai/route";
import { POST as devolverAoAutomatico } from "../[id]/reactivate-bot/route";
import { POST as transferirUmaConversa } from "../[id]/transfer/route";
import { PATCH as atualizarUmaConversa } from "../[id]/route";

export const dynamic = "force-dynamic";

/**
 * Quantas conversas uma chamada aceita. A issue #2484 pede "teto por chamada
 * (ex.: 100)";
 */
export const TETO_DO_LOTE = 100;

/** Uma linha do relatório: o que aconteceu com UM id. */
interface ResultadoDoItem {
  id: string;
  feito: boolean;
  /** Código da recusa (`not_found`, `state_conflict`, …) — só quando recusado. */
  codigo?: string;
  /** O porquê, na língua de quem chamou. */
  motivo?: string;
  /** `X-Request-Id` da subchamada: correlação com a auditoria do item. */
  request_id?: string;
}

/** Traduz a resposta do handler por item em uma linha do relatório. */
async function classificar(res: Response, id: string): Promise<ResultadoDoItem> {
  const requestId = res.headers.get("X-Request-Id") ?? undefined;
  if (res.ok) return { id, feito: true, request_id: requestId };
  let codigo = "internal_error";
  let motivo = "Couldn't complete the action on this conversation.";
  try {
    const corpo = (await res.json()) as { error?: { code?: string; message?: string } };
    if (corpo.error?.code) codigo = corpo.error.code;
    if (corpo.error?.message) motivo = corpo.error.message;
  } catch {
    // Resposta sem corpo JSON: o código e a mensagem padrão já bastam.
  }
  return { id, feito: false, codigo, motivo, request_id: requestId };
}

/** Monta o request sintético para a subchamada. */
function requestDoItem(
  id: string,
  caminho: string,
  metodo: "POST" | "PATCH",
  corpo: Record<string, unknown>,
): NextRequest {
  return new NextRequest(`http://localhost/api/v1/conversations/${id}${caminho}`, {
    method: metodo,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(corpo),
  });
}

const ctxDoItem = (id: string) => ({ params: Promise.resolve({ id }) });

/** Roda a ação escolhida no handler da conversa individual. */
async function executarNoItem(
  acao: BulkConversationActionInput["action"],
  id: string,
  toUserId: string | undefined,
  reason: string | undefined,
): Promise<Response> {
  switch (acao) {
    case "close":
      return fecharUmaConversa(requestDoItem(id, "/close", "POST", {}), ctxDoItem(id));
    case "archive":
      // O arquivamento da #923 vai pelo MESMO PATCH versionado de status — não
      // existe rota dedicada, e criar uma segunda só para o lote seria o …
      return atualizarUmaConversa(
        requestDoItem(id, "", "PATCH", { status: "archived" }),
        ctxDoItem(id),
      );
    case "mark-read":
      return marcarComoLida(requestDoItem(id, "/mark-read", "POST", {}), ctxDoItem(id));
    case "pause-ai":
      return pausarAutomatico(requestDoItem(id, "/pause-ai", "POST", {}), ctxDoItem(id));
    case "reactivate-bot":
      return devolverAoAutomatico(
        requestDoItem(id, "/reactivate-bot", "POST", {}),
        ctxDoItem(id),
      );
    case "transfer":
      return transferirUmaConversa(
        requestDoItem(id, "/transfer", "POST", {
          to_user_id: toUserId,
          ...(reason ? { reason } : {}),
        }),
        ctxDoItem(id),
      );
  }
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();

  // O portão da CHAMADA. Os handlers por item revalidam role e org — este
  // cheque existe para o `viewer` não receber N itens recusados no lugar de um …
  const authz = await requireRole("agent", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);

  let input: BulkConversationActionInput;
  try {
    input = await validateRequest(bulkConversationActionSchema, req);
  } catch (err) {
    if (err instanceof ApiError) {
      return fail(err.code, err.message, err.status, {
        details: err.details as Record<string, unknown> | undefined,
        requestId,
      });
    }
    throw err;
  }

  if (input.ids.length > TETO_DO_LOTE) {
    return fail(
      "bulk_too_large",
      `${t("Maximum")} ${TETO_DO_LOTE} ${t("conversas por chamada.")}`,
      422,
      { requestId },
    );
  }

  // Um item por vez, na ordem pedida: a auditoria de cada conversa carrega o
  // request_id da própria subchamada, e a ordem do relatório é a ordem dos ids. …
  const resultados: ResultadoDoItem[] = [];
  for (const id of input.ids) {
    try {
      const res = await executarNoItem(
        input.action,
        id,
        "to_user_id" in input ? input.to_user_id : undefined,
        "reason" in input ? input.reason : undefined,
      );
      resultados.push(await classificar(res, id));
    } catch (err) {
      // Defesa em último nível: um handler que ESTOURO em vez de responder
      // recusa o item, nunca a chamada. O lote continua para os outros ids.
      resultados.push({
        id,
        feito: false,
        codigo: "internal_error",
        motivo: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const feitos = resultados.filter((r) => r.feito).length;

  return ok(
    {
      acao: input.action,
      teto: TETO_DO_LOTE,
      total: resultados.length,
      feitos,
      recusados: resultados.length - feitos,
      resultados,
    },
    { requestId },
  );
}
