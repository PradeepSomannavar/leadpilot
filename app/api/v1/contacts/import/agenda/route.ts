/** POST /api/v1/contacts/import/agenda — "Sync phone contacts" (#2736). */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import {
  CHANNEL_SESSION_REF_COLUMNS,
  DEFAULT_CHANNEL_PROVIDER,
  getAdapter,
  resolveSessionRef,
  type ChannelProvider,
  type ChannelSessionRef,
} from "@/lib/channels";
import { createAddressBookDependencies, synchronizePhoneAddressBook } from "@/lib/contacts/agenda-do-celular";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  classifyScheduleFailure,
  type ScheduleFailureReason,
} from "@/lib/channels/agenda-do-aparelho-falha";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  channel_session_id: z.string().uuid(),
  /**
   * The `proximo_offset` from the previous click. Omitted = first click (zero).
   * Intentionally high limit:
   */
  offset: z.number().int().min(0).max(100_000_000).default(0),
});

/** WHAT TO TELL THE OPERATOR FOR EACH FAILURE REASON (#4102). */
const RESPONSE_BY_REASON: Record<ScheduleFailureReason, { status: number; code: string; mensagem: string }> = {
  acervo_desligado: {
    status: 409,
    code: "channel_acervo_desligado",
    mensagem:
      "The phone's contacts can't be read: turn on the 'Keep history from before linking' option in Connections and connect the number again. Without this option the device doesn't deliver the contacts.",
  },
  sessao_recusada: {
    status: 502,
    code: "channel_session_rejected",
    mensagem: "WhatsApp rejected this number's session. Reconnect it in Connections and try again.",
  },
  // The timeout message is deliberately unchanged: it is correct for this case.
  sem_resposta: {
    status: 504,
    code: "channel_timeout",
    mensagem: "This number's WhatsApp didn't respond. Check that it's connected and try again.",
  },
  servidor: {
    status: 502,
    code: "channel_unavailable",
    mensagem: "This number's WhatsApp service failed. Try again in a moment.",
  },
  indisponivel: {
    status: 502,
    code: "channel_unavailable",
    mensagem: "We couldn't read the phone's contacts right now. Try again in a moment.",
  },
};

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  // Writes require agent+, as in `POST /api/v1/contacts/import`: phonebook sync
  // creates contacts in bulk just like spreadsheet import.
  const authz = await requireRole("agent", { requestId, resource: "contacts" });
  if (!authz.ok) return authz.response;

  const parsedBody = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsedBody.success) {
    return fail("validation_failed", "Enter the connected number (channel_session_id).", 422, { requestId });
  }

  const admin = createAdminClient();
  const { data: sessionRow, error } = await admin
    .from("channel_sessions")
    .select(`${CHANNEL_SESSION_REF_COLUMNS}, status`)
    .eq("id", parsedBody.data.channel_session_id)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  // A missing row (another tenant or nonexistent ID) and a database error have
  // the SAME visible outcome here: don't reveal that an ID exists in another organization.
  if (error) {
    logger.warn("sync-agenda: não consegui ler o número", { requestId, detail: error.message });
    return fail("internal_error", "Couldn't read the connected number.", 500, { requestId });
  }
  const channel = sessionRow as (ChannelSessionRef & { status: string | null }) | null;
  if (!channel) {
    return fail("session_not_found", "Number not found in this organization.", 404, { requestId });
  }

  // Only providers implementing `listPhonebook` can read the device phonebook.
  // The adapter THROWS for providers this image doesn't yet know (fail …
  const adapter = (() => {
    try {
      return getAdapter((channel.provider ?? DEFAULT_CHANNEL_PROVIDER) as ChannelProvider);
    } catch {
      return null;
    }
  })();
  const listPhonebook = adapter?.listPhonebook ?? null;
  if (!listPhonebook) {
    return fail(
      "channel_without_phonebook",
      "The phone's address book only exists for numbers paired with the WhatsApp app.",
      409,
      { requestId },
    );
  }
  if (channel.status !== "WORKING") {
    return fail(
      "channel_not_working",
      "This number isn't connected. Reconnect it in Connections and try again.",
      409,
      { requestId },
    );
  }

  const sessionRef = resolveSessionRef(channel);
  try {
    const summary = await synchronizePhoneAddressBook(
      createAddressBookDependencies(admin, (session, page) =>
        listPhonebook({
          organizationId: authz.org.orgId,
          sessionRef: session,
          limit: page.limit,
          offset: page.offset,
        }),
      ),
      {
        organizationId: authz.org.orgId,
        session: sessionRef,
        actorUserId: authz.user.id,
        requestId,
        // The route forwards the cursor from the previous click; the service reads it.
        offset: parsedBody.data.offset,
      },
    );
    return ok(summary, { requestId });
  } catch (err) {
    // A read can fail for distinct reasons:
    const failure = classifyScheduleFailure(err);
    // Keep the technical cause — the status returned by the transport (`contacts_all_400`)
    // — HERE for diagnosis:
    logger.warn("sync-agenda: a leitura da agenda falhou", {
      requestId,
      motivo: failure.motivo,
      causa: failure.causa.slice(0, 160),
    });
    const response = RESPONSE_BY_REASON[failure.motivo];
    return fail(response.code, response.mensagem, response.status, { requestId });
  }
}
