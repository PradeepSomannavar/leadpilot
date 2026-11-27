/** POST /api/v1/contacts/bulk — the bulk action layer for the Contacts screen (#2484, slice F3). */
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

import { GET as getContact, PATCH as patchContact } from "../[id]/route";
import { PATCH as setPortfolio } from "../[id]/carteira/route";

export const dynamic = "force-dynamic";

/**
 * How many contacts one call accepts. Issue #2484 asks for a "per-call cap
 * (e.g. 100)"; 100 is the maximum contact list page size.
 */
export const TETO_DO_LOTE = 100;

/** One report row: what happened to ONE contact. */
interface ItemResult {
  id: string;
  feito: boolean;
  /** Rejection code (`not_found`, `contact_not_found`, …) — only on rejection. */
  codigo?: string;
  /** The reason, in the caller's language. */
  motivo?: string;
  /** The subrequest's `X-Request-Id`, for correlation with the item's audit entry. */
  request_id?: string;
}

/** Converts an item handler response into a report row. */
async function classifyResponse(res: Response, id: string): Promise<ItemResult> {
  const requestId = res.headers.get("X-Request-Id") ?? undefined;
  if (res.ok) return { id, feito: true, request_id: requestId };
  let code = "internal_error";
  let reason = "Couldn't complete the action on this contact.";
  try {
    const body = (await res.json()) as { error?: { code?: string; message?: string } };
    if (body.error?.code) code = body.error.code;
    if (body.error?.message) reason = body.error.message;
  } catch {
    // A response without a JSON body can use the default code and message.
  }
  return { id, feito: false, codigo: code, motivo: reason, request_id: requestId };
}

/** Builds the synthetic request for the subcall. */
function itemRequest(
  id: string,
  method: "GET" | "POST" | "PATCH",
  path: string,
  body?: Record<string, unknown>,
): NextRequest {
  return new NextRequest(`http://localhost/api/v1/contacts/${id}${path}`, {
    method,
    ...(body !== undefined
      ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
      : {}),
  });
}

const itemContext = (id: string) => ({ params: Promise.resolve({ id }) });

/**
 * Reads the contact through the SAME individual GET route, to merge `tags` and
 * `custom_fields` as required by the two write actions.
 */
async function readItemContact(
  id: string,
): Promise<{ ok: true; tags: string[]; custom_fields: Record<string, unknown> } | { ok: false; res: Response }> {
  const res = await getContact(itemRequest(id, "GET", ""), itemContext(id));
  if (!res.ok) return { ok: false, res };
  const body = (await res.json().catch(() => ({}))) as {
    data?: { tags?: string[] | null; custom_fields?: Record<string, unknown> | null };
  };
  return {
    ok: true,
    tags: body.data?.tags ?? [],
    custom_fields: body.data?.custom_fields ?? {},
  };
}

/** Runs the chosen action through the individual CONTACT handler. */
async function runItemAction(
  input: BulkContactActionInput,
  id: string,
): Promise<Response> {
  switch (input.action) {
    case "tag": {
      const existing = await readItemContact(id);
      if (!existing.ok) return existing.res;
      const tag = normalizarTag(input.tag);
      const updated =
        input.op === "add"
          ? normalizarTags([...existing.tags, tag])
          : normalizarTags(existing.tags.filter((t) => t !== tag));
      // The SAME PATCH used to edit the record: it audits `contact.updated` per
      // contact, emits `contact.tag_added` for new tags, and …
      return patchContact(itemRequest(id, "PATCH", "", { tags: updated }), itemContext(id));
    }
    case "custom-field": {
      const existing = await readItemContact(id);
      if (!existing.ok) return existing.res;
      // MERGE the ONE requested key. PATCH replaces all of `custom_fields`
      // (this is how the UI deletes fields), so sending only the new key …
      const updated =
        input.valor === null
          ? Object.fromEntries(
              Object.entries(existing.custom_fields).filter(([key]) => key !== input.chave),
            )
          : { ...existing.custom_fields, [input.chave]: input.valor };
      return patchContact(
        itemRequest(id, "PATCH", "", { custom_fields: updated }),
        itemContext(id),
      );
    }
    case "carteira":
      // The only entry point for `contacts.carteira_user_id`: it revalidates the
      // actor, and `fn_definir_carteira_do_cliente` validates the owner AFTERWARD — writing the …
      return setPortfolio(
        itemRequest(id, "PATCH", "/carteira", {
          dono_user_id: input.dono_user_id,
          ...(input.origem ? { origem: input.origem } : {}),
        }),
        itemContext(id),
      );
  }
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();

  // The guard for the whole CALL. Item handlers recheck role and org; this
  // check prevents a `viewer` from getting N item rejections instead of one …
  const authz = await requireRole("agent", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);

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

  // One item at a time, in the requested order: each contact's audit entry
  // carries its subrequest's request_id, and report order matches ID order. …
  const results: ItemResult[] = [];
  for (const id of input.ids) {
    try {
      const res = await runItemAction(input, id);
      results.push(await classifyResponse(res, id));
    } catch (err) {
      // Last line of defense: a handler that THROWS instead of responding
      // rejects the item, never the call. The batch continues with the other IDs.
      results.push({
        id,
        feito: false,
        codigo: "internal_error",
        motivo: err instanceof Error ? err.message : String(err),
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
