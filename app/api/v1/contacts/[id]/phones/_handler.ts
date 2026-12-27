/**
 * Phone numbers beyond the primary number (Spec 31, B2): add, edit type /
 * WhatsApp / label, remove, and make primary.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";
import type { AuditAction } from "@/lib/audit/actions";
import { ApiError } from "@/lib/api/types";
import { canonicalPhoneBR, normalizePhoneBR } from "@/lib/channels/phone-variants";
import { DEFAULT_COUNTRY, organizationProfile } from "@/lib/legal/country-profile";
import {
  phoneMessage,
  PHONE_REGEX,
  type ExtraPhoneCreate,
  type ExtraPhonePatch,
} from "@/lib/schemas/contacts";
import { translate } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import { createAdminClient } from "@/lib/supabase/admin";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A malformed ID never reaches Postgres (which would respond with 500 for `22P02`). */
export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

export interface PhoneCtx {
  supabase: SupabaseClient;
  organizationId: string;
  contactId: string;
  actorUserId: string;
  requestId: string;
  idioma?: Idioma;
}

/** The API response shape for an additional number (intentionally without `wa_lid`). */
export interface ExtraPhoneApi {
  id: string;
  phone_number: string;
  type: string;
  whatsapp: string;
  label: string | null;
  origin: string;
  created_at: string;
}

interface PhoneRow {
  id: string;
  phone_number: string;
  type: string;
  whatsapp: string;
  label: string | null;
  source: string;
  created_at: string;
}

const ADDITIONAL_PHONE_COLUMNS = "id, phone_number, type, whatsapp, label, source, created_at";

const PHONE_TYPE_TO_DB: Record<string, string> = {
  celular: "mobile",
  fixo: "landline",
  outro: "other",
};

const PHONE_TYPE_TO_API: Record<string, string> = {
  mobile: "celular",
  landline: "fixo",
  other: "outro",
};

const PHONE_WHATSAPP_TO_DB: Record<string, string> = {
  sim: "yes",
  nao: "no",
  nao_sei: "unknown",
};

const PHONE_WHATSAPP_TO_API: Record<string, string> = {
  yes: "sim",
  no: "nao",
  unknown: "nao_sei",
};

const PHONE_SOURCE_TO_API: Record<string, string> = {
  merge: "fusao",
  import: "importacao",
  prospecting: "prospeccao",
};

export function dbPhoneType(value: string): string {
  return PHONE_TYPE_TO_DB[value] ?? value;
}

export function dbPhoneWhatsapp(value: string): string {
  return PHONE_WHATSAPP_TO_DB[value] ?? value;
}

export function apiPhoneType(value: string): string {
  return PHONE_TYPE_TO_API[value] ?? value;
}

export function apiPhoneWhatsapp(value: string): string {
  return PHONE_WHATSAPP_TO_API[value] ?? value;
}

export function apiPhoneSource(value: string): string {
  return PHONE_SOURCE_TO_API[value] ?? value;
}

function language(ctx: PhoneCtx): Idioma {
  return ctx.idioma ?? "en";
}

function mapAdditionalPhone(row: PhoneRow): ExtraPhoneApi {
  return {
    id: row.id,
    phone_number: row.phone_number,
    type: apiPhoneType(row.type),
    whatsapp: apiPhoneWhatsapp(row.whatsapp),
    label: row.label,
    origin: apiPhoneSource(row.source),
    created_at: row.created_at,
  };
}

function databaseError(ctx: PhoneCtx, message: string): ApiError {
  return new ApiError(500, "internal_error", undefined, ctx.requestId, message);
}

/** 23505: the number (or `lid`) already belongs to another active record in the organization. */
function phoneInUseError(ctx: PhoneCtx, message?: string): ApiError {
  return new ApiError(
    409,
    "phone_in_use",
    undefined,
    ctx.requestId,
    message ?? translate("This number is already on another record.", language(ctx)),
  );
}

/**
 * The active contact record in the organization, or 404. As with contact PATCH,
 * merged and anonymized records cannot receive new numbers.
 */
async function loadActiveContact(ctx: PhoneCtx): Promise<{ id: string; phone_number: string | null }> {
  const { data, error } = await ctx.supabase
    .from("contacts")
    .select("id, phone_number")
    .eq("organization_id", ctx.organizationId)
    .eq("id", ctx.contactId)
    .is("is_merged_into", null)
    .eq("is_anonymized", false)
    .maybeSingle();
  if (error) throw databaseError(ctx, error.message);
  if (!data) {
    throw new ApiError(
      404,
      "not_found",
      undefined,
      ctx.requestId,
      translate("Contact not found.", language(ctx)),
    );
  }
  return data as { id: string; phone_number: string | null };
}

