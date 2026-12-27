import { requireSupportWrite } from "@/lib/impersonate/support";
/** APPOINTMENT TYPES — create, update, and deactivate through the API. */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { resolveAuthDual, tokenWriteLimit } from "@/lib/api/auth-dual";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { listServiceTypes } from "@/lib/calendar/query";
import { MAX_EXTRA_REMINDERS } from "@/lib/calendar/reminders";
import { reminderFilledVariables } from "@/lib/calendar/reminder-by-template";
import { carriesMessages } from "@/lib/channels/capabilities";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

/** The ten values allowed by the table CHECK. Postgres rejects anything else, so reject it earlier. */
const CATEGORIES = [
  "consulta",
  "procedimento",
  "retorno",
  "visita",
  "vistoria",
  "reuniao",
  "call",
  "orcamento",
  "demonstracao",
  "outro",
] as const;

const CATEGORY_TO_DB: Record<(typeof CATEGORIES)[number], string> = {
  consulta: "consultation",
  procedimento: "procedure",
  retorno: "return_visit",
  visita: "visit",
  vistoria: "inspection",
  reuniao: "meeting",
  call: "call",
  orcamento: "quote",
  demonstracao: "demonstration",
  outro: "other",
};

const LOCAIS = ["in_person", "phone", "whatsapp", "video_link", "google_meet"] as const;

/** These limits MATCH the database CHECK by design. */
const camposDoTipo = {
  name: z.string().trim().min(2).max(80),
  category: z.enum(CATEGORIES),
  duration_minutes: z.number().int().min(5).max(1440),
  location_kind: z.enum(LOCAIS),
  description: z.string().trim().max(500).nullish(),
  location_details: z.string().trim().max(300).nullish(),
  default_owner_user_id: z.string().uuid().nullish(),
  requires_confirmation: z.boolean().optional(),
  buffer_before_minutes: z.number().int().min(0).max(720).optional(),
  buffer_after_minutes: z.number().int().min(0).max(720).optional(),
  minimum_notice_minutes: z.number().int().min(0).max(43_200).optional(),
  booking_window_days: z.number().int().min(1).max(365).optional(),
  /**
    * THE REMINDER — the two fields read by the `agenda-reminder` cron that
    * could not previously be written.
   */
  reminder_enabled: z.boolean().optional(),
  /** The DEAL BLOCK in the Google event description (#4006, doc 272 = B). */
  levar_dados_do_negocio: z.boolean().optional(),
  reminder_channel_session_id: z.string().uuid().nullish(),
  /**
    * The approved template sent when the customer's 24-hour window has closed
    * (`lib/calendar/reminder-by-template.ts`). Null = same as before:
   */
  reminder_meta_template_id: z.string().uuid().nullish(),
  /**
    * ⚠️ THIS RANGE IS NARROWER THAN THE DATABASE CHECK, DELIBERATELY
    * CONTRADICTING THE PARAGRAPH ABOVE.
   */
  /** The service's DEFAULT PRICE, in cents. */
  default_price_cents: z.number().int().min(0).max(100_000_000).nullish(),
  reminder_minutes_before: z
    .number()
    .int()
    .min(15, { message: "The reminder needs to go out at least 15 minutes before the appointment." })
    .max(10_080, { message: "The reminder can't go out more than 7 days (10080 minutes) in advance." })
    .optional(),
  /** The ADDITIONAL steps — including the missing "and again three hours before." */
  reminder_extra_offsets_minutes: z
    .array(
      z
        .number()
        .int()
        .min(15, { message: "The reminder needs to go out at least 15 minutes before the appointment." })
        .max(10_080, { message: "The reminder can't go out more than 7 days (10080 minutes) in advance." }),
    )
    .max(MAX_EXTRA_REMINDERS, {
      message: `At most ${MAX_EXTRA_REMINDERS} additional reminders per type.`,
    })
    // A duplicate is noise, not a user error: identical steps would send the
    // same reminder twice if a reader ever skipped deduplication. Remove it
    // here once instead of adding guards to every reader.
    .transform((v) => [...new Set(v)].sort((a, b) => b - a))
    .optional(),
};

