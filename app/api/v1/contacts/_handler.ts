/** Core handlers for /api/v1/contacts (list + get + create + patch + delete). */
import type { SupabaseClient } from "@supabase/supabase-js";

import { createAdminClient } from "@/lib/supabase/admin";
import { revokeContactAccess } from "@/lib/mcp/external-server/agent/revocation";
import { logger } from "@/lib/logger";
import { observeServiceOrigin } from "@/lib/customer-service/source";
import { ApiError } from "@/lib/api/types";
import type { Actor, HandlerCtx } from "@/lib/api/handlers/types";
import { audit } from "@/lib/audit";
import { translate } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import { roleAtLeast } from "@/lib/auth/types";
import { isNotInterestedRejection } from "@/lib/lgpd/not-interested";
import { canonicalPhoneBR, phoneLookupVariants } from "@/lib/channels/phone-variants";
import { findContactByPhone } from "@/lib/channels/contact-by-phone";
import {
  CPF_INDEX,
  EMAIL_INDEX,
  findContactByCpfHash,
  findContactByEmail,
  uniqueIndexName,
} from "@/lib/contacts/unique-conflict";
import { cpfFieldsToWrite, hashCpf } from "@/lib/contacts/cpf";
import type { Contact } from "@/lib/types/contacts";
import { openNewContactConversation, type ContactCreationPort } from "@/lib/contacts/conversation-on-create";
import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import { readableList } from "@/lib/leads/activity-vocabulary";
import { recordActivityFailure } from "@/lib/leads/activity-write-failure";
import { assignSignupConversationToCreator } from "@/lib/contacts/creator-conversation";
import type {
  ContactCreate,
  ContactPatch,
  ContactListQuery,
  ContactListQueryParams,
} from "@/lib/schemas";
import { contactListQuerySchema } from "@/lib/schemas";
import { singleValueArrayForOr } from "@/lib/inbox/marker-of-the-conversation";
import {
  isSearchWorthQuerying,
  normalizeSearchTerm,
  termSafeForOr,
  termWithoutAccents,
} from "@/lib/inbox/search-term";
import {
  fieldsThatChanged,
  defsDoPadraoDaOrg,
  patternError,
  patternRejections,
} from "@/lib/leads/field-padrao";
import { testWithTimeout } from "@/lib/leads/padrao-of-field-in-server";

import { dbPhoneType, dbPhoneWhatsapp } from "./[id]/phones/_handler";

type SB = SupabaseClient;

const SELECT_COLS =
  "id, organization_id, name, display_name, address_book_name, zip_code, street, number, complement, district, city, state, email, email_normalized, phone_number, cpf_encrypted, birthdate, is_blocked, blocked_reason, is_personal, contact_type, ai_opt_out, is_anonymized, anonymized_at, is_merged_into, merged_at, consent, tags, source, source_metadata, custom_fields, created_at, updated_at, last_activity_at, first_service_at";

/**
 * The row as returned by the database. `cpf_encrypted` is internal to this module
 * and only indicates whether a CPF exists:
 */
type ContactRow = Omit<Contact, "cpf_available"> & { cpf_encrypted: unknown };

/**
 * The record returned by this module indicates whether a CPF exists, never exposing
 * the column. All `SELECT_COLS` output passes here, for both REST and MCP handlers.
 */
function mapContactResponse({ cpf_encrypted, ...record }: ContactRow): Contact {
  return { ...record, cpf_available: !!cpf_encrypted };
}

/** Active records in this organization with CPF `digits`. No `limit`: */
async function findContactIdsByCpf(ctx: HandlerCtx, digits: string): Promise<string[]> {
  const { data, error } = await createAdminClient()
    .from("contacts")
    .select("id")
    .eq("organization_id", ctx.organization_id)
    .eq("cpf_hash", hashCpf(digits))
    .is("is_merged_into", null);
  if (error) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, error.message);
  }
  return ((data ?? []) as { id: string }[]).map((r) => r.id);
}

interface CursorPayload {
  sort: string | null;
  id: string;
}

