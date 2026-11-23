import { createAdminClient } from "@/lib/supabase/admin";
/** Core handlers for /api/v1/conversations. */
import type { SupabaseClient } from "@supabase/supabase-js";

import { ApiError } from "@/lib/api/types";
import type { Actor, HandlerCtx } from "@/lib/api/handlers/types";
import { audit } from "@/lib/audit";
import { idsDosCanaisDesativados } from "@/lib/channels/desativado";
import { traduzir } from "@/lib/i18n/dicionario";
import { CONVERSATION_TERMINAL_STATUSES } from "@/lib/schemas";
import type {
  ListConversationsQuery,
  PatchConversationInput,
} from "@/lib/schemas";
import type { Conversation } from "@/lib/types/messaging";
import { normalizarTermoDeBusca, termoSemAcento, termoSeguroParaOr } from "@/lib/inbox/termo-de-busca";
import { ORDEM_DA_ESPERA, ehAFila, comPreFiltroDoComando } from "@/lib/inbox/comando-da-conversa";
import { aplicarMarcadores } from "@/lib/inbox/marcador-da-conversa";
import { exigirControleDaConversa } from "@/lib/inbox/controle-da-conversa";

// The `or=` grammar escape lives in the single rule (`lib/inbox/termo-de-busca`);
// it stays exported from here because that is where the tests read it since #3918.
export { termoSeguroParaOr };

type SB = SupabaseClient;

/** How many contacts the Inbox search matches before it cuts. */
const TETO_DE_CONTATOS_NA_BUSCA = 120;

/** The byte budget the id list may occupy in the URL. */
const ORCAMENTO_DE_IDS_NA_URL = 5_000;

/** Cuts the id list to what fits the URL budget. */
function idsThatFitInUrl(ids: string[]): string[] {
  const fitting: string[] = [];
  let bytes = 0;
  for (const id of ids) {
    // +1 for the separating comma; the last one stays on the safe side.
    const cost = id.length + 1;
    if (bytes + cost > ORCAMENTO_DE_IDS_NA_URL) break;
    fitting.push(id);
    bytes += cost;
  }
  return fitting;
}

const SELECT_COLS = `
  id, organization_id, contact_id, channel_session_id, channel, status,
  status_changed_at, service_revision, service_closed_at, service_started_at, current_demanda_id, assigned_to_user_id, assigned_to_user_name, assignee_kind, assigned_at, last_inbound_at, awaiting_since,
  last_outbound_at, last_message_at, last_message_preview,
  unread_count_for_assignee, is_group, group_chat_id, tags, metadata,
  snooze_until, sector_id, created_at, updated_at,
  bot_silenced_until, last_handoff_at, last_handoff_reason,
  comando_da_conversa,
  automatico_da_conversa,
  usable_for_rag,
  contacts:contact_id (id, display_name, name, address_book_name, phone_number, is_anonymized, tags, is_blocked, is_personal, contact_type, avatar_storage_path, force_human),
  channel_sessions:channel_session_id (phone_number, display_name, provider, social_platform:metadata->>social_platform)
`;

/** The ids of contacts marked personal in the organization (spec 21, stage 7). */
export async function idsDeContatosPessoais(
  supabase: SB,
  organizationId: string,
): Promise<string[]> {
  const { data } = await supabase
    .from("contacts")
    // Service role bypasses RLS: the organization filter is manual and mandatory.
    .select("id")
    .eq("organization_id", organizationId)
    .eq("is_personal", true)
    .limit(500);
  return idsThatFitInUrl((data ?? []).map((contact) => (contact as { id: string }).id));
}

interface CursorPayload {
  sort: string | null;
  id: string;
}

function encodeCursor(payload: CursorPayload): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}
function decodeCursor(raw: string): CursorPayload | null {
  try {
    const rawJson = Buffer.from(raw, "base64url").toString("utf8");
    const payload = JSON.parse(rawJson) as CursorPayload & { last_message_at?: string | null };
    if (typeof payload.id !== "string") return null;
    // `last_message_at` is the legacy name of the sort field (cursors in flight
    // during a deploy); `sort` is the current generic one (default OR queue).
    const sort = payload.sort ?? payload.last_message_at ?? null;
    return { sort, id: payload.id };
  } catch {
    return null;
  }
}

