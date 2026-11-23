/** GET /api/v1/conversations/[id]/reply-address — which number replies are sent from (Spec 31, B4). */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { enderecoDaUltimaRecebida, respondePelaUltimaRecebida } from "@/lib/channels/endereco-da-ultima-recebida";
import { mesmoTelefoneNaLista } from "@/lib/channels/phone-variants";
import { ehContatoPessoal } from "@/lib/contacts/contato-pessoal";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

type Via = "ultima_recebida" | "principal";

/** `<digits>@c.us`, `<digits>@s.whatsapp.net` or `<digits>@lid`: what the helper returns. */
const CHAT_INDIVIDUAL = /^([0-9]+)@(c\.us|s\.whatsapp\.net|lid)$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(_req: NextRequest, ctx: RouteContext): Promise<Response> {
  const requestId = randomUUID();
  const { id } = await ctx.params;

  const authz = await requireRole("viewer", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const organizationId = authz.org.orgId;

  if (!UUID_RE.test(id)) {
    return fail("not_found", "Conversation not found.", 404, { requestId });
  }

  const supabase = await createClient();

  const { data: rawConversation, error: conversationError } = await supabase
    .from("conversations")
    .select("id, contact_id, is_group, channel_sessions:channel_session_id(provider)")
    .eq("organization_id", organizationId)
    .eq("id", id)
    .maybeSingle();
  if (conversationError) {
    return fail("internal_error", "Couldn't read the conversation.", 500, { requestId });
  }
  if (!rawConversation) {
    return fail("not_found", "Conversation not found.", 404, { requestId });
  }

  const conversation = rawConversation as unknown as {
    id: string;
    contact_id: string | null;
    is_group: boolean | null;
    channel_sessions: { provider: string } | null;
  };
  const provider = conversation.channel_sessions?.provider ?? null;

  let principal: { phone_number: string | null; lid: string | null } = { phone_number: null, lid: null };
  let extras: Array<{ phone_number: string; wa_lid: string | null }> = [];
  if (conversation.contact_id) {
    const { data: contactProfile, error: profileError } = await supabase
      .from("contacts")
      .select("phone_number, wa_lid, is_personal")
      .eq("organization_id", organizationId)
      .eq("id", conversation.contact_id)
      .maybeSingle();
    if (profileError) {
      return fail("internal_error", "Couldn't read the profile.", 500, { requestId });
    }
    // Same response as the sibling conversation endpoints (spec 21, D10).
    if (ehContatoPessoal(contactProfile)) {
      return fail("not_found", "Conversation not found.", 404, { requestId });
    }
    if (contactProfile) {
      principal = { phone_number: contactProfile.phone_number ?? null, lid: contactProfile.wa_lid ?? null };
    }
    const { data: extraRows, error: extrasError } = await supabase
      .from("contact_phones")
      .select("phone_number, wa_lid")
      .eq("organization_id", organizationId)
      .eq("contact_id", conversation.contact_id);
    if (extrasError) {
      return fail("internal_error", "Couldn't read the profile's phone numbers.", 500, { requestId });
    }
    extras = (extraRows ?? []) as Array<{ phone_number: string; wa_lid: string | null }>;
  }
  const hasExtras = extras.length > 0;

  // Without an extra (or for a group or another channel), the helper returns null and the usual response applies.
  const chat = await enderecoDaUltimaRecebida(supabase, {
    provider,
    isGroup: conversation.is_group,
    organizationId,
    conversationId: conversation.id,
    contactId: conversation.contact_id,
  });

  let phoneNumber = principal.phone_number;
  let via: Via = "principal";

  const match = chat ? CHAT_INDIVIDUAL.exec(chat) : null;
  if (match) {
    const digits = match[1];
    if (match[2] !== "lid") {
      // Only use a number still on the profile: after "Make primary", a
      // merge, or removal of an extra, the last message may have come from a number that …
      const matchingPhone = mesmoTelefoneNaLista(
        [principal.phone_number, ...extras.map((e) => e.phone_number)],
        `+${digits}`,
      );
      if (matchingPhone) {
        phoneNumber = matchingPhone;
        via = "ultima_recebida";
      }
    } else {
      // `@lid`: use the number for this identifier from an extra, or the profile's primary number.
      const matchingExtra = extras.find((extra) => extra.wa_lid === digits);
      if (matchingExtra) {
        phoneNumber = matchingExtra.phone_number;
        via = "ultima_recebida";
      } else if (principal.lid === digits && principal.phone_number) {
        phoneNumber = principal.phone_number;
        via = "ultima_recebida";
      }
    }
  }

  return ok(
    {
      phone_number: phoneNumber,
      via,
      has_extras: hasExtras,
      follows_last_inbound: respondePelaUltimaRecebida(provider),
    },
    { requestId },
  );
}