/**
 * The E.164 number, using the SAME rules as `PATCH /contacts/{id}` (`telefoneDoPais`):
 * in Brazil, national numbers get +55; elsewhere, the input must already be E.164.
 */
async function normalizePhone(ctx: PhoneCtx, raw: string): Promise<string> {
  const profile = await organizationProfile(ctx.supabase, ctx.organizationId);
  const isBrazilian = profile.codigo === DEFAULT_COUNTRY;
  const e164 = isBrazilian
    ? normalizePhoneBR(raw)
    : PHONE_REGEX.test(raw.trim())
      ? raw.trim()
      : null;
  if (!e164) {
    throw new ApiError(
      422,
      "invalid_phone",
      undefined,
      ctx.requestId,
      isBrazilian
        ? translate("Invalid phone. Enter area code and number.", language(ctx))
        : phoneMessage(profile, language(ctx)),
    );
  }
  return e164;
}

/** Records that the contact gained a primary number, as contact PATCH already does. */
async function emitPhoneAdded(ctx: PhoneCtx, phoneNumber: string): Promise<void> {
  await createAdminClient()
    .rpc("emit_event", {
      p_event_type: "contact.phone_added",
      p_entity_kind: "contact",
      p_entity_id: ctx.contactId,
      p_payload: { phone_number: phoneNumber },
      p_metadata: { request_id: ctx.requestId, actor_user_id: ctx.actorUserId },
      p_organization_id: ctx.organizationId,
    })
    .then(({ error }) => {
      if (error) console.error("[contacts.phones] emit_event failed", error.message);
    });
}

async function auditPhoneChange(
  ctx: PhoneCtx,
  action: AuditAction,
  contactId: string,
  metadata: Record<string, unknown>,
): Promise<void> {
  await audit({
    action,
    actorUserId: ctx.actorUserId,
    organizationId: ctx.organizationId,
    resourceType: "contact",
    resourceId: contactId,
    requestId: ctx.requestId,
    metadata,
  });
}

/**
 * `POST /contacts/{id}/phones`. With NO primary number, the number becomes primary
 * (`became_primary`). Otherwise it becomes an additional number with origin `manual`.
 */
export async function addPhone(
  ctx: PhoneCtx,
  input: ExtraPhoneCreate,
): Promise<{ became_primary: true } | ExtraPhoneApi> {
  const contact = await loadActiveContact(ctx);
  const phoneNumber = await normalizePhone(ctx, input.phone_number);

  if (!contact.phone_number) {
    // Include only supplied fields; the database trigger fills in the rest.
    const patch: Record<string, unknown> = {
      phone_number: phoneNumber,
      updated_at: new Date().toISOString(),
    };
    if (input.type !== undefined) patch.phone_type = dbPhoneType(input.type);
    if (input.whatsapp !== undefined) patch.phone_whatsapp = dbPhoneWhatsapp(input.whatsapp);
    // Keep the entered label: since 9354, the primary number stores a label
    // (`phone_label`), and a number added to an empty record becomes primary.
    if (input.label) patch.phone_label = input.label;
    const { data, error } = await ctx.supabase
      .from("contacts")
      .update(patch)
      .eq("organization_id", ctx.organizationId)
      .eq("id", ctx.contactId)
      // CONDITIONAL (#4242, item 4): write only if the record STILL has no
      // primary number. Two concurrent requests — two tabs or people — can read
      // null `phone_number` in `loadActiveContact`; without this condition, the
      // second update overwrites the first number and silently loses it.
      .is("phone_number", null)
      .select("id")
      .maybeSingle();
    if (error) {
      if (error.code === "23505") throw phoneInUseError(ctx);
      throw databaseError(ctx, error.message);
    }
    if (data) {
      await auditPhoneChange(ctx, "contact.primary_phone_changed", ctx.contactId, {
        became_primary: true,
        type: input.type ?? null,
        whatsapp: input.whatsapp ?? null,
      });
      await emitPhoneAdded(ctx, phoneNumber);
      return { became_primary: true };
    }
    // The other request wrote first. This number isn't lost: it is added as an
    // additional number, as usual for records that already have a primary number.
  } else if (canonicalPhoneBR(contact.phone_number) === phoneNumber) {
    throw phoneInUseError(
      ctx,
      translate("This number is already this profile's main number.", language(ctx)),
    );
  }

  return insertAdditionalPhone(ctx, phoneNumber, input);
}

