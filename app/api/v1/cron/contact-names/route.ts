/**
  * contact-names — copies to the record the name saved in the phone's address book, into a
  * field ONLY THE TEAM sees (`address_book_name`).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { autorizaCron } from "@/lib/auth/cron-auth";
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
const PRAZO_DA_RODADA_MS = 45_000;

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

  if (!autorizaCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  const admin = createAdminClient();
  const cutoff = new Date(Date.now() - REVISITA_NOME_MS).toISOString();
  const prazo = Date.now() + PRAZO_DA_RODADA_MS;

  const { data: contatos, error: queryError } = await admin
    .from("contacts")
    .select(
      "id, organization_id, phone_number, wa_lid, wa_identity, name, display_name, address_book_name, organizations:organization_id!inner(status)",
    )
    // Empresa parada sai no banco, ANTES do limit — senão ela ocuparia o lote.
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
  const rows = ((contatos ?? []) as ContactRow[]).filter((c) => ehOperante(statusDaOrgEmbutida(c.organizations)));
  const preenchidosPorOrg = new Map<string, number>();
  let varridos = 0;
  let preenchidos = 0;
  let semNome = 0;
  let semCanal = 0;

  for (const c of rows) {
    if (Date.now() > prazo) break;
    varridos++;
    const carimbar = async (extra: { address_book_name?: string; display_name?: string }): Promise<boolean> => {
      const { data: afetadas } = await admin
        .from("contacts")
        .update({
          ...extra,
          name_lookup_at: new Date().toISOString(),
        })
        .eq("id", c.id)
        .eq("organization_id", c.organization_id)
        .eq("is_anonymized", false)
        .eq("is_personal", false)
        // A ficha pode ter ganhado nome entre a seleção e esta gravação
        // (edição na tela, planilha), ou nome da agenda pelo app WhatsApp
        // Business. Não substituir.
        .is("name", null)
        .is("address_book_name", null)
        .select("id");
      return (afetadas ?? []).length > 0;
    };

    const { data: conversa } = await admin
      .from("conversations")
      .select(`channel_sessions:channel_session_id (${CHANNEL_SESSION_REF_COLUMNS}, status, archived_at)`)
      .eq("organization_id", c.organization_id)
      .eq("contact_id", c.id)
      .order("last_message_at", { ascending: false, nullsFirst: false })
      .limit(1)
      .maybeSingle();

    const sessaoDaConversa = (conversa as { channel_sessions?: unknown } | null)?.channel_sessions as
      | (ChannelSessionRef & { status: string | null; archived_at: string | null })
      | null
      | undefined;

    const s =
      sessaoDaConversa && !sessaoDaConversa.archived_at && sessaoDaConversa.status === "WORKING"
        ? (sessaoDaConversa as ChannelSessionRef)
        : null;
    const sessionRef = s ? resolveSessionRef(s) : null;
    const adapter = s ? getAdapter((s.provider ?? DEFAULT_CHANNEL_PROVIDER) as ChannelProvider) : null;
    if (!s || !sessionRef || !adapter?.resolveAddressBookName) {
      await carimbar({});
      semCanal++;
      continue;
    }

    let achado: { agenda: string | null; perfil: string | null } | null = null;
    try {
      achado = await adapter.resolveAddressBookName({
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

    const extra = achado ? patchDoNome(c, achado) : {};
    const gravou = await carimbar(extra);
    if (Object.keys(extra).length > 0 && gravou) {
      preenchidos++;
      preenchidosPorOrg.set(c.organization_id, (preenchidosPorOrg.get(c.organization_id) ?? 0) + 1);
    } else semNome++;
  }

  // One row per company that had its record filled in, in ITS trail.
  if (preenchidos > 0) {
    for (const [organizationId, n] of preenchidosPorOrg) {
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
    { varridos, preenchidos, sem_nome: semNome, sem_canal: semCanal, interrompida: varridos < rows.length },
    { requestId },
  );
}

export const GET = handle;
export const POST = handle;
