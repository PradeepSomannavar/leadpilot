/** contact-avatars — downloads and keeps each contact's profile picture up to date. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import {
  CHANNEL_SESSION_REF_COLUMNS,
  DEFAULT_CHANNEL_PROVIDER,
  getAdapter,
  resolveSessionRef,
  type ChannelProvider,
  type ChannelSessionRef,
} from "@/lib/channels";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { PROVIDERS_DE_MENSAGEM } from "@/lib/channels/capabilities";
import { authorizeCron } from "@/lib/auth/cron-auth";

export const dynamic = "force-dynamic";

/** Contacts per invocation. Downloading an image is I/O: a low cap keeps the cron from being held up. */
const SCAN_LIMIT = 25;
/** Revisits the picture every 7 days — people change their photo, but not all the time. */
const REFRESH_AFTER_DAYS = 7;
/** A WhatsApp profile picture is small; above this it's a wrong response. */
const MAX_BYTES = 2 * 1024 * 1024;

interface ContactRow {
  id: string;
  organization_id: string;
  wa_identity: string | null;
  wa_lid: string | null;
  phone_number: string | null;
  avatar_storage_path: string | null;
}

/** Contact identity → the chatId the adapter expects. */
function chatIdOfContact(c: ContactRow): string | null {
  if (c.wa_lid) return `${c.wa_lid}@lid`;
  if (c.wa_identity?.startsWith("lid:")) return `${c.wa_identity.slice(4)}@lid`;
  if (c.wa_identity?.startsWith("phone:")) {
    return `${c.wa_identity.slice(6).replace(/\D/g, "")}@c.us`;
  }
  if (c.phone_number) return `${c.phone_number.replace(/\D/g, "")}@c.us`;
  return null;
}

type SessionWithState = ChannelSessionRef & { status: string | null; archived_at: string | null };

