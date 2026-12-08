/** GET /api/v1/contacts/duplicates — finds records for the SAME person entered twice. */
import { randomUUID } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import { ok, fail } from "@/lib/api/wrappers";
import { loadAuthUser } from "@/lib/auth/server";
import { apiActiveOrganization } from "@/lib/auth/require-role";
import {
  findDuplicateContacts,
  findSimilarByName,
  suggestedPrimary,
  type ContactForDeduplication,
} from "@/lib/contacts/duplicados";
import { readDismissedPairs } from "@/lib/contacts/dispensar-par";
import { translate } from "@/lib/i18n/dicionario";
import { isDuplicateDetectionByNameEnabled } from "@/lib/schemas/settings";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Maximum number of rows scanned. */
const SCAN_LIMIT = 2000;

/** Number of rows per scan page. */
const PAGE_SIZE = 1000;

const CONTACT_COLUMNS =
  "id, name, display_name, address_book_name, email, email_normalized, phone_number, wa_identity, wa_lid, is_merged_into, is_anonymized, source_metadata, created_at, last_activity_at";

/** Each ID adds ~37 characters to the PostgREST URL; 100 stay below the common proxy limit of 8 KB. */
const ID_BATCH_SIZE = 100;

/** The CPF for each record, for comparison. The server read is filtered by the session's organization. */
async function withCpfHashes(
  admin: SupabaseClient,
  orgId: string,
  rows: Omit<ContactForDeduplication, "cpf_hash">[],
): Promise<ContactForDeduplication[]> {
  const hashById = new Map<string, string>();
  for (let start = 0; start < rows.length; start += ID_BATCH_SIZE) {
    const { data, error } = await admin
      .from("contacts")
      .select("id, cpf_hash")
      .eq("organization_id", orgId)
      .in("id", rows.slice(start, start + ID_BATCH_SIZE).map((c) => c.id))
      .not("cpf_hash", "is", null);
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as { id: string; cpf_hash: string }[]) hashById.set(r.id, r.cpf_hash);
  }
  return rows.map((c) => ({ ...c, cpf_hash: hashById.get(c.id) ?? null }));
}

export async function GET(): Promise<Response> {
  const requestId = randomUUID();

  const user = await loadAuthUser();
  if (!user) {
    return fail("unauthenticated", "Auth required.", 401, { requestId });
  }
  const activeOrganization = await apiActiveOrganization(user, requestId);
  if (!activeOrganization.ok) return activeOrganization.response;
  const org = activeOrganization.org;
  if (!org) {
    const t = (text: string) => translate(text, user.idioma);
    return fail("forbidden_tenant", t("Active organization not resolved."), 403, { requestId });
  }

  const supabase = await createClient();

  // Scan PAGES with `range` in stable order (`created_at`, `id`); stop when
  // the exact `count` is reached or a page is EMPTY.
  const rows: Omit<ContactForDeduplication, "cpf_hash">[] = [];
  let totalActive: number | null = null;
  let finished = false;
  for (let page = 0; rows.length <= SCAN_LIMIT && !finished; page++) {
    const start = rows.length;
    const pageSize = Math.min(PAGE_SIZE, SCAN_LIMIT + 1 - rows.length);
    const { data, error, count } = await supabase
      .from("contacts")
      .select(CONTACT_COLUMNS, page === 0 ? { count: "exact" } : undefined)
      .eq("organization_id", org.orgId)
      .is("is_merged_into", null)
      .eq("is_anonymized", false)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(start, start + pageSize - 1);
    if (error) {
      return fail("internal_error", error.message, 500, { requestId });
    }
    if (page === 0) totalActive = count;
    const batch = (data ?? []) as unknown as Omit<ContactForDeduplication, "cpf_hash">[];
    rows.push(...batch);
    finished = batch.length === 0 || (totalActive !== null && rows.length >= totalActive);
  }

  const scannedAll =
    totalActive !== null ? totalActive <= SCAN_LIMIT : rows.length <= SCAN_LIMIT;

  // Read dismissals and CPF data with the admin client, filtered by the
  // SESSION organization (never the request):
  let dismissedPairs: Set<string>;
  let scannedContacts: ContactForDeduplication[];
  let suggestByName: boolean;
  try {
    const admin = createAdminClient();
    const { data: organization, error: organizationError } = await admin
      .from("organizations")
      .select("settings")
      .eq("id", org.orgId)
      .maybeSingle();
    if (organizationError) throw new Error(organizationError.message);
    suggestByName = isDuplicateDetectionByNameEnabled(organization?.settings);
    dismissedPairs = suggestByName ? await readDismissedPairs(admin, org.orgId) : new Set<string>();
    scannedContacts = await withCpfHashes(admin, org.orgId, rows.slice(0, SCAN_LIMIT));
  } catch {
    // Omit error details from the response: the database message isn't for the operator.
    return fail("internal_error", "Couldn't read the duplicates data.", 500, {
      requestId,
    });
  }

  // Strong matches always come first in the same format. Name matches follow in
  // pairs — suggestions to review, not proof — ONLY if the company enabled them.
  const groups = [
    ...findDuplicateContacts(scannedContacts),
    ...(suggestByName ? findSimilarByName(scannedContacts, { dispensados: dismissedPairs }) : []),
  ];

  return ok(
    groups.map((group) => ({
      chave: group.chave,
      motivos: group.motivos,
      principal_sugerido: suggestedPrimary(group),
      contatos: group.contatos.map((c) => ({
        id: c.id,
        name: c.name,
        display_name: c.display_name,
        address_book_name: c.address_book_name ?? null,
        email: c.email,
        phone_number: c.phone_number,
        created_at: c.created_at,
        last_activity_at: c.last_activity_at,
      })),
    })),
    { requestId, meta: { varreu_tudo: scannedAll, contatos_varridos: Math.min(rows.length, SCAN_LIMIT), sugestao_por_nome: suggestByName } },
  );
}