const createSchema = z.object(camposDoTipo);
// Only creation can start as a draft service. The legacy PATCH does not gain
// an activation path: service scheduling is validated by the service core.
const createDraftSchema = createSchema.extend({ service_draft: z.boolean().optional() });
// Use `.partial()` instead of repeating the twelve fields as optional: that
// would create two lists to keep in sync, and the second could silently drift.
const updateSchema = createSchema.partial().extend({
  id: z.string().uuid(),
  /**
    * The TEXT sent by the cron. Empty/null = the default message. Different
    * from `reminder_template_name` (the template name at the official provider).
   */
  reminder_body: z
    .string()
    .max(1000, { message: "The reminder message fits in 1000 characters." })
    .nullish()
    .transform((v) => (v == null ? v : v.trim() === "" ? null : v.trim())),
  /**
    * Text for each additional reminder. Key = minutes before. Blank strings
    * are removed from the map (falling back to the default message).
   */
  reminder_bodies: z
    .record(
      z.string().regex(/^\d+$/),
      z.string().max(1000, { message: "The reminder message fits in 1000 characters." }),
    )
    .optional()
    .transform((v) => {
      if (!v) return v;
      const out: Record<string, string> = {};
      for (const [k, body] of Object.entries(v)) {
        const t = body.trim();
        if (t) out[k] = t;
      }
      return out;
    }),
});
const deactivateSchema = z.object({ id: z.string().uuid() });

/** THE OUT-OF-WINDOW REMINDER TEMPLATE — checked before writing. */
async function reminderTemplateRejection(
  admin: ReturnType<typeof createAdminClient>,
  organizationId: string,
  fieldShape: { reminder_meta_template_id?: string | null; reminder_channel_session_id?: string | null },
  t: (text: string) => string,
  requestId: string,
): Promise<Response | null> {
  if (!fieldShape.reminder_meta_template_id) return null;
  const { data: template, error } = await admin
    .from("meta_templates")
    .select("id, name, language, channel_session_id, parameter_format, components")
    .eq("organization_id", organizationId)
    .eq("id", fieldShape.reminder_meta_template_id)
    .maybeSingle();
  if (error)
    return fail("internal_error", t("We couldn't check the reminder template."), 500, {
      requestId,
    });
  if (!template)
    return fail("validation_failed", t("Choose an approved template from this organization."), 422, {
      requestId,
    });
  if (reminderFilledVariables(template) === null)
    return fail(
      "validation_failed",
      t(
        "This template doesn't work for the reminder: it can only have text variables in the body, from {{1}} to {{4}}, without skipping a number.",
      ),
      422,
      { requestId },
    );
  if (
    fieldShape.reminder_channel_session_id &&
    template.channel_session_id !== fieldShape.reminder_channel_session_id
  )
    return fail(
      "validation_failed",
      t("The chosen template belongs to another number. Choose a template from the number that sends the reminders."),
      422,
      { requestId },
    );
  return null;
}

