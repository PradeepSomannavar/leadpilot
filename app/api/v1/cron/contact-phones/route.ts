/** contact-phones — finds the phone number behind the opaque identity. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import {
  CHANNEL_SESSION_REF_COLUMNS,
  DEFAULT_CHANNEL_PROVIDER,
  getAdapter,
  resolveSessionRef,
  type ChannelProvider,
  type ChannelSessionRef,
} from "@/lib/channels";
import { logger } from "@/lib/logger";
import { canonicalPhoneBR } from "@/lib/channels/phone-variants";
import { createAdminClient } from "@/lib/supabase/admin";
import { emitirTelefoneGanho } from "@/lib/contacts/telefone-ganho";
import { autorizaCron } from "@/lib/auth/cron-auth";

export const dynamic = "force-dynamic";

/** Contacts per invocation. Each one is a network call to the channel. */
const SCAN_LIMIT = 40;
/** Revisits whoever was already asked every 3 days. */
const RETRY_AFTER_DAYS = 3;

interface ContactRow {
  id: string;
  organization_id: string;
  wa_identity: string | null;
}

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!autorizaCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  const admin = createAdminClient();
  const cutoff = new Date(Date.now() - RETRY_AFTER_DAYS * 86_400_000).toISOString();

  const { data: contacts, error: queryError } = await admin
    .from("contacts")
    .select("id, organization_id, wa_identity")
    .is("phone_number", null)
    .not("wa_identity", "is", null)
    .eq("is_anonymized", false)
    .or(`phone_lookup_at.is.null,phone_lookup_at.lt.${cutoff}`)
    // Quem nunca foi perguntado entra antes de quem só está desatualizado — o
    // contato que nunca teve número incomoda mais que o que já foi tentado.
    .order("phone_lookup_at", { ascending: true, nullsFirst: true })
    .limit(SCAN_LIMIT);

  if (queryError) {
    logger.error("[contact-phones] query failed", { detail: queryError.message, requestId });
    return fail("internal_error", queryError.message, 500, { requestId });
  }

  const rows = (contacts ?? []) as ContactRow[];
  let resolved = 0;
  let noAnswer = 0;
  let noChannel = 0;

  for (const c of rows) {
    const stampLookup = async (phone: string | null): Promise<boolean> => {
      const { data: affected } = await admin
        .from("contacts")
        .update({
          ...(phone ? { phone_number: canonicalPhoneBR(phone) } : {}),
          phone_lookup_at: new Date().toISOString(),
        })
        .eq("id", c.id)
        .eq("organization_id", c.organization_id)
        .eq("is_anonymized", false)
        // Só preenche o que está VAZIO: entre a seleção e esta gravação o
        // contato pode ter ganhado número por outra via (webhook do canal
        // oficial, edição na tela), e sobrescrever apagaria o dado mais fresco
        // por um que já era velho quando o lote foi montado.
        .is("phone_number", null)
        .select("id");
      return (affected ?? []).length > 0;
    };

    // THIS contact's session — through their conversation, not any one of the org's.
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

    // An archived or offline channel doesn't answer — stamp it and try later.
    const s =
      conversationSession && !conversationSession.archived_at && conversationSession.status === "WORKING"
        ? (conversationSession as ChannelSessionRef)
        : null;
    const sessionRef = s ? resolveSessionRef(s) : null;
    if (!s || !sessionRef) {
      await stampLookup(null);
      noChannel++;
      continue;
    }

    // Ask the CHANNEL, not the provider: whoever can translate implements the
    // method; whoever can't simply doesn't have it, and the cron moves on.
    const adapter = getAdapter((s.provider ?? DEFAULT_CHANNEL_PROVIDER) as ChannelProvider);
    if (!adapter.resolvePhoneForIdentity || !c.wa_identity) {
      await stampLookup(null);
      noChannel++;
      continue;
    }

    let phone: string | null = null;
    try {
      phone = await adapter.resolvePhoneForIdentity({
        organizationId: c.organization_id,
        sessionRef,
        identity: c.wa_identity,
      });
    } catch (err) {
      // A network failure isn't "doesn't exist": stamp it and try again on the next
      // cycle, without taking down the whole batch for one contact.
      logger.warn("[contact-phones] lookup falhou", {
        contactId: c.id,
        detail: err instanceof Error ? err.message : "erro",
        requestId,
      });
    }

    const wrote = await stampLookup(phone);
    if (phone && wrote) {
      resolved++;
      // (#3315) The cron just pulled the record out of the void: `gravou` is the UPDATE having
      // matched ONE row with `.is("phone_number", null)` in the filter — the SAME …
      await emitirTelefoneGanho(admin, {
        organizationId: c.organization_id,
        contactId: c.id,
        telefone: canonicalPhoneBR(phone),
        origem: "cron.contact-phones",
      });
    } else {
      noAnswer++;
    }
  }

  return ok(
    { varridos: rows.length, resolvidos: resolved, sem_resposta: noAnswer, sem_canal: noChannel },
    { requestId },
  );
}

export const GET = handle;
export const POST = handle;