/** Does this connection know how to fetch a picture? Asks about the capability, without naming a channel. */
function canFetchPicture(s: ChannelSessionRef): boolean {
  return (
    Boolean(resolveSessionRef(s)) &&
    Boolean(getAdapter((s.provider ?? DEFAULT_CHANNEL_PROVIDER) as ChannelProvider).fetchProfilePictureUrl)
  );
}

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!authorizeCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  const admin = createAdminClient();
  const cutoff = new Date(Date.now() - REFRESH_AFTER_DAYS * 86_400_000).toISOString();

    // Never fetched (null) OR fetched more than REFRESH_AFTER_DAYS ago.
  const { data: contacts, error: queryError } = await admin
    .from("contacts")
    .select("id, organization_id, wa_identity, wa_lid, phone_number, avatar_storage_path")
    .not("wa_identity", "is", null)
    .eq("is_anonymized", false)
    .or(`avatar_updated_at.is.null,avatar_updated_at.lt.${cutoff}`)
    .order("avatar_updated_at", { ascending: true, nullsFirst: true })
    .limit(SCAN_LIMIT);

  if (queryError) {
    logger.error("[contact-avatars] query failed", { detail: queryError.message, requestId });
    return fail("internal_error", queryError.message, 500, { requestId });
  }

  const rows = (contacts ?? []) as ContactRow[];
  // ponytail: per-run cache; 25 contacts at most
  // It also stores "no session works" (null), so the query isn't repeated.
  const organizationSession = new Map<string, SessionWithState | null>();
  let updated = 0;
  let withoutPicture = 0;
  let failures = 0;

  for (const c of rows) {
    const chatId = chatIdOfContact(c);
    // Stamp even when the chatId can't be resolved: without it the contact would come back
    // on EVERY cron run, forever, hitting the channel for nothing.
    const stamp = async (path: string | null): Promise<boolean> => {
      const { data: affected } = await admin
        .from("contacts")
        .update({
          ...(path !== null ? { avatar_storage_path: path } : {}),
          avatar_updated_at: new Date().toISOString(),
        })
        .eq("id", c.id)
        .eq("organization_id", c.organization_id)
        .eq("is_anonymized", false)
        .select("id");
      return (affected ?? []).length > 0;
    };

    if (!chatId) {
      await stamp(null);
      withoutPicture++;
      continue;
    }

    try {
      const { data: conversation } = await admin
        .from("conversations")
        .select(
          `channel_sessions:channel_session_id (${CHANNEL_SESSION_REF_COLUMNS}, status, archived_at)`,
        )
        .eq("organization_id", c.organization_id)
        .eq("contact_id", c.id)
        .order("last_message_at", { ascending: false, nullsFirst: false })
        .limit(1)
        .maybeSingle();

      let conversationSession: SessionWithState | null | undefined;
      if (conversation === null) {
        // Contact with NO conversation at all: there's no conversation to point at the connection.
        if (!organizationSession.has(c.organization_id)) {
          const { data: sessions } = await admin
            .from("channel_sessions")
            .select(`${CHANNEL_SESSION_REF_COLUMNS}, status, archived_at`)
            .eq("organization_id", c.organization_id)
            .eq("status", "WORKING")
            .is("archived_at", null)
            .in("provider", [...PROVIDERS_DE_MENSAGEM])
            .order("created_at", { ascending: true });
          organizationSession.set(
            c.organization_id,
            ((sessions ?? []) as unknown as SessionWithState[]).find(canFetchPicture) ?? null,
          );
        }
        conversationSession = organizationSession.get(c.organization_id);
      } else {
        conversationSession = (conversation as { channel_sessions?: unknown }).channel_sessions as
          | SessionWithState
          | null
          | undefined;
      }

      const s =
        conversationSession && !conversationSession.archived_at && conversationSession.status === "WORKING"
          ? (conversationSession as ChannelSessionRef)
          : null;
      const sessionRef = s ? resolveSessionRef(s) : null;
      const adapter = s ? getAdapter((s.provider ?? DEFAULT_CHANNEL_PROVIDER) as ChannelProvider) : null;
      if (!s || !sessionRef || !adapter?.fetchProfilePictureUrl) {
        // No valid session, no `sessionRef`, or an adapter without `fetchProfilePictureUrl`
        // → "no channel". Whoever HAS a conversation doesn't fall back to another connection;
        await stamp(null);
        withoutPicture++;
        continue;
      }

      // Through the adapter, never talking to the channel directly: the doctrine
      // `restricao-de-canal` forbids naming a provider outside lib/channels/, and the …
      const profilePictureURL = await adapter.fetchProfilePictureUrl({
        organizationId: c.organization_id,
        sessionRef,
        recipient: chatId,
      });
      if (!profilePictureURL) {
        // Contact without a picture or with privacy closed: a normal state, not an error.
        await stamp(null);
        withoutPicture++;
        continue;
      }

      const img = await fetch(profilePictureURL);
      if (!img.ok) {
        await stamp(null);
        failures++;
        continue;
      }
      const buffer = Buffer.from(await img.arrayBuffer());
      if (buffer.byteLength === 0 || buffer.byteLength > MAX_BYTES) {
        await stamp(null);
        failures++;
        continue;
      }

      // Stable path per contact: `upsert` overwrites the old picture instead of
      // accumulating an orphan file per refresh (7 days × N contacts would become …
      const path = `${c.organization_id}/avatars/${c.id}.jpg`;
      const { error: upErr } = await admin.storage
        .from("whatsapp-media")
        .upload(path, buffer, { contentType: "image/jpeg", upsert: true });
      if (upErr) {
        await stamp(null);
        failures++;
        continue;
      }

      const saved = await stamp(path);
      if (!saved) {
        // The contact was anonymized while we were downloading their picture. The file
        // was already uploaded, so blocking the write isn't enough:
        await admin.from("storage_redaction_queue").upsert(
          {
            organization_id: c.organization_id,
            bucket: "whatsapp-media",
            object_path: path,
            status: "pending",
            attempts: 0,
            processed_at: null,
            error_message: null,
          },
          { onConflict: "bucket,object_path" },
        );
        logger.warn("[contact-avatars] anonimizado durante a busca; foto devolvida à fila", {
          contact_id: c.id,
          organization_id: c.organization_id,
          requestId,
        });
        withoutPicture++;
        continue;
      }
      updated++;
    } catch (err) {
      await stamp(null);
      failures++;
      logger.warn("[contact-avatars] contato falhou", {
        contact_id: c.id,
        detail: err instanceof Error ? err.message : String(err),
        requestId,
      });
    }
  }

  return ok(
    { scanned: rows.length, updated: updated, no_picture: withoutPicture, failed: failures },
    { requestId },
  );
}

export const GET = handle;
export const POST = handle;
