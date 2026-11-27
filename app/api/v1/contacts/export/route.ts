/**
 * GET /api/v1/contacts/export — gives operators their contact database BACK
 * (issue #2759).
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { ApiError } from "@/lib/api/types";
import { comIdDaRequisicao, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import {
  csvDosContatos,
  nomeDoArquivo,
  vcardsDosContatos,
  type ContatoParaExportar,
  type FormatoDeExport,
} from "@/lib/contacts/exportar";
import { traduzir } from "@/lib/i18n/dicionario";
import { contactListQuerySchema } from "@/lib/schemas";
import { createClient } from "@/lib/supabase/server";
import type { Contact } from "@/lib/types/contacts";

import { listContactsHandler } from "../_handler";

export const dynamic = "force-dynamic";

/** List page size: the maximum `limit` in `contactListQuerySchema`. */
const PAGE_SIZE = 100;
/** Same cap as the audit export: it fits in the memory of the CRM process. */
const EXPORT_LIMIT = 10_000;
const FORMATS: readonly FormatoDeExport[] = ["csv", "vcf"];

/** The plaintext CPF for contacts with an encrypted CPF, one per contact. */
async function decryptCpfById(
  supabase: Awaited<ReturnType<typeof createClient>>,
  contactsToExport: readonly Contact[],
  target: Map<string, string>,
): Promise<void> {
  for (const contact of contactsToExport) {
    if (!contact.cpf_available) continue;
    const { data, error } = await supabase.rpc("decrypt_cpf", { p_contact_id: contact.id });
    if (error) {
      console.warn("[contacts.export] decrypt_cpf RPC indisponível", error.message);
      continue;
    }
    if (typeof data === "string" && data !== "") target.set(contact.id, data);
  }
}

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  const authz = await requireRole("manager", {
    requestId,
    resource: "contacts",
  });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);

  const url = new URL(req.url);
  // Return 422 for an unknown format, as in conversation export: refusing a
  // bad request here tells integrators that the URL has changed.
  const rawFormat = (url.searchParams.get("formato") ?? "csv").toLowerCase();
  if (!FORMATS.includes(rawFormat as FormatoDeExport)) {
    return fail(
      "validation_failed",
      t("Format not supported: use ?formato=csv or ?formato=vcf."),
      422,
      { requestId },
    );
  }
  const format = rawFormat as FormatoDeExport;

  const filters = contactListQuerySchema.safeParse({
    search: url.searchParams.get("search") ?? undefined,
    // `getAll` (#1274) preserves repeated URL parameters, as in the list.
    tag: url.searchParams.getAll("tag"),
    modo: url.searchParams.get("modo") ?? undefined,
    source: url.searchParams.get("source") ?? undefined,
    pessoais: url.searchParams.get("pessoais") ?? undefined,
    blocked: url.searchParams.get("blocked") ?? undefined,
    order_by: url.searchParams.get("order_by") ?? undefined,
    order_dir: url.searchParams.get("order_dir") ?? undefined,
    limit: String(PAGE_SIZE),
  });
  if (!filters.success) {
    return fail("validation_failed", t("Invalid query."), 422, {
      details: filters.error.flatten().fieldErrors as Record<string, unknown>,
      requestId,
    });
  }

  const supabase = await createClient();
  // Use the SAME handler as the UI to export exactly what the list shows:
  // ACTIVE org scope, `kind='person'`, merge tombstones, floor …
  const ctx = {
    organization_id: authz.org.orgId,
    actor: { type: "user" as const, id: authz.user.id },
    requestId,
    idioma: authz.user.idioma,
  };

  const collectedContacts: Contact[] = [];
  const cpfById = new Map<string, string>();
  let cursor: string | undefined;
  let truncated = false;

  try {
    for (;;) {
      const { contacts, cursor: nextCursor, has_more } = await listContactsHandler(
        supabase,
        ctx,
        { ...filters.data, cursor },
      );
      if (contacts.length === 0) break;
      collectedContacts.push(...contacts);
      if (format === "csv") await decryptCpfById(supabase, contacts, cpfById);
      if (collectedContacts.length >= EXPORT_LIMIT) {
        truncated = has_more || collectedContacts.length > EXPORT_LIMIT;
        break;
      }
      if (!has_more || !nextCursor) break;
      cursor = nextCursor;
    }
  } catch (err) {
    if (err instanceof ApiError) {
      return fail(err.code, err.message, err.status, { requestId });
    }
    throw err;
  }

  const contactsToExport: ContatoParaExportar[] = collectedContacts.slice(0, EXPORT_LIMIT).map((c) => ({
    name: c.name,
    display_name: c.display_name,
    email: c.email,
    phone_number: c.phone_number,
    cpf: cpfById.get(c.id) ?? null,
    birthdate: c.birthdate,
    tags: c.tags,
  }));

  const body = format === "csv" ? csvDosContatos(contactsToExport) : vcardsDosContatos(contactsToExport);

  await audit({
    action: "contacts.exported",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "contact",
    resourceId: null,
    requestId,
    metadata: {
      actor_type: "user",
      formato: format,
      total: contactsToExport.length,
      truncado: truncated,
      // Record the FILTER, never its TEXT: a search term is data about the person
      // searched for, and the export audit proves HOW MUCH was exported, not …
      filtros: {
        busca: filters.data.search !== undefined,
        etiquetas: filters.data.tag?.length ?? 0,
        origem: filters.data.source ?? null,
        pessoais: filters.data.pessoais,
      },
    },
  });

  return comIdDaRequisicao(new Response(body, {
    status: 200,
    headers: {
      "Content-Type": format === "csv" ? "text/csv; charset=utf-8" : "text/vcard; charset=utf-8",
      "Content-Disposition": `attachment; filename="${nomeDoArquivo(format)}"`,
      "Cache-Control": "no-store",
      "X-Request-Id": requestId,
      ...(truncated ? { "X-Export-Truncado": "true" } : {}),
    },
  }), requestId);
}