/** The slug is derived from the NAME and remains stable after creation. */
function slugDe(typeName: string): string {
  return (
    typeName
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "tipo"
  );
}

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = req.headers.get("x-request-id") ?? randomUUID();
  const authz = await resolveAuthDual(req, {
    requestId,
    resource: "calendar_event_types",
    role: "viewer",
    scope: "mcp:read",
  });
  if (!authz.ok) return authz.response;

  // The SAME collector used by the MCP tool. This query used to be inline here,
  // with three more duplicates in the repo — the screen and AI gave inconsistent subsets …
  const r = await listServiceTypes(createAdminClient(), authz.organizationId, {
    incluirInativos: true,
  });
  if (!r.ok) return fail("internal_error", r.motivoParaOperador, 500, { requestId });
  // This route's wire format is snake_case and the screen already consumes it
  // that way; the collector uses domain terminology.
  return ok(
    r.tipos.map((t) => ({
      id: t.id,
      name: t.nome,
      slug: t.slug,
      description: t.descricao,
      category: t.categoria,
      duration_minutes: t.duracaoMin,
      location_kind: t.localKind,
      location_details: t.localDetalhes,
      default_owner_user_id: t.donoPadraoId,
      requires_confirmation: t.precisaConfirmacao,
      is_active: t.ativo,
      buffer_before_minutes: t.bufferAntesMin,
      buffer_after_minutes: t.bufferDepoisMin,
      minimum_notice_minutes: t.antecedenciaMinimaMin,
      booking_window_days: t.janelaDeAgendamentoDias,
      // Without these two fields, callers cannot KNOW whether the reminder is
      // enabled — only request that it be enabled.
      reminder_enabled: t.lembreteLigado,
      levar_dados_do_negocio: t.levarDadosDoNegocio,
      reminder_channel_session_id: t.lembreteCanalId ?? null,
      reminder_meta_template_id: t.lembreteModeloId ?? null,
      reminder_minutes_before: t.lembreteAntecedenciaMin,
      reminder_extra_offsets_minutes: t.lembreteDegrausExtras,
      reminder_body: t.lembreteMensagem,
      reminder_bodies: t.lembreteMensagens,
      default_price_cents: t.precoPadraoCents,
      ...(t.servico ? { service_enabled: true, booking_mode: t.servico.booking_mode, service_capacity: t.servico.capacity,
        service_revision: t.servico.revision, service_publication_mode: t.servico.publication_mode } : {}),
    })),
    { requestId },
  );
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = req.headers.get("x-request-id") ?? randomUUID();
  const authz = await resolveAuthDual(req, {
    requestId,
    resource: "calendar_event_types",
    role: "manager",
    scope: "mcp:write",
  });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.idioma ?? "en");

  const limit = await tokenWriteLimit(authz, "agenda_tipos", requestId ?? "");
  if (limit) return limit;

  const readResult = createDraftSchema.safeParse(await req.json().catch(() => ({})));
  if (!readResult.success) {
    // The Zod message goes through the dictionary, not directly into the response body:
    return fail("validation_failed", t(readResult.error.issues[0]?.message ?? "invalid body"), 422, {
      requestId,
    });
  }

  const admin = createAdminClient();
  if (readResult.data.reminder_channel_session_id) {
    const { data: channel, error: channelError } = await admin
      .from("channel_sessions")
      .select("id, provider, archived_at")
      .eq("organization_id", authz.organizationId)
      .eq("id", readResult.data.reminder_channel_session_id)
      .maybeSingle();
    if (channelError)
      return fail("internal_error", t("We couldn't check the reminder channel."), 500, {
        requestId,
      });
    if (!channel || channel.archived_at || !carriesMessages(channel.provider)) {
      return fail(
        "validation_failed",
        t("Choose a non-archived messaging channel from this organization."),
        422,
        { requestId },
      );
    }
  }
  const templateRejection = await reminderTemplateRejection(admin, authz.organizationId, readResult.data, t, requestId);
  if (templateRejection) return templateRejection;
  const { service_draft, levar_dados_do_negocio, category, ...fields } = readResult.data;
  const { data, error } = await admin
    .from("calendar_event_types")
    .insert({
      ...fields,
      category: CATEGORY_TO_DB[category],
      ...(levar_dados_do_negocio !== undefined ? { include_deal_data: levar_dados_do_negocio } : {}),
      ...(service_draft ? { service_enabled: true, is_active: false, default_owner_user_id: null } : {}),
      organization_id: authz.organizationId,
      slug: slugDe(readResult.data.name),
    })
    .select("id, slug")
    .single();

  if (error) {
    // 23505 means a duplicate slug — an expected rejection, not a system error.
    if (error.code === "23505") {
      return fail("conflict", `There's already a type named "${readResult.data.name}".`, 409, {
        requestId,
      });
    }
    return fail("internal_error", error.message, 500, { requestId });
  }

  await audit({
    actorUserId: authz.actor.type === "user" ? authz.actor.id : null,
    actorApiTokenId: authz.apiTokenId ?? null,
    action: "agenda.tipo_criado",
    organizationId: authz.organizationId,
    resourceType: "calendar_event_types",
    resourceId: data.id,
    metadata: {
      nome: readResult.data.name,
      categoria: readResult.data.category,
      duracao: readResult.data.duration_minutes,
    },
  });
  return ok(data, { requestId, status: 201 });
}