function actorAuditPayload(actor: Actor): {
  actorUserId: string | null;
  metadataActor: Record<string, unknown>;
} {
  if (actor.type === "user") {
    return { actorUserId: actor.id, metadataActor: { actor_type: "user" } };
  }
  return {
    actorUserId: null,
    metadataActor: {
      actor_type: actor.type,
      actor_id: actor.id,
      ...(actor.type === "ai_agent" && actor.api_token_id
        ? { actor_api_token_id: actor.api_token_id }
        : {}),
    },
  };
}

// list

export interface ListConversationsResult {
  conversations: Conversation[];
  cursor: string | null;
  has_more: boolean;
}

export async function listConversationsHandler(
  supabase: SB,
  ctx: HandlerCtx,
  q: ListConversationsQuery,
): Promise<ListConversationsResult> {
  // Queue: sorts by WAITING TIME — whoever has waited longest comes first.
  const isQueue = ehAFila(q);
  // The Queue rule is not written here: it comes from `ORDEM_DA_ESPERA`, the same one
  // that numbers the row position on screen and the number the customer hears.
  const sortCol = isQueue ? ORDEM_DA_ESPERA.coluna : "last_message_at";
  const order = isQueue ? ORDEM_DA_ESPERA.opcoes : ({ ascending: false, nullsFirst: false } as const);
  const ascending = isQueue;

  let query = supabase
    .from("conversations")
    .select(SELECT_COLS)
    .eq("organization_id", ctx.organization_id)
    .order(sortCol, order)
    .order("id", { ascending: ascending })
    .limit(q.limit + 1);

  // A personal contact vanishes from the list (spec 21, stage 7 — criterion 1): a conversation
  // whose contact is personal does not appear in any view.
  const personalIds = await idsDeContatosPessoais(supabase, ctx.organization_id);
  if (personalIds.length > 0) {
    query = query.not("contact_id", "in", `(${personalIds.join(",")})`);
  }

  // `.in` and not `.eq`: the filter now arrives as a LIST (one value becomes a list of one,
  // and the resulting SQL is equivalent).
  if (q.status && q.status.length > 0) query = query.in("status", q.status);
  // The WHO IS IN CHARGE filter (migration 0203). It goes in the database, not in memory, so
  // the pagination cursor keeps working:
  if (q.comando && q.comando.length > 0) {
    // The PRE-FILTER (#4325): when the requested command is a subset of
    // {aguardando, automatico}, the two conditions the function already requires …
    query = comPreFiltroDoComando(query.in("comando_da_conversa", q.comando), q.comando);
  }
  // After `status` on purpose: asking for a terminal status AND `exclude_finished`
  // is a contradiction, and the right answer to a contradiction is an empty list — not …
  if (q.exclude_finished) {
    query = query.not("status", "in", `(${CONVERSATION_TERMINAL_STATUSES.join(",")})`);
  }
  if (q.closed_since) query = query.gte("service_closed_at", q.closed_since);
  if (q.channel_session_id) query = query.eq("channel_session_id", q.channel_session_id);
  // THE QUEUE (#3876). Equality on a column that exists since 9062 — no `or=`,
  // no join: this is the list the Inbox queue selector shows.
  if (q.sector_id) query = query.eq("sector_id", q.sector_id);
  // A disabled channel never enters the inbox (quarantine): its conversations are excluded
  // here and in the badges, keeping direct access by id for auditing and …
  const disabledIds = await idsDosCanaisDesativados(supabase, ctx.organization_id);
  if (disabledIds.length > 0) {
    query = query.not("channel_session_id", "in", `(${disabledIds.join(",")})`);
  }
  // `crm_list_conversations` filtered the contact AFTER the handler returned the
  // page:
  if (q.contact_id) query = query.eq("contact_id", q.contact_id);
  // The "Groups" tab (Task 10). `undefined` (absent) = no filter, the list
  // shows everything, as today — an explicit check against `undefined`, not …
  if (q.is_group !== undefined) query = query.eq("is_group", q.is_group === "true");
  // ⚠️ THE FILTERED MARKER IS THE CONVERSATION'S **OR** THE CONTACT'S.
  if (q.tag) query = aplicarMarcadores(query, q.tag, q.modo);

  // In the DATABASE, not in memory: filtering after paginating would return short pages —
  // and, when the whole page was read, an empty list that the screen showed as …
  if (q.unread) query = query.gt("unread_count_for_assignee", 0);

  if (q.assigned_to === "me") {
    if (ctx.actor.type !== "user") {
      throw new ApiError(
        400,
        "invalid_request",
        undefined,
        ctx.requestId,
        '"assigned_to=me" requires a human actor.',
      );
    }
    // "Mine" is also what I PARTICIPATE in: the invitation belongs to the conversation and the Mine tab
    // is where the invitee must find it — measured by hand in a browser in the 10/24 CR …
    let participatedIds: string[] = [];
    try {
      const participations = await supabase
        .from("conversation_participants")
        .select("conversation_id")
        .eq("organization_id", ctx.organization_id)
        .eq("user_id", ctx.actor.id)
        .is("left_at", null);
      participatedIds = (participations.data ?? []).map((r) => r.conversation_id);
    } catch {
      participatedIds = [];
    }
    if (participatedIds.length > 0) {
      // ⚠️ active participations are manual invitations (few per person) — which is why
      // they go together in the `in()`.
      query = query.or(
        `assigned_to_user_id.eq.${ctx.actor.id},id.in.(${participatedIds.join(",")})`,
      );
    } else {
      query = query.eq("assigned_to_user_id", ctx.actor.id);
    }
  } else if (q.assigned_to === "unassigned") {
    query = query.is("assigned_to_user_id", null);
  } else if (q.assigned_to) {
    query = query.eq("assigned_to_user_id", q.assigned_to);
  }

  if (q.search) {
    // Two different escapes, for two different parsers, and they do NOT
    // replace each other:
    const term = termoSeguroParaOr(normalizarTermoDeBusca(q.search));

    // Here there used to be only the `ilike` on `last_message_preview`. For an agent,
    // finding the conversation by the customer's NAME is the most common case — far more than …
    const digitsOnly = term.replace(/\D/g, "");
    // 4 digits is the floor: "12" would match half the base and return the whole
    // list shuffled — worse than not finding it, because it LOOKS like it worked.
    const looksLikePhone = digitsOnly.length >= 4;

    const contactFields = [
      // Here there used to be `display_name.ilike.*s*`, `name.ilike.*s*` and
      // `address_book_name.ilike.*s*`, and all three had the same
      `busca_sem_acento.like.*${termoSemAcento(term)}*`,
      // The phone has ANOTHER path: digits have no accent, and the number is
      // compared by digits only (the `somenteDigitos` drops the rest).
      ...(looksLikePhone ? [`phone_number.ilike.*${digitsOnly}*`] : []),
    ].join(",");

    const { data: matchedContacts } = await supabase
      .from("contacts")
      .select("id")
      // Service role bypasses RLS: the organization filter is manual and mandatory.
      .eq("organization_id", ctx.organization_id)
      // Anonymizing is the data subject's right. Finding them again by the old name
      // would create a leak where there was none.
      .eq("is_anonymized", false)
      // Personal is not found by search (spec 21, stage 7 — criterion 2): neither by
      // name nor by phone. The preview still comes from the main query's `.not`.
      .eq("is_personal", false)
      .or(contactFields)
      // Mandatory ceiling: the id list travels in the PostgREST URL, and a search
      // for "a" with no limit blows up the request.
      //
      // ⚠️ 200 WAS ABOVE THE WALL, and the comment above described the right danger
      // with the wrong number. Measured with the real `postgrest-js` and this file's
      // `SELECT_COLS`:
      //
      //     ids=  1 →   892 B      ids=186 →  8.098 B
      //     ids=100 → 4.753 B      ids=200 →  8.653 B   ← acima de 8.192
      //
      // Kong 2.8.1 — the gateway Supabase puts in front of PostgREST, and the
      // same one this repo's local stack runs — returns `414 URI too long` from
      // ~187 ids on. And this query's `error` becomes `500 internal_error`
      // in the handler, so the Inbox STOPS: searching "ana" or "silva" in a base of
      // thousands of contacts returned the broken screen, not a poor list.
      //
      // The ceiling is now in BYTES, not rows, because it is bytes that overflow. The
      // number of ids that fit is a consequence, and stays right if the columns
      // or the id format change.
      .limit(TETO_DE_CONTATOS_NA_BUSCA);

    // A contact whose EXTRA PHONE matches the number also enters the list: the search above
    // only looks at the primary one.
    let extraIds: string[] = [];
    if (looksLikePhone) {
      const { data: extraRows } = await supabase
        .from("contact_phones")
        .select("contact_id, contacts!inner(id)")
        .eq("organization_id", ctx.organization_id)
        .eq("contacts.organization_id", ctx.organization_id)
        .eq("contacts.is_anonymized", false)
        .eq("contacts.is_personal", false)
        .is("contacts.is_merged_into", null)
        .ilike("phone_number", `*${digitsOnly}*`)
        .limit(TETO_DE_CONTATOS_NA_BUSCA);
      extraIds = ((extraRows ?? []) as { contact_id: string }[]).map((r) => r.contact_id);
    }

    const ids = idsThatFitInUrl([
      ...new Set([...(matchedContacts ?? []).map((c) => (c as { id: string }).id), ...extraIds]),
    ]);
    if (ids.length > 0) {
      query = query.or(
        `last_message_preview.ilike.*${term}*,contact_id.in.(${ids.join(",")})`,
      );
    } else {
      // With no matched ids, an empty `contact_id.in.()` is invalid SQL in
      // PostgREST — the content search goes on alone, as before.
      query = query.ilike("last_message_preview", `%${term}%`);
    }
  }

  if (q.cursor) {
    const decoded = decodeCursor(q.cursor);
    if (!decoded) {
      throw new ApiError(
        400,
        "invalid_cursor",
        undefined,
        ctx.requestId,
        traduzir("Invalid cursor.", ctx.idioma ?? "en"),
      );
    }
    const op = ascending ? "gt" : "lt";
    if (decoded.sort) {
      query = query.or(
        `${sortCol}.${op}.${decoded.sort},and(${sortCol}.eq.${decoded.sort},id.${op}.${decoded.id})`,
      );
    } else {
      // Page already in the sort NULL region (nulls last): paginate by id only.
      query = query.is(sortCol, null);
      query = ascending ? query.gt("id", decoded.id) : query.lt("id", decoded.id);
    }
  }

  const { data, error } = await query;
  if (error) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, error.message);
  }

  const rows = (data ?? []) as unknown as Conversation[];
  const hasMore = rows.length > q.limit;
  const page = hasMore ? rows.slice(0, q.limit) : rows;
  const last = page[page.length - 1];
  const cursor =
    hasMore && last
      ? encodeCursor({ sort: (last[sortCol] as string | null) ?? null, id: last.id })
      : null;

  return { conversations: page, cursor, has_more: hasMore };
}

