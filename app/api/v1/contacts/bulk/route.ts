/** POST /api/v1/contacts/bulk — a camada de lote da tela de Contatos (#2484, fatia F3). */
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";

import { ApiError } from "@/lib/api/types";
import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { normalizarTag, normalizarTags } from "@/lib/contacts/tag-normalizada";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { bulkContactActionSchema, validateRequest } from "@/lib/schemas";
import type { BulkContactActionInput } from "@/lib/schemas";

import { GET as lerUmContato, PATCH as atualizarUmContato } from "../[id]/route";
import { PATCH as definirCarteira } from "../[id]/carteira/route";

export const dynamic = "force-dynamic";

/**
 * Quantos contatos uma chamada aceita. A issue #2484 pede "teto por chamada
 * (ex.: 100)"; 100 é o tamanho máximo de página da lista de contatos.
 */
export const TETO_DO_LOTE = 100;

/** Uma linha do relatório: o que aconteceu com UM contato. */
interface ResultadoDoItem {
  id: string;
  feito: boolean;
  /** Código da recusa (`not_found`, `contact_not_found`, …) — só quando recusado. */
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
  let motivo = "Couldn't complete the action on this contact.";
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
  metodo: "GET" | "POST" | "PATCH",
  caminho: string,
  corpo?: Record<string, unknown>,
): NextRequest {
  return new NextRequest(`http://localhost/api/v1/contacts/${id}${caminho}`, {
    method: metodo,
    ...(corpo !== undefined
      ? { headers: { "content-type": "application/json" }, body: JSON.stringify(corpo) }
      : {}),
  });
}

const ctxDoItem = (id: string) => ({ params: Promise.resolve({ id }) });

/**
 * Lê o contato pelo MESMO GET da rota individual, para o merge de `tags` e de
 * `custom_fields` que as duas ações de escrita exigem.
 */
async function lerContatoDoItem(
  id: string,
): Promise<{ ok: true; tags: string[]; custom_fields: Record<string, unknown> } | { ok: false; res: Response }> {
  const res = await lerUmContato(requestDoItem(id, "GET", ""), ctxDoItem(id));
  if (!res.ok) return { ok: false, res };
  const corpo = (await res.json().catch(() => ({}))) as {
    data?: { tags?: string[] | null; custom_fields?: Record<string, unknown> | null };
  };
  return {
    ok: true,
    tags: corpo.data?.tags ?? [],
    custom_fields: corpo.data?.custom_fields ?? {},
  };
}

/** Roda a ação escolhida no handler do CONTATO individual. */
async function executarNoItem(
  input: BulkContactActionInput,
  id: string,
): Promise<Response> {
  switch (input.action) {
    case "tag": {
      const lido = await lerContatoDoItem(id);
      if (!lido.ok) return lido.res;
      const marcador = normalizarTag(input.tag);
      const novos =
        input.op === "add"
          ? normalizarTags([...lido.tags, marcador])
          : normalizarTags(lido.tags.filter((t) => t !== marcador));
      // O MESMO PATCH da edição da ficha: ele audita `contact.updated` por
      // contato, emite `contact.tag_added` quando a etiqueta é nova, e a …
      return atualizarUmContato(requestDoItem(id, "PATCH", "", { tags: novos }), ctxDoItem(id));
    }
    case "custom-field": {
      const lido = await lerContatoDoItem(id);
      if (!lido.ok) return lido.res;
      // MERGE da UMA chave pedida. O PATCH substitui `custom_fields` por
      // inteiro (é assim que a tela apaga campo), então mandar só a chave nova …
      const novos =
        input.valor === null
          ? Object.fromEntries(
              Object.entries(lido.custom_fields).filter(([chave]) => chave !== input.chave),
            )
          : { ...lido.custom_fields, [input.chave]: input.valor };
      return atualizarUmContato(
        requestDoItem(id, "PATCH", "", { custom_fields: novos }),
        ctxDoItem(id),
      );
    }
    case "carteira":
      // A porta única de `contacts.carteira_user_id`: ela revalida o ator e a
      // função `fn_definir_carteira_do_cliente` valida o dono DEPOIS — gravar a …
      return definirCarteira(
        requestDoItem(id, "PATCH", "/carteira", {
          dono_user_id: input.dono_user_id,
          ...(input.origem ? { origem: input.origem } : {}),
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
  const authz = await requireRole("agent", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);

  let input: BulkContactActionInput;
  try {
    input = await validateRequest(bulkContactActionSchema, req);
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
      `${t("Maximum")} ${TETO_DO_LOTE} ${t("contacts per call.")}`,
      422,
      { requestId },
    );
  }

  // Um item por vez, na ordem pedida: a auditoria de cada contato carrega o
  // request_id da própria subchamada, e a ordem do relatório é a ordem dos ids. …
  const resultados: ResultadoDoItem[] = [];
  for (const id of input.ids) {
    try {
      const res = await executarNoItem(input, id);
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