export async function PATCH(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = req.headers.get("x-request-id") ?? randomUUID();
  const authz = await resolveAuthDual(req, {
    requestId,
    resource: "calendar_event_types",
    role: "manager",
    scope: "mcp:write",
  });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.idioma ?? "en");

  const limit = await tokenWriteLimit(authz, "agenda_tipos", requestId ?? "");
  if (limit) return limit;

  const readResult = updateSchema.safeParse(await req.json().catch(() => ({})));
  if (!readResult.success) {
    // As with POST: translate at the boundary so reminder rejections are
    // readable to Spanish-speaking operators.
    return fail("validation_failed", t(readResult.error.issues[0]?.message ?? "invalid body"), 422, {
      requestId,
    });
  }
  const { id, ...bruto } = readResult.data;
  const fieldShape: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(bruto)) {
    if (v === undefined) continue;
    if (k === "levar_dados_do_negocio") fieldShape.include_deal_data = v;
    else if (k === "category") fieldShape.category = CATEGORY_TO_DB[v as (typeof CATEGORIES)[number]] ?? v;
    else fieldShape[k] = v;
  }
  if (Object.keys(fieldShape).length === 0) {
    // Reject instead of issuing an empty UPDATE: claiming "updated" when
    // nothing changed is the same kind of lie as "Marked ✓" without a database row.
    return fail("validation_failed", t("No field to change."), 422, { requestId });
  }

  const admin = createAdminClient();
  if (readResult.data.reminder_channel_session_id) {
    const { data: channel, error: channelError } = await admin
      .from("channel_sessions")
      .select("id, provider, archived_at")
      .eq("organization_id", authz.organizationId)
      .eq("id", readResult.data.reminder_channel_session_id)
      .maybeSingle();
    if (channelError)
      return fail("internal_error", t("We couldn't check the reminder channel."), 500, {
        requestId,
      });
    if (!channel || channel.archived_at || !carriesMessages(channel.provider)) {
      return fail(
        "validation_failed",
        t("Choose a non-archived messaging channel from this organization."),
        422,
        { requestId },
      );
    }
  }
  const templateRejection = await reminderTemplateRejection(admin, authz.organizationId, readResult.data, t, requestId);
  if (templateRejection) return templateRejection;
  const { data, error } = await admin
    .from("calendar_event_types")
    .update(fieldShape)
    .eq("id", id)
    .eq("organization_id", authz.organizationId)
    .select("id")
    .maybeSingle();

  if (error) return fail("internal_error", error.message, 500, { requestId });
  if (!data) return fail("not_found", t("Appointment type not found."), 404, { requestId });

  await audit({
    actorUserId: authz.actor.type === "user" ? authz.actor.id : null,
    actorApiTokenId: authz.apiTokenId ?? null,
    action: "agenda.tipo_alterado",
    organizationId: authz.organizationId,
    resourceType: "calendar_event_types",
    resourceId: id,
    metadata: { campos: Object.keys(fieldShape) },
  });
  return ok(data, { requestId });
}

export async function DELETE(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = req.headers.get("x-request-id") ?? randomUUID();
  const authz = await resolveAuthDual(req, {
    requestId,
    resource: "calendar_event_types",
    role: "manager",
    scope: "mcp:write",
  });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.idioma ?? "en");

  const limit = await tokenWriteLimit(authz, "agenda_tipos", requestId ?? "");
  if (limit) return limit;

  const readResult = deactivateSchema.safeParse(await req.json().catch(() => ({})));
  if (!readResult.success) return fail("validation_failed", t("invalid body"), 422, { requestId });

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("calendar_event_types")
    .update({ is_active: false })
    .eq("id", readResult.data.id)
    .eq("organization_id", authz.organizationId)
    .select("id")
    .maybeSingle();

  if (error) return fail("internal_error", error.message, 500, { requestId });
  if (!data) return fail("not_found", t("Appointment type not found."), 404, { requestId });

  await audit({
    actorUserId: authz.actor.type === "user" ? authz.actor.id : null,
    actorApiTokenId: authz.apiTokenId ?? null,
    action: "agenda.tipo_desativado",
    organizationId: authz.organizationId,
    resourceType: "calendar_event_types",
    resourceId: readResult.data.id,
    metadata: {},
  });
  return ok(data, { requestId });
}