// get

export async function getConversationHandler(
  supabase: SB,
  ctx: HandlerCtx,
  conversationId: string,
): Promise<Conversation> {
  const { data, error } = await supabase
    .from("conversations")
    .select(SELECT_COLS)
    .eq("id", conversationId)
    .eq("organization_id", ctx.organization_id)
    .maybeSingle();

  if (error) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, error.message);
  }
  if (!data) {
    throw new ApiError(
      404,
      "not_found",
      undefined,
      ctx.requestId,
      traduzir("Conversation not found.", ctx.idioma ?? "en"),
    );
  }
  // Personal vanishes even through a direct link (spec 21, D10 — criterion 1):
  const personal = (data as unknown as { contacts?: { is_personal?: boolean } | null }).contacts
    ?.is_personal;
  if (personal === true) {
    throw new ApiError(
      404,
      "not_found",
      undefined,
      ctx.requestId,
      traduzir("Conversation not found.", ctx.idioma ?? "en"),
    );
  }
  return data as unknown as Conversation;
}

// update status (claim/close/release)

export async function patchConversationHandler(
  supabase: SB,
  ctx: HandlerCtx,
  conversationId: string,
  input: PatchConversationInput,
): Promise<Conversation> {
  const update: Record<string, unknown> = {};
  const observed = input.status !== undefined
    ? await getConversationHandler(supabase, ctx, conversationId)
    : null;
  if (observed) await exigirControleDaConversa(supabase, ctx, observed);

  /** The `status='claimed'` SHORTCUT GOES THROUGH THE RPC, and does not write the owner here. */
  const claimViaRpc =
    input.status === "claimed" && ctx.actor.type === "user" ? ctx.actor.id : null;

  if (claimViaRpc !== null) {
    const { error: rpcError } = await supabase.rpc("fn_conversation_assign", {
      p_organization_id: ctx.organization_id,
      p_conversation_id: conversationId,
      p_to_user_id: claimViaRpc,
      p_reason: "claim",
      p_expected_assignee: null,
      // No optimistic lock: this shortcut never had one, and starting to require it would make
      // an API client that works today start receiving 409.
      p_enforce_expected: false,
    });
    if (rpcError) {
      throw new ApiError(500, "internal_error", undefined, ctx.requestId, rpcError.message);
    }
  }

  if (input.status !== undefined) {
    const { error: statusError } = await createAdminClient().rpc("fn_service_status", {
      p_org: ctx.organization_id, p_conversation: conversationId, p_status: input.status,
      p_expected: input.expected_revision ?? observed?.service_revision,
    });
    // PT409: stale revision (migration 0514). 40001: the contact changed mid-way, or a database older than 0514.
    const conflict = statusError?.code === "PT409" || statusError?.code === "40001";
    if (statusError) throw new ApiError(conflict ? 409 : statusError.code === "P0002" ? 404 : 500,
      conflict ? "conflict" : statusError.code === "P0002" ? "not_found" : "internal_error", undefined, ctx.requestId,
      conflict ? traduzir("The conversation changed. Refresh and try again.", ctx.idioma ?? "en") : statusError.message);
  }
  if (input.tags !== undefined) {
    update.tags = input.tags;
  }

  const query = Object.keys(update).length > 0
    ? supabase.from("conversations").update(update)
    : supabase.from("conversations");
  const { data, error } = await query.select(SELECT_COLS)
    .eq("id", conversationId)
    .eq("organization_id", ctx.organization_id)
    .maybeSingle();

  if (error) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, error.message);
  }
  if (!data) {
    throw new ApiError(
      404,
      "not_found",
      undefined,
      ctx.requestId,
      traduzir("Conversation not found.", ctx.idioma ?? "en"),
    );
  }

  const updatedConversation = data as unknown as Conversation;

  const a = actorAuditPayload(ctx.actor);

  if (input.status !== undefined) {
    const action =
      input.status === "claimed"
        ? "conversation.claimed"
        : input.status === "closed"
          ? "conversation.closed"
          : input.status === "archived"
            ? "conversation.archived"
            : "conversation.released";
    await audit({
      action,
      actorUserId: a.actorUserId,
      organizationId: updatedConversation.organization_id,
      resourceType: "conversation",
      resourceId: updatedConversation.id,
      requestId: ctx.requestId,
      metadata: { ...a.metadataActor, status: input.status },
    });
  }
  if (input.tags !== undefined) {
    await audit({
      action: "conversation.tags_changed",
      actorUserId: a.actorUserId,
      organizationId: updatedConversation.organization_id,
      resourceType: "conversation",
      resourceId: updatedConversation.id,
      requestId: ctx.requestId,
      metadata: { ...a.metadataActor, tags: input.tags },
    });
  }

  return updatedConversation;
}

// mark read

export async function markConversationReadHandler(
  supabase: SB,
  ctx: HandlerCtx,
  conversationId: string,
): Promise<Conversation> {
  const { data, error } = await supabase
    .from("conversations")
    .update({ unread_count_for_assignee: 0 })
    .eq("id", conversationId)
    .eq("organization_id", ctx.organization_id)
    .select(SELECT_COLS)
    .maybeSingle();

  if (error) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, error.message);
  }
  if (!data) {
    throw new ApiError(
      404,
      "not_found",
      undefined,
      ctx.requestId,
      traduzir("Conversation not found.", ctx.idioma ?? "en"),
    );
  }
  return data as unknown as Conversation;
}