/** A new number for a record that already has a primary number (or just gained one in a race). */
async function insertAdditionalPhone(
  ctx: PhoneCtx,
  phoneNumber: string,
  input: ExtraPhoneCreate,
): Promise<ExtraPhoneApi> {
  const row: Record<string, unknown> = {
    organization_id: ctx.organizationId,
    contact_id: ctx.contactId,
    phone_number: phoneNumber,
    source: "manual",
  };
  if (input.type !== undefined) row.type = dbPhoneType(input.type);
  if (input.whatsapp !== undefined) row.whatsapp = dbPhoneWhatsapp(input.whatsapp);
  if (input.label) row.label = input.label;

  const { data, error } = await ctx.supabase
    .from("contact_phones")
    .insert(row)
    .select(ADDITIONAL_PHONE_COLUMNS)
    .single();
  if (error) {
    if (error.code === "23505") throw phoneInUseError(ctx);
    throw databaseError(ctx, error.message);
  }
  const extra = mapAdditionalPhone(data as PhoneRow);
  await auditPhoneChange(ctx, "contact.extra_phone_added", ctx.contactId, {
    extra_phone_id: extra.id,
    type: extra.type,
    whatsapp: extra.whatsapp,
    origin: extra.origin,
  });
  return extra;
}

/** `PATCH /contacts/{id}/phones/{phoneId}`: type, WhatsApp, and label. */
export async function editExtraPhone(
  ctx: PhoneCtx,
  phoneId: string,
  input: ExtraPhonePatch,
): Promise<ExtraPhoneApi> {
  await loadActiveContact(ctx);
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (input.type !== undefined) patch.type = dbPhoneType(input.type);
  if (input.whatsapp !== undefined) patch.whatsapp = dbPhoneWhatsapp(input.whatsapp);
  if (input.label !== undefined) patch.label = input.label ? input.label : null;

  const { data, error } = await ctx.supabase
    .from("contact_phones")
    .update(patch)
    .eq("organization_id", ctx.organizationId)
    .eq("contact_id", ctx.contactId)
    .eq("id", phoneId)
    .select(ADDITIONAL_PHONE_COLUMNS)
    .maybeSingle();
  if (error) throw databaseError(ctx, error.message);
  if (!data) throw phoneNotFoundError(ctx);

  const extra = mapAdditionalPhone(data as PhoneRow);
  await auditPhoneChange(ctx, "contact.extra_phone_updated", ctx.contactId, {
    extra_phone_id: extra.id,
    campos: Object.keys(patch).filter((c) => c !== "updated_at"),
  });
  return extra;
}

/** `DELETE /contacts/{id}/phones/{phoneId}`. */
export async function removeExtraPhone(ctx: PhoneCtx, phoneId: string): Promise<void> {
  await loadActiveContact(ctx);
  const { data, error } = await ctx.supabase
    .from("contact_phones")
    .delete()
    .eq("organization_id", ctx.organizationId)
    .eq("contact_id", ctx.contactId)
    .eq("id", phoneId)
    .select("id")
    .maybeSingle();
  if (error) throw databaseError(ctx, error.message);
  if (!data) throw phoneNotFoundError(ctx);
  await auditPhoneChange(ctx, "contact.extra_phone_removed", ctx.contactId, { extra_phone_id: phoneId });
}

/**
 * `POST /contacts/{id}/phones/{phoneId}/primary`: switch numbers in one operation
 * using `fn_make_phone_primary` (migration 9048).
 */
export async function makePhonePrimary(ctx: PhoneCtx, phoneId: string): Promise<void> {
  const { error } = await ctx.supabase.rpc("fn_make_phone_primary", {
    p_org: ctx.organizationId,
    p_contato: ctx.contactId,
    p_extra: phoneId,
  });
  if (error) {
    if (error.code === "P0002") throw phoneNotFoundError(ctx);
    if (error.code === "23505") throw phoneInUseError(ctx);
    throw databaseError(ctx, error.message);
  }
  await auditPhoneChange(ctx, "contact.primary_phone_changed", ctx.contactId, {
    became_primary: false,
    extra_phone_id: phoneId,
  });
}

function phoneNotFoundError(ctx: PhoneCtx): ApiError {
  return new ApiError(
    404,
    "not_found",
    undefined,
    ctx.requestId,
    translate("Phone number not found on this profile.", language(ctx)),
  );
}