function encodeCursor(p: CursorPayload): string {
  return Buffer.from(JSON.stringify(p), "utf8").toString("base64url");
}
function decodeCursor(raw: string): CursorPayload | null {
  try {
    const json = Buffer.from(raw, "base64url").toString("utf8");
    const parsed = JSON.parse(json) as CursorPayload & {
      last_activity_at?: string | null;
      created_at?: string | null;
    };
    if (typeof parsed.id !== "string") return null;
    // Legacy cursors (created_at only) or the previous format (last_activity_at).
    const sort = parsed.sort ?? parsed.last_activity_at ?? parsed.created_at ?? null;
    if (sort !== null && typeof sort !== "string") return null;
    return { sort, id: parsed.id };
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

export interface ListContactsResult {
  contacts: Contact[];
  cursor: string | null;
  has_more: boolean;
}

export async function listContactsHandler(
  supabase: SB,
  ctx: HandlerCtx,
  raw: ContactListQueryParams,
  /**
   * This contact only, scoped to the agent's turn (`crm_search_contacts`).
   * Deliberately kept outside `raw`:
   */
  onlyContact?: string,
): Promise<ListContactsResult> {
  const q: ContactListQuery = contactListQuerySchema.parse(raw);

  // `?search=a` built `name.ilike.%a%` and returned the ENTIRE LIST.
  // Returning the full list for a search is noise that LOOKS like an answer.
  const searchText = q.search ? q.search.replace(/[()]/g, " ") : undefined;
  if (searchText !== undefined && !isSearchWorthQuerying(searchText)) {
    return { contacts: [], cursor: null, has_more: false };
  }

  const sortCol = q.order_by;
  const asc = q.order_dir === "asc";

  let query = supabase
    .from("contacts")
    .select(SELECT_COLS)
    .eq("organization_id", ctx.organization_id)
    // A GROUP placeholder (`kind='whatsapp_group'`) is not a person in the
    // database. It's the technical record that lets a group conversation fit the
    // same `contacts` schema. Including it here would mix groups with customers
    // in a list meant to find CUSTOMERS, for the same reason as the merge
    // tombstone below.
    .eq("kind", "person")
    // A MERGE TOMBSTONE IS NOT AN ACTIVE CONTACT.
    //
    // `is_merged_into` marks a record absorbed by another. We intentionally
    // keep it to free its phone and email for the winning contact to inherit
    // and to record the merge, but it is no longer a person in the database.
    // The rest of the product already treats it that way: `contacts/duplicates`,
    // the capture webhook (`webhooks/in/[token]`), and both reads in
    // `lib/channels/contact-by-phone` filter on `is_merged_into is null`.
    // This list was the ONLY place that did not filter it.
    //
    // Without this line, merges appear not to happen. In the UI on 2026-09-04,
    // right after merging two records, the list still showed BOTH with the same
    // phone and both marked active. Operators would either try to merge again
    // (the duplicates dialog no longer offered them) or conclude the feature
    // did not work. Before the UI supported merges, only a one-way data
    // migration wrote to the column, which is why nobody had encountered
    // this before.
    .is("is_merged_into", null)
    .order(sortCol, { ascending: asc, nullsFirst: false })
    .order("id", { ascending: asc })
    .limit(q.limit + 1);

  if (q.search && searchText !== undefined) {
    // This used to use `name.imatch.*…*`, `display_name.imatch.*…*`, and
    // `address_book_name.imatch.*…*`.
    const s = termWithoutAccents(termSafeForOr(normalizeSearchTerm(searchText)));

    // The NAME column depends on `onlyContact`: `busca_sem_acento` also includes
    // the phone's address book name (#2439), which is TEAM-ONLY.
    const nameColumn = onlyContact ? "accent_insensitive_search_without_address_book" : "accent_insensitive_search";

    const digits = q.search.replace(/\D/g, "");
    const orParts = [
      `${nameColumn}.like.*${s}*`,
      // Email and phone have NO accents: use `ilike` with the sanitized term
      // rather than the generated column, which stores only NAMES.
      `email.ilike.*${s}*`,
      `phone_number.ilike.*${s}*`,
    ];
    if (digits.length >= 8) {
      // In Brazil, 10/11 digits without a country code are area code + local number.
      // Without 55, `3284793302` won't generate the 9 variant and `+5532984793302` is missed.
      const base =
        !digits.startsWith("55") && (digits.length === 10 || digits.length === 11)
          ? `55${digits}`
          : digits;
      // Reuse these primary PHONE criteria for additional numbers below.
      const phoneCriteria = [`phone_number.ilike.*${s}*`];
      for (const v of phoneLookupVariants(base)) {
        const d = v.replace(/\D/g, "");
        if (d && d !== digits) {
          orParts.push(`phone_number.ilike.%${d}%`);
          phoneCriteria.push(`phone_number.ilike.%${d}%`);
        }
      }
      // Include records whose ADDITIONAL PHONE matches the term; otherwise a
      // non-primary number would not find the person who owns it.
      if (/^[\d\s()+.-]+$/.test(q.search.trim())) {
        const { data: extras } = await supabase
          .from("contact_phones")
          .select("contact_id")
          .eq("organization_id", ctx.organization_id)
          .or(phoneCriteria.join(","));
        const additionalPhoneContactIds = [
          ...new Set(((extras ?? []) as { contact_id: string }[]).map((r) => r.contact_id)),
        ];
        if (additionalPhoneContactIds.length > 0) orParts.push(`id.in.(${additionalPhoneContactIds.join(",")})`);
      }
    }
    if (digits.length === 11) {
      const cpfContactIds = await findContactIdsByCpf(ctx, digits);
      if (cpfContactIds.length > 0) orParts.push(`id.in.(${cpfContactIds.join(",")})`);
    }
    query = query.or(orParts.join(","));
  }
  // ⚠️ AND/OR (#1274). AND and OR are TWO strings distinguished by the
  // operator, following the Inbox rules (`lib/inbox/marker-of-the-conversation.ts`), with …
  if (q.tag && q.tag.length > 1 && q.modo === "ou") {
    query = query.or(
      q.tag.map((marcador) => `tags.ov.${singleValueArrayForOr(marcador)}`).join(","),
    );
  } else if (q.tag) {
    query = query.contains("tags", q.tag);
  }
  if (q.source) query = query.eq("source", q.source);
  // `yes` finds contacts who asked not to be contacted; `no` finds those who
  // did not opt out. Campaign exclusion and anonymization don't count here.
  if (q.blocked) query = query.eq("is_blocked", q.blocked === "yes");
  if (onlyContact) query = query.eq("id", onlyContact);
  // Exclude personal contacts by default; `?pessoais=true` lists ONLY personal
  // contacts (spec 21, step 13 — filter and unmark in the UI).
  if (q.pessoais) query = query.eq("is_personal", true);
  else query = query.eq("is_personal", false);

  if (q.cursor) {
    const c = decodeCursor(q.cursor);
    if (!c) {
      throw new ApiError(
        400,
        "invalid_cursor",
        undefined,
        ctx.requestId,
        translate("Invalid cursor.", ctx.idioma ?? "en"),
      );
    }
    const op = asc ? "gt" : "lt";
    if (c.sort !== null) {
      // NULL follows non-null values in both directions. A value may be empty
      // or contain punctuation used by PostgREST syntax.
      const value = `"${c.sort.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
      query = query.or(
        `${sortCol}.${op}.${value},and(${sortCol}.eq.${value},id.${op}.${c.id}),${sortCol}.is.null`,
      );
    } else {
      // Once in the NULL sort region (nulls last), paginate only by id.
      query = query.is(sortCol, null);
      query = asc ? query.gt("id", c.id) : query.lt("id", c.id);
    }
  }

  const { data, error } = await query;
  if (error) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, error.message);
  }

  const rows = ((data ?? []) as ContactRow[]).map(mapContactResponse);
  const hasMore = rows.length > q.limit;
  const page = hasMore ? rows.slice(0, q.limit) : rows;
  const last = page[page.length - 1];
  const nextCursor =
    hasMore && last
      ? encodeCursor({
          sort: (last[sortCol] as string | null) ?? null,
          id: last.id,
        })
      : null;

  const { contacts, error: convErr } = await withConversations(supabase, ctx.organization_id, page);
  if (convErr) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, convErr);
  }

  return { contacts, cursor: nextCursor, has_more: hasMore };
}

/**
 * Includes each contact's most recent conversation as an inbox shortcut.
 * Same rule as the Kanban board (`pipelines/[id]/board/route.ts:withConversas`).
 */
async function withConversations(
  supabase: SB,
  organizationId: string,
  contacts: Contact[],
): Promise<{ contacts: Contact[]; error: string | null }> {
  const contactIds = contacts.map((c) => c.id);
  if (contactIds.length === 0) return { contacts, error: null };

  const { data, error } = await supabase
    .from("conversations")
    .select("id, contact_id, last_message_preview, last_message_at, unread_count_for_assignee")
    .eq("organization_id", organizationId)
    .in("contact_id", contactIds)
    .order("last_message_at", { ascending: false, nullsFirst: false });
  if (error) return { contacts, error: error.message };

  const byContact = new Map<string, NonNullable<Contact["conversa"]>>();
  for (const row of (data ?? []) as Array<{
    id: string;
    contact_id: string;
    last_message_preview: string | null;
    last_message_at: string | null;
    unread_count_for_assignee: number | null;
  }>) {
    if (byContact.has(row.contact_id)) continue;
    byContact.set(row.contact_id, {
      id: row.id,
      preview: row.last_message_preview,
      last_message_at: row.last_message_at,
      unread: row.unread_count_for_assignee ?? 0,
    });
  }

  return {
    contacts: contacts.map((contact) => {
      const conversation = byContact.get(contact.id);
      return conversation ? { ...contact, conversa: conversation } : contact;
    }),
    error: null,
  };
}

// get

export interface GetContactInput {
  contactId: string;
  decryptPurpose?: string | null;
}

export interface GetContactResult extends Contact {
  cpf_decrypted: string | null;
  cpf_decrypt_denied?: boolean;
}

export async function getContactHandler(
  supabase: SB,
  ctx: HandlerCtx,
  input: GetContactInput,
): Promise<GetContactResult> {
  const { data, error } = await supabase
    .from("contacts")
    .select(SELECT_COLS)
    .eq("id", input.contactId)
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
      translate("Contact not found.", ctx.idioma ?? "en"),
    );
  }
  const contact = mapContactResponse(data as ContactRow);

  let cpfDecrypted: string | null = null;
  let cpfDecryptDenied = false;

  if (input.decryptPurpose && contact.cpf_available && ctx.actor.type === "user") {
    const { data: membership } = await supabase
      .from("user_organizations")
      .select("role")
      .eq("user_id", ctx.actor.id)
      .eq("organization_id", contact.organization_id)
      .is("revoked_at", null)
      .maybeSingle();

    const role = membership?.role as string | undefined;
    if (!roleAtLeast(role, "manager")) {
      cpfDecryptDenied = true;
    } else {
      const { data: dec, error: decErr } = await supabase.rpc("decrypt_cpf", {
        p_contact_id: input.contactId,
      });
      if (decErr) {
        console.warn("[contacts.get] decrypt_cpf RPC unavailable", decErr.message);
      } else if (typeof dec === "string") {
        cpfDecrypted = dec;
      }
      const a = actorAuditPayload(ctx.actor);
      await audit({
        action: "contact.updated",
        actorUserId: a.actorUserId,
        organizationId: contact.organization_id,
        resourceType: "contact",
        resourceId: contact.id,
        requestId: ctx.requestId,
        metadata: {
          ...a.metadataActor,
          decrypt_purpose: input.decryptPurpose,
          success: !!cpfDecrypted,
        },
      });
    }
  }

  const { contacts: enriched, error: convErr } = await withConversations(
    supabase,
    ctx.organization_id,
    [contact],
  );
  if (convErr) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, convErr);
  }
  const contactWithConversation = enriched[0] ?? contact;

  return {
    ...contactWithConversation,
    cpf_decrypted: cpfDecrypted,
    cpf_decrypt_denied: cpfDecryptDenied || undefined,
  };
}

// unique data conflict (#3084)

/**
 * Maps a 23505 from INSERT/UPDATE on `contacts` to the appropriate 409 `contact_exists`,
 * or returns `null` to let it fall through to the usual 500.
 */
async function uniqueConflictError(
  supabase: SB,
  ctx: HandlerCtx,
  fields: { phone_number?: unknown; email?: unknown; cpf_hash?: unknown },
  error: { code?: string; message?: string; details?: string | null; constraint?: string | null },
  excludeId?: string,
): Promise<ApiError | null> {
  if (error.code !== "23505") return null;
  const language = ctx.idioma ?? "en";

  // 1) CPF and email, only when the error NAMES the index (#3084). This comes
  // BEFORE phone:
  const index = uniqueIndexName(error);
  if (index === CPF_INDEX) {
    const hash = typeof fields.cpf_hash === "string" ? fields.cpf_hash : null;
    if (hash) {
      const existingContact = await findContactByCpfHash(createAdminClient(), ctx.organization_id, hash);
      if (existingContact) {
        return new ApiError(
          409,
          "contact_exists",
          { contact_id: existingContact.id },
          ctx.requestId,
          translate("A contact with this CPF already exists.", language),
        );
      }
    }
  }
  if (index === EMAIL_INDEX) {
    const email = typeof fields.email === "string" ? fields.email : null;
    if (email) {
      const existingContact = await findContactByEmail(supabase, ctx.organization_id, email);
      if (existingContact) {
        return new ApiError(
          409,
          "contact_exists",
          { contact_id: existingContact.id },
          ctx.requestId,
          translate("A contact with this email already exists.", language),
        );
      }
    }
  }

  // 2) Phone — as before (slice S1 of #852), the second lookup decides unless
  // the error already identified CPF or email.
  if (index === CPF_INDEX || index === EMAIL_INDEX) return null;
  const phone = typeof fields.phone_number === "string" ? fields.phone_number : null;
  if (phone) {
    const existingContact = await findContactByPhone(supabase, ctx.organization_id, phone);
    if (existingContact && existingContact.id !== excludeId) {
      return new ApiError(
        409,
        "contact_exists",
        { contact_id: existingContact.id },
        ctx.requestId,
        translate("A contact with this phone number already exists.", language),
      );
    }
  }

  return null;
}

// create

export interface CreateContactResult {
  contact: Contact;
  action: "created";
}

export interface CreateContactOptions {
  /**
   * Who is creating the contact, for the rule that creation opens a conversation
   * (`lib/contacts/conversation-on-create.ts`). Defaults to `manual`:
   */
  porta?: Extract<ContactCreationPort, "manual" | "prospeccao">;
}

export async function createContactHandler(
  supabase: SB,
  ctx: HandlerCtx,
  input: ContactCreate,
  linkedLeadId?: string,
  options: CreateContactOptions = {},
): Promise<CreateContactResult> {
  // The form is the first entry point, not a guarantee: clients can POST directly to the API.
  if (input.custom_fields && Object.keys(input.custom_fields).length > 0) {
    // Scope `contato` (#2852): the contact record only receives CONTACT fields
    // and can write only those.
    const defs = await defsDoPadraoDaOrg(supabase, ctx.organization_id, "contato");
    const rejections = patternRejections(defs, input.custom_fields, testWithTimeout);
    if (rejections.length > 0) throw patternError(rejections, ctx.requestId, ctx.idioma);
  }

  const a = actorAuditPayload(ctx.actor);
  const insertRow: Record<string, unknown> = {
    organization_id: ctx.organization_id,
    created_by_user_id: ctx.actor.type === "user" ? ctx.actor.id : null,
    name: input.name ?? null,
    display_name: input.display_name ?? null,
    zip_code: input.zip_code ?? null,
    street: input.street ?? null,
    number: input.number ?? null,
    complement: input.complement ?? null,
    district: input.district ?? null,
    city: input.city ?? null,
    state: input.state ?? null,
    email: input.email ?? null,
    phone_number: input.phone_number ? canonicalPhoneBR(input.phone_number) : null,
    birthdate: input.birthdate ?? null,
    // Only when PROVIDED: without the key, the database writes the default
    // ('cliente', migration 0763), as the column invariant proves …
    ...(input.contact_type !== undefined ? { contact_type: input.contact_type } : {}),
    tags: input.tags ?? [],
    source: input.source,
    source_metadata: input.source_metadata ?? {},
    custom_fields: input.custom_fields ?? {},
    consent: input.consent ?? {},
  };

  if (input.cpf) {
    // #2522: BOTH fields or NEITHER. The `contacts_cpf_consistency` CHECK
    // rejects the whole row if only the hash is written.
    Object.assign(insertRow, await cpfFieldsToWrite(supabase, input.cpf));
  }

  const { data: created, error: insErr } = linkedLeadId
    ? await supabase.rpc("fn_create_contact_for_lead", {
        p_organization_id: ctx.organization_id,
        p_lead_id: linkedLeadId,
        p_contact: insertRow,
      })
    : await supabase.from("contacts").insert(insertRow).select(SELECT_COLS).single();

  if (insErr) {
    if (insErr.code === "PT404") throw new ApiError(404, "not_found", undefined, ctx.requestId);
    if (insErr.code === "PT409")
      throw new ApiError(
        409,
        "conflict",
        undefined,
        ctx.requestId,
        translate("This deal already has a linked contact. Refresh the profile.", ctx.idioma ?? "en"),
      );
    if (insErr.code === "42501") throw new ApiError(403, "forbidden", undefined, ctx.requestId);
    // 409 when the value already belongs to an active contact in this organization (#3084).
    const conflict = await uniqueConflictError(supabase, ctx, insertRow, insErr);
    if (conflict) throw conflict;
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, insErr.message);
  }

  // The business function already returns the record with `cpf_available` and no CPF column.
  const contact = linkedLeadId ? (created as Contact) : mapContactResponse(created as ContactRow);
  // One source of truth for the rule that this entry point opens a conversation but CSV import does not:
  // `lib/contacts/conversation-on-create.ts`.
  const conversation = await openNewContactConversation(createAdminClient(), {
    porta: options.porta ?? "manual",
    organizationId: ctx.organization_id,
    contactId: contact.id,
    phoneNumber: contact.phone_number,
    requestId: ctx.requestId,
  });

  // In "Only yours" mode, agents can't see unassigned conversations (0035),
  // and the conversation opened by contact creation used to start unassigned.
  if (conversation.aberta) {
    await assignSignupConversationToCreator(supabase, {
      organizationId: ctx.organization_id,
      conversationId: conversation.conversationId,
      actor: ctx.actor,
      requestId: ctx.requestId,
    });
  }

  await supabase
    .rpc("emit_event", {
      p_event_type: "contact.created",
      p_entity_kind: "contact",
      p_entity_id: contact.id,
      p_payload: {
        source: contact.source,
        has_email: !!contact.email,
        has_phone: !!contact.phone_number,
        has_cpf: contact.cpf_available,
      },
      p_metadata: { request_id: ctx.requestId, ...a.metadataActor },
      p_organization_id: contact.organization_id,
    })
    .then(({ error }) => {
      if (error) console.error("[contacts.create] emit_event failed", error.message);
    });

  await audit({
    action: "contact.created",
    actorUserId: a.actorUserId,
    organizationId: contact.organization_id,
    resourceType: "contact",
    resourceId: contact.id,
    requestId: ctx.requestId,
    metadata: { ...a.metadataActor, source: contact.source },
  });

  if (linkedLeadId) {
    // Record the link in the deal's timeline just as PATCH of `contact_id` does
    // (`leads/_handler.updateLeadHandler`): the field name, never its value.
    const activity = await emitLeadActivity(supabase, {
      organizationId: ctx.organization_id,
      leadId: linkedLeadId,
      contactId: contact.id,
      type: "lead_edited",
      sourceModule: "crm",
      sourceId: linkedLeadId,
      actor: ctx.actor,
      reason: `Alterou ${readableList(["contact_id"])}`,
      payload: { fields: ["contact_id"] },
    });
    if (!activity.ok) {
      await recordActivityFailure(supabase, {
        organizationId: ctx.organization_id,
        leadId: linkedLeadId,
        tipo: "lead_edited",
        origem: "contacts/_handler.createContactHandler",
        erro: activity.error,
        requestId: ctx.requestId,
      });
    }
    await audit({
      action: "lead.updated",
      actorUserId: a.actorUserId,
      organizationId: ctx.organization_id,
      resourceType: "lead",
      resourceId: linkedLeadId,
      requestId: ctx.requestId,
      metadata: { ...a.metadataActor, from: { contact_id: null }, to: { contact_id: contact.id } },
    });
  }
  return { contact, action: "created" };
}

// patch

export async function patchContactHandler(
  supabase: SB,
  ctx: HandlerCtx,
  contactId: string,
  // `null` in `phone_number` means clear the primary number (Spec 31, B2);
  // only the route schema allows it (`contactPatchSchemaDoPais`).
  input: Omit<ContactPatch, "phone_number"> & { phone_number?: string | null },
): Promise<Contact> {
  const { data: existing, error: selErr } = await supabase
    .from("contacts")
    // ⚠️ Read sensitive fields to capture **`from`** as required by rule L-06
    // ("audit with who/what/which/when/**from/to**", exceptions: "None").
    // This select used to request only `id, organization_id, is_anonymized, tags`,
    // so the audit stored only the NAMES of changed fields, with nowhere to see
    // which email had been replaced. Include `consent` because its patch is
    // now a MERGE (see below), which needs the previous
    // state.
    .select(
      "id, organization_id, is_anonymized, tags, email, phone_number, name, display_name, consent, custom_fields",
    )
    .eq("organization_id", ctx.organization_id)
    .eq("id", contactId)
    .maybeSingle();

  if (selErr) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, selErr.message);
  }
  if (!existing) {
    throw new ApiError(
      404,
      "not_found",
      undefined,
      ctx.requestId,
      translate("Contact not found.", ctx.idioma ?? "en"),
    );
  }
  if (existing.is_anonymized) {
    throw new ApiError(
      403,
      "lgpd_anonymization_irreversible",
      undefined,
      ctx.requestId,
      translate("Anonymized contact — editing blocked (LGPD).", ctx.idioma ?? "en"),
    );
  }

  // Same rules and reads as creation (all pipelines, scope `contato`, since a
  // contact has no pipeline of its own), but now CHECK THE DIFF.
  if (input.custom_fields && Object.keys(input.custom_fields).length > 0) {
    const changedFields = fieldsThatChanged(
      input.custom_fields,
      (existing as { custom_fields?: unknown }).custom_fields,
    );
    if (Object.keys(changedFields).length > 0) {
      const defs = await defsDoPadraoDaOrg(supabase, ctx.organization_id, "contato");
      const rejections = patternRejections(defs, changedFields, testWithTimeout);
      if (rejections.length > 0) throw patternError(rejections, ctx.requestId, ctx.idioma);
    }
  }

  const patch: Record<string, unknown> = {};
  if (input.name !== undefined) patch.name = input.name;
  if (input.display_name !== undefined) patch.display_name = input.display_name;
  if (input.zip_code !== undefined) patch.zip_code = input.zip_code;
  if (input.street !== undefined) patch.street = input.street;
  if (input.number !== undefined) patch.number = input.number;
  if (input.complement !== undefined) patch.complement = input.complement;
  if (input.district !== undefined) patch.district = input.district;
  if (input.city !== undefined) patch.city = input.city;
  if (input.state !== undefined) patch.state = input.state;
  // Do NOT patch `email_normalized`: it is `GENERATED ALWAYS AS
  // (lower(trim(email))) STORED` (baseline.sql:1349), and Postgres REJECTS …
  if (input.email !== undefined) patch.email = input.email;
  if (input.phone_number !== undefined) {
    patch.phone_number = input.phone_number
      ? canonicalPhoneBR(input.phone_number)
      : input.phone_number;
  }
  // Primary phone type and WhatsApp (Spec 31, B2). Omit absent fields from the patch;
  // the trigger recalculates only values the user didn't set (see migration 9043).
  if (input.phone_type !== undefined) patch.phone_type = dbPhoneType(input.phone_type);
  if (input.phone_whatsapp !== undefined) patch.phone_whatsapp = dbPhoneWhatsapp(input.phone_whatsapp);
  if (input.birthdate !== undefined) patch.birthdate = input.birthdate;
  // CONTACT TYPE (issue 3005): PATCH switches between customer and supplier.
  if (input.contact_type !== undefined) patch.contact_type = input.contact_type;
  if (input.tags !== undefined) patch.tags = input.tags;
  if (input.source !== undefined) patch.source = input.source;
  if (input.source_metadata !== undefined) patch.source_metadata = input.source_metadata;
  // REPLACE, don't merge (unlike `consent`). The editor sends the entire object
  // it rendered from the pipeline schema;
  if (input.custom_fields !== undefined) patch.custom_fields = input.custom_fields;
  if (input.consent !== undefined) {
    // MERGE by purpose; never replace.
    const previous = ((existing as { consent?: Record<string, unknown> }).consent ?? {}) as Record<
      string,
      unknown
    >;
    // The "not interested" opt-out (decision D3) can only be undone through its own route:
    if (
      "marketing" in input.consent &&
      isNotInterestedRejection(previous) &&
      JSON.stringify(input.consent.marketing) !== JSON.stringify(previous.marketing)
    ) {
      throw new ApiError(
        409,
        "state_conflict",
        { campo: "consent.marketing" },
        ctx.requestId,
        translate(
          "This contact said they are not interested. Only an administrator can undo this refusal, in the LGPD tab of the contact record.",
          ctx.idioma ?? "en",
        ),
      );
    }
    patch.consent = { ...previous, ...input.consent };
  }
  if (input.cpf !== undefined) {
    // Same rule as create (#2522): BOTH fields or NEITHER. If encryption fails
    // here, the OLD pair stays intact (hash and ciphertext are still from the …
    Object.assign(patch, await cpfFieldsToWrite(supabase, input.cpf));
  }

  if (Object.keys(patch).length === 0) {
    throw new ApiError(
      400,
      "invalid_request",
      undefined,
      ctx.requestId,
      translate("No field to update.", ctx.idioma ?? "en"),
    );
  }

  // Clearing the primary number would leave additional phones without a reply
  // number (use "Make primary" instead). Reject BEFORE the UPDATE:
  if (input.phone_number === null && (existing as { phone_number?: string | null }).phone_number) {
    const { data: extras, error: errExtras } = await supabase
      .from("contact_phones")
      .select("id")
      .eq("organization_id", ctx.organization_id)
      .eq("contact_id", contactId)
      .limit(1);
    if (errExtras) {
      throw new ApiError(500, "internal_error", undefined, ctx.requestId, errExtras.message);
    }
    if (extras && extras.length > 0) {
      throw new ApiError(
        409,
        "primary_phone_has_extras",
        undefined,
        ctx.requestId,
        translate("Make another number primary before removing this one.", ctx.idioma ?? "en"),
      );
    }
  }

  const tagServiceOrigin = input.tags !== undefined
    ? await observeServiceOrigin(createAdminClient(), ctx.organization_id, contactId)
    : null;
  patch.updated_at = new Date().toISOString();

  const { data: updated, error: updErr } = await supabase
    .from("contacts")
    .update(patch)
    .eq("organization_id", ctx.organization_id)
    .eq("id", contactId)
    .select(SELECT_COLS)
    .maybeSingle();

  if (updErr) {
    // #3084: PATCH writes to the SAME table under the SAME unique constraints.
    // The issue tested `uniq_contacts_org_email` (changing the email to one …
    const conflict = await uniqueConflictError(supabase, ctx, patch, updErr, contactId);
    if (conflict) throw conflict;
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, updErr.message);
  }
  if (!updated) {
    throw new ApiError(
      404,
      "not_found",
      undefined,
      ctx.requestId,
      translate("Contact not found after update.", ctx.idioma ?? "en"),
    );
  }

  const contact = mapContactResponse(updated as ContactRow);
  const a = actorAuditPayload(ctx.actor);
  const fields = Object.keys(patch).filter((k) => k !== "updated_at");

  /** The BEFORE/AFTER pair for the fields named in L-06. */
  const before = existing as Record<string, unknown>;
  const sensitiveFields: Record<string, unknown> = {};
  for (const field of ["email", "phone_number", "name", "display_name"]) {
    if (patch[field] !== undefined && patch[field] !== before[field]) {
      sensitiveFields[`old_${field}`] = before[field] ?? null;
      sensitiveFields[`new_${field}`] = patch[field] ?? null;
    }
  }
  if (input.consent !== undefined) {
    sensitiveFields.consent_scopes = Object.keys(input.consent);
  }

  await supabase
    .rpc("emit_event", {
      p_event_type: "contact.updated",
      p_entity_kind: "contact",
      p_entity_id: contact.id,
      p_payload: { fields },
      p_metadata: { request_id: ctx.requestId, ...a.metadataActor },
      p_organization_id: contact.organization_id,
    })
    .then(({ error }) => {
      if (error) console.error("[contacts.patch] emit_event failed", error.message);
    });

  if (input.tags !== undefined) {
    const prevTags: string[] = (existing as { tags?: string[] }).tags ?? [];
    const addedTags = input.tags.filter((t) => !prevTags.includes(t));
    if (addedTags.length) {
      await createAdminClient()
        .rpc("emit_event", {
          p_event_type: "contact.tag_added",
          p_entity_kind: "contact",
          p_entity_id: contact.id,
          p_payload: { added_tags: addedTags, tags: input.tags, service_origin: tagServiceOrigin },
          p_metadata: { request_id: ctx.requestId, ...a.metadataActor },
          p_organization_id: contact.organization_id,
        })
        .then(({ error }) => {
          if (error) console.error("[contacts.patch] emit_event failed", error.message);
        });
    }
  }

  /** #2812 (second half) — THE CONTACT GAINED A PHONE NUMBER. */
  const previousPhone = ((before as { phone_number?: string | null }).phone_number ?? "").trim();
  const currentPhone = ((contact as { phone_number?: string | null }).phone_number ?? "").trim();
  if (!previousPhone && currentPhone) {
    await createAdminClient()
      .rpc("emit_event", {
        p_event_type: "contact.phone_added",
        p_entity_kind: "contact",
        p_entity_id: contact.id,
        p_payload: { phone_number: currentPhone },
        p_metadata: { request_id: ctx.requestId, ...a.metadataActor },
        p_organization_id: contact.organization_id,
      })
      .then(({ error }) => {
        if (error) console.error("[contacts.patch] emit_event failed", error.message);
      });
  }

  await audit({
    action: "contact.updated",
    actorUserId: a.actorUserId,
    organizationId: contact.organization_id,
    resourceType: "contact",
    resourceId: contact.id,
    requestId: ctx.requestId,
    metadata: { ...a.metadataActor, fields, ...sensitiveFields },
  });

  return contact;
}

// delete

function throwOnDbError(
  err: { code?: string; message: string } | null,
  requestId: string,
  language: Idioma = "en",
): void {
  if (!err) return;
  // conversations/messages reference contacts with ON DELETE RESTRICT.
  if (err.code === "23503") {
    throw new ApiError(
      409,
      "state_conflict",
      undefined,
      requestId,
      translate("Couldn't delete: the contact still has linked records.", language),
    );
  }
  throw new ApiError(500, "internal_error", undefined, requestId, err.message);
}

/**
 * The `on delete restrict` references to `contacts` that this handler
 * deliberately does NOT delete.
 */
const PRESERVED_RESTRICT_LINKS: ReadonlyArray<{ tabela: string; rotulo: string }> = [
  { tabela: "calendar_appointments", rotulo: "appointment(s) on the calendar" },
];

/**
 * The record must exist WITHIN the caller's organization, using the same 404
 * as deletion. The link precheck uses this entry point too (#1925):
 */
async function requireExistingContact(supabase: SB, ctx: HandlerCtx, contactId: string): Promise<void> {
  const { data: existing, error: selErr } = await supabase
    .from("contacts")
    .select("id, organization_id")
    .eq("id", contactId)
    .eq("organization_id", ctx.organization_id)
    .maybeSingle();

  if (selErr) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, selErr.message);
  }
  if (!existing) {
    throw new ApiError(
      404,
      "not_found",
      undefined,
      ctx.requestId,
      translate("Contact not found.", ctx.idioma ?? "en"),
    );
  }
}

/**
 * Precheck for links that block record DELETE (issue #752), shared by the
 * UI precheck and deletion (#1925).
 */
async function countRestrictLinks(
  supabase: SB,
  ctx: HandlerCtx,
  contactId: string,
): Promise<{ vinculos: string[]; por_tabela: Record<string, number> }> {
  const links: string[] = [];
  // The UI translates and pluralizes the raw count by table. `vinculos`
  // (pt-BR text) stays the same as in the audit.
  const countsByTable: Record<string, number> = {};
  for (const link of PRESERVED_RESTRICT_LINKS) {
    const { count, error } = await supabase
      .from(link.tabela)
      .select("id", { count: "exact", head: true })
      .eq("contact_id", contactId)
      .eq("organization_id", ctx.organization_id);
    if (error) {
      // A COUNT failure does not permit deletion. Proceeding would cause the
      // very bug this precheck is meant to prevent (history …
      throw new ApiError(500, "internal_error", undefined, ctx.requestId, error.message);
    }
    if ((count ?? 0) > 0) {
      links.push(`${count} ${link.rotulo}`);
      countsByTable[link.tabela] = count ?? 0;
    }
  }
  return { vinculos: links, por_tabela: countsByTable };
}

/**
 * Check what deletion WILL find without deleting anything. The "Delete contact?"
 * dialog runs this precheck before the click (issue #1925).
 */
export async function contactRelationshipsHandler(
  supabase: SB,
  ctx: HandlerCtx,
  contactId: string,
): Promise<{ vinculos: string[]; por_tabela: Record<string, number> }> {
  await requireExistingContact(supabase, ctx, contactId);
  return countRestrictLinks(supabase, ctx, contactId);
}

export async function deleteContactHandler(
  supabase: SB,
  ctx: HandlerCtx,
  contactId: string,
): Promise<{ id: string }> {
  await requireExistingContact(supabase, ctx, contactId);

  const a = actorAuditPayload(ctx.actor);

  const { vinculos: links, por_tabela: countsByTable } = await countRestrictLinks(supabase, ctx, contactId);

  if (links.length > 0) {
    // The 409 is the SAME as the FK path (same cause and client handling),
    // but here it arrives with `messages`/`conversations` intact. …
    await audit({
      action: "contact.delete_blocked",
      actorUserId: a.actorUserId,
      organizationId: ctx.organization_id,
      resourceType: "contact",
      resourceId: contactId,
      requestId: ctx.requestId,
      metadata: { ...a.metadataActor, motivo: "vinculo_restrict", vinculos: links, apagados: [] },
    });
    throw new ApiError(
      409,
      "state_conflict",
      { vinculos: links, por_tabela: countsByTable },
      ctx.requestId,
      translate(
        "Couldn't delete: the contact still has linked records.",
        ctx.idioma ?? "en",
      ),
    );
  }

  // ONE function, ONE transaction (issue #1862).
  await revokeContactAccess(createAdminClient(), ctx.organization_id, contactId).catch(
    (err: unknown) => {
      logger.warn("revogacao dos acessos MCP do contato falhou antes da exclusao", {
        organization_id: ctx.organization_id,
        error: err instanceof Error ? err.message : String(err),
      });
    },
  );
  let deleted = false;
  try {
    const { data, error: rpcErr } = await supabase.rpc("fn_delete_contact_with_history", {
      p_contact_id: contactId,
      p_organization_id: ctx.organization_id,
    });
    throwOnDbError(rpcErr, ctx.requestId, ctx.idioma);
    deleted = data === true;
  } catch (err) {
    // `audit()` is best-effort by doctrine (it handles and reports its failure),
    // so recording here must not change the outcome of the real error.
    await audit({
      action: "contact.delete_blocked",
      actorUserId: a.actorUserId,
      organizationId: ctx.organization_id,
      resourceType: "contact",
      resourceId: contactId,
      requestId: ctx.requestId,
      metadata: { ...a.metadataActor, motivo: "falha_ao_apagar", vinculos: [], apagados: [] },
    });
    throw err;
  }

  if (!deleted) {
    // The record existed at precheck but disappeared before the call (another
    // session deleted it, or RLS hid it). Return the usual 404.
    throw new ApiError(
      404,
      "not_found",
      undefined,
      ctx.requestId,
      translate("Contact not found.", ctx.idioma ?? "en"),
    );
  }

  await supabase
    .rpc("emit_event", {
      p_event_type: "contact.deleted",
      p_entity_kind: "contact",
      p_entity_id: contactId,
      p_payload: {},
      p_metadata: { request_id: ctx.requestId, ...a.metadataActor },
      p_organization_id: ctx.organization_id,
    })
    .then(({ error }) => {
      if (error) console.error("[contacts.delete] emit_event failed", error.message);
    });

  await audit({
    action: "contact.deleted",
    actorUserId: a.actorUserId,
    organizationId: ctx.organization_id,
    resourceType: "contact",
    resourceId: contactId,
    requestId: ctx.requestId,
    metadata: a.metadataActor,
  });

  return { id: contactId };
}
