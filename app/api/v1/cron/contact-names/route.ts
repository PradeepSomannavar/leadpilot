/**
  * contact-names — copies to the record the name saved in the phone's address book, into a
  * field ONLY THE TEAM sees (`address_book_name`).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { authorizeCron } from "@/lib/auth/cron-auth";
import {
  CHANNEL_SESSION_REF_COLUMNS,
  DEFAULT_CHANNEL_PROVIDER,
  getAdapter,
  resolveSessionRef,
  type ChannelProvider,
  type ChannelSessionRef,
} from "@/lib/channels";
import { patchDoNome, REVISITA_NOME_MS } from "@/lib/contacts/nome-da-agenda";
import { logger } from "@/lib/logger";
import { STATUS_OPERANTE, ehOperante, statusDaOrgEmbutida } from "@/lib/organizacao/operante";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/**
 * Contacts per invocation. Each one can cost up to 3 channel calls (the two
 * spellings of the ninth digit and the opaque id) of up to 2.5 s:
 */
const SCAN_LIMIT = 5;

/** Past this, the run stops and returns what it did. Whoever wasn't visited isn't stamped. */
const RUN_DEADLINE_MS = 45_000;

interface ContactRow {
  id: string;
  organization_id: string;
  phone_number: string | null;
  wa_lid: string | null;
  wa_identity: string | null;
  name: string | null;
  display_name: string | null;
  address_book_name: string | null;
  /** Org status embedded — `ehOperante` decides, not a list of ids. */
  organizations?: { status?: string | null } | Array<{ status?: string | null }> | null;
}

function lidDe(c: ContactRow): string | null {
  if (c.wa_lid) return c.wa_lid;
  if (c.wa_identity?.startsWith("lid:")) return c.wa_identity.slice("lid:".length);
  return null;
}

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!authorizeCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  const admin = createAdminClient();
  const cutoff = new Date(Date.now() - REVISITA_NOME_MS).toISOString();
  const deadline = Date.now() + RUN_DEADLINE_MS;

  const { data: contacts, error: queryError } = await admin
    .from("contacts")
    .select(
      "id, organization_id, phone_number, wa_lid, wa_identity, name, display_name, address_book_name, organizations:organization_id!inner(status)",
    )
    // Stopped companies are excluded in the database, BEFORE limit — otherwise they would occupy the batch.
    .eq("organizations.status", STATUS_OPERANTE)
    .is("name", null)
    .is("address_book_name", null)
    .eq("kind", "person")
    .eq("is_anonymized", false)
    .eq("is_personal", false)
    .is("is_merged_into", null)
    .or(`name_lookup_at.is.null,name_lookup_at.lt.${cutoff}`)
    .order("name_lookup_at", { ascending: true, nullsFirst: true })
    .limit(SCAN_LIMIT);

  if (queryError) {
    logger.error("[contact-names] query failed", { detail: queryError.message, requestId });
    return fail("internal_error", queryError.message, 500, { requestId });
  }

  // The database filter decides; `ehOperante` is a belt.
  const rows = ((contacts ?? []) as ContactRow[]).filter((c) => ehOperante(statusDaOrgEmbutida(c.organizations)));
  const filledByOrg = new Map<string, number>();
  let varridos = 0;
  let filled = 0;
  let withoutName = 0;
  let withoutChannel = 0;

  for (const c of rows) {
    if (Date.now() > deadline) break;
    varridos++;
    const carimbar = async (extra: { address_book_name?: string; display_name?: string }): Promise<boolean> => {
      const { data: affected } = await admin
        .from("contacts")
        .update({
          ...extra,
          name_lookup_at: new Date().toISOString(),
        })
        .eq("id", c.id)
        .eq("organization_id", c.organization_id)
        .eq("is_anonymized", false)
        .eq("is_personal", false)
      // A name may have reached the record between selection and this write
      // (UI edit, spreadsheet), or an address-book name through WhatsApp
      // Business. Do not replace it.
        .is("name", null)
        .is("address_book_name", null)
        .select("id");
      return (affected ?? []).length > 0;
    };

    const { data: conversation } = await admin
      .from("conversations")
      .select(`channel_sessions:channel_session_id (${CHANNEL_SESSION_REF_COLUMNS}, status, archived_at)`)
      .eq("organization_id", c.organization_id)
      .eq("contact_id", c.id)
      .order("last_message_at", { ascending: false, nullsFirst: false })
      .limit(1)
      .maybeSingle();

    const conversationSession = (conversation as { channel_sessions?: unknown } | null)?.channel_sessions as
      | (ChannelSessionRef & { status: string | null; archived_at: string | null })
      | null
      | undefined;

    const s =
      conversationSession && !conversationSession.archived_at && conversationSession.status === "WORKING"
        ? (conversationSession as ChannelSessionRef)
        : null;
    const sessionRef = s ? resolveSessionRef(s) : null;
    const adapter = s ? getAdapter((s.provider ?? DEFAULT_CHANNEL_PROVIDER) as ChannelProvider) : null;
    if (!s || !sessionRef || !adapter?.resolveAddressBookName) {
      await carimbar({});
      withoutChannel++;
      continue;
    }

    let found: { agenda: string | null; perfil: string | null } | null = null;
    try {
      found = await adapter.resolveAddressBookName({
        organizationId: c.organization_id,
        sessionRef,
        phone: c.phone_number,
        lid: lidDe(c),
      });
    } catch (err) {
      logger.warn("[contact-names] lookup falhou", {
        contactId: c.id,
        detail: err instanceof Error ? err.message : "erro",
        requestId,
      });
    }

    const extra = found ? patchDoNome(c, found) : {};
    const wrote = await carimbar(extra);
    if (Object.keys(extra).length > 0 && wrote) {
      filled++;
      filledByOrg.set(c.organization_id, (filledByOrg.get(c.organization_id) ?? 0) + 1);
    } else withoutName++;
  }

  // One row per company that had its record filled in, in ITS trail.
  if (filled > 0) {
    for (const [organizationId, n] of filledByOrg) {
      void audit({
        action: "contact.address_book_name_filled",
        organizationId,
        bypassedRls: true,
        requestId,
        metadata: { preenchidos: n },
      });
    }
  }

  return ok(
    { varridos, preenchidos: filled, sem_nome: withoutName, sem_canal: withoutChannel, interrompida: varridos < rows.length },
    { requestId },
  );
}

export const GET = handle;
export const POST = handle;
