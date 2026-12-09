import { calendarTitle } from "@/lib/calendar/apresentacao";
import { redirect } from "next/navigation";
import { headers } from "next/headers";

import {
  returnUrl,
  missingGoogleConnectionRequirements,
  isGoogleConfigured,
  localOriginFromHeaders,
} from "@/lib/calendar/google/config";
import { pipelinesWithDateFields } from "@/lib/calendar/datas-dos-negocios";
import { readLayerChoice } from "@/lib/calendar/preferencia-da-camada";
import { calendarOwners } from "@/lib/calendar/donos-da-agenda";
import { readExternalBusyTimes } from "@/lib/calendar/ocupacao-externa";
import { PROVEDOR_GOOGLE } from "@/lib/calendar/tipos";
import { requireAuth, resolveActiveOrg, sessionMetadata } from "@/lib/auth/server";
import { todayInTimeZone, seedWeek } from "@/lib/calendar/semana-semente";
import { isUsableTimeZone } from "@/lib/tempo/fusos";
import { contactName, type NameableContact } from "@/lib/contacts/rotulo-do-contato";
import { logger } from "@/lib/logger";
import { ROLE_RANK } from "@/lib/auth/types";
import { createClient } from "@/lib/supabase/server";

import type { Appointment as AgendamentoDaTela } from "@/components/calendar/tipos";

import { CalendarClient } from "./_client";

export const dynamic = "force-dynamic";

/** The calendar. */
/**
 * A PostgREST embed returns an object for a to-one foreign key or an array
 * when the type generator cannot prove the relationship is to-one.
 */
function embeddedContactName(c: NameableContact | NameableContact[] | null): string | undefined {
  return contactName(Array.isArray(c) ? (c[0] ?? null) : c) ?? undefined;
}

export default async function CalendarPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  const requestHeaders = await headers();
  const localOrigin = localOriginFromHeaders(requestHeaders);

  // Use `user.timezone`, not `user_metadata.timezone`: AuthUser exposes the
  // fields screens need rather than the raw metadata.
  const displayTimeZone = user.timezone ?? null;

  // Resolve on the server: `GOOGLE_CALENDAR_*` variables are server-only and
  // must not reach the client.
  /**
   * The initial data comes from the server, not a hook, because the read route
   * does not exist yet.
   */
  const supabase = await createClient();

  /** Use the organization's clock, as decided by the product owner (2026-09-20, #1350). */
  const calendarTimeZone = isUsableTimeZone(activeOrg.timezone);
  const { de: start, ate: end } = seedWeek(new Date(), calendarTimeZone);
  /** Today's date in the organization's time zone, so the client uses the same date. */
  const todayInOrganization = todayInTimeZone(new Date(), calendarTimeZone);

  // Use `.eq("organization_id", activeOrg.orgId)` in every query on this page
  // rather than relying on RLS alone.
  const [{ data: eventTypes }, { data: appointmentRows }, { data: presentation }, { data: pipelines }] = await Promise.all([
    supabase
      .from("calendar_event_types")
      .select(
        "id, name, duration_minutes, location_kind, location_details, is_active, default_owner_user_id, service_enabled, booking_mode",
      )
      .eq("organization_id", activeOrg.orgId)
      .eq("is_active", true)
      .order("name"),
    supabase
      .from("calendar_appointments")
      .select(
        "id, revision, title, starts_at, ends_at, status, owner_user_id, team_guest_user_ids, contact_id, event_type_id, location_kind, contacts(name, display_name)",
      )
      .eq("organization_id", activeOrg.orgId)
      .gte("starts_at", start.toISOString())
      .lt("starts_at", end.toISOString())
      .order("starts_at"),
    supabase.from("organizations").select("settings").eq("id", activeOrg.orgId).maybeSingle(),
    // Only `id`, `name`, and `settings`: date fields are in `settings.fields`,
    // which supplies the options for the calendar layer.
    supabase
      .from("crm_pipelines")
      .select("id, name, settings")
      .eq("organization_id", activeOrg.orgId)
      .eq("is_archived", false)
      .order("position"),
  ]);

  /** Busy time from events the owner creates in Google rather than in this app. */
  // The screen reads external busy time once via `lib/calendar/ocupacao-externa`,
  // the same read the route uses.
  const { donos: owners, erro: ownersError } = await calendarOwners(activeOrg.orgId);
  if (ownersError) {
    logger.warn("[agenda.page] donos da agenda não vieram", { erro: ownersError });
  }

  const { blocos: externalBlocks } = await readExternalBusyTimes(
    supabase,
    {
      organizationId: activeOrg.orgId,
      de: start.toISOString(),
      ate: end.toISOString(),
    },
    owners,
  );

  // Find which account is connected. The card never received this prop, so
  // its "Calendar connected" branch was unreachable and it still offered "Connect Google".
  const { data: connections } = await supabase
    .from("calendar_connections")
    .select("account_email, status")
    .eq("organization_id", activeOrg.orgId)
    .eq("user_id", user.id)
    // ⚠️ Use the constant, not the literal. The old `.eq("provider", "google")`
    // used a value the `calendar_connections` CHECK disallows, so the query
    // always matched zero rows. As a result, `contaConectada` was `null`,
    // the card never showed "Calendar connected", and "Connect Google" remained
    // visible after the person connected. Reconnecting just repeated the
    // cycle.
    .eq("provider", PROVEDOR_GOOGLE)
    .neq("status", "disconnected")
    .order("account_email");

  // `await`: the credential can now come from the database (migration 0201),
  // not just `.env`.
  const googleConfigured = await isGoogleConfigured();
  const missingGoogleSettings = googleConfigured ? [] : await missingGoogleConnectionRequirements();

  // Pipelines that declare date fields supply the calendar layer, using the
  // same criteria as the pipeline calendar.
  const pipelinesWithDates = pipelinesWithDateFields(
    (
      (pipelines ?? []) as Array<{
        id: string;
        name: string;
        settings: Record<string, unknown> | null;
      }>
    ).map((f) => ({ id: f.id, nome: f.name, settings: f.settings })),
  );

  /**
   * Read the user's selection (#4436) from `raw_user_meta_data` only when
   * there is a calendar layer to offer.
   */
  const layerSelection =
    pipelinesWithDates.length > 0
      ? readLayerChoice(await sessionMetadata(), pipelinesWithDates)
      : undefined;

  return (
    <CalendarClient
      tituloDaAgenda={calendarTitle(presentation?.settings)}
      // The organization's resolved time zone governs the entire grid.
      fusoDaAgenda={calendarTimeZone}
      fusoDeApresentacao={displayTimeZone}
      // Use the same date as the initial query. Otherwise the client uses the
      // browser's `new Date()` and the discrepancy comes back.
      hojeNaOrganizacao={todayInOrganization}
      // Use the logged-in user from the server so the screen can tell whether
      // the current user owns the calendar.
      usuarioId={user.id}
      // The "Deal dates" layer (#3221) includes only pipelines that declare a
      // deal date field.
      funisComDatas={pipelinesWithDates}
      // Restore the user's saved pipeline and field on any device (#4436).
      // The selection is validated above.
      escolhaDaCamada={layerSelection}
      googleConfigurado={googleConfigured}
      contaConectada={connections?.map((c) => c.account_email).join(", ") || null}
      enderecoDeRetorno={returnUrl(localOrigin ?? undefined)}
      faltaNoGoogle={missingGoogleSettings}
      // Only installation admins can access the OAuth app screen. It lives
      // under `/admin` and calls `notFound()` for everyone else.
      linkDeConfiguracaoDoGoogle={
        user.is_platform_admin && !user.support ? "/admin/google" : undefined
      }
      // The booking route requires `agent` or higher. A `viewer` gets 403, as does
      // read-only support, which `resolveActiveOrg` treats as `viewer`.
      podeMarcar={ROLE_RANK[activeOrg.role] >= ROLE_RANK.agent}
      tiposIniciais={(eventTypes ?? []).map((t) => ({
        id: t.id,
        nome: t.name,
        duracaoMin: t.duration_minutes,
        // The person who actually handles this event type. Without this field,
        // the screen showed the first person and booked on their calendar.
        donoId: t.default_owner_user_id ?? null,
        servicoColetivo: t.service_enabled && t.booking_mode !== "individual",
        servico: t.service_enabled,
        // Pass the actual location. The `select` already returned `location_kind`
        // and `location_details`, but the mapping used to discard them.
        localKind: t.location_kind ?? null,
        localDetalhes: t.location_details ?? null,
      }))}
      agendamentosIniciais={(
        (appointmentRows ?? []).map((a) => ({
          id: a.id,
          revision: a.revision,
          titulo: a.title ?? "Appointment",
          responsavelId: a.owner_user_id ?? "",
          convidadosDaEquipe: a.team_guest_user_ids,
          tipoId: a.event_type_id,
          comeca: a.starts_at,
          termina: a.ends_at,
          origem: "ui" as const,
          situacao: a.status as "confirmed",
          // The subtitle promises "with whom", the only detail the server
          // had not been providing.
          quemSeraAtendido: embeddedContactName(a.contacts),
        })) as AgendamentoDaTela[]
      ).concat(
        /** Google busy time goes in the same list, with `origem: "google_sync"`. */
        externalBlocks.map((e) => {
          return {
            id: e.id,
            titulo: "Busy",
            responsavelId: e.donoId ?? "",
            comeca: e.iniciaEm,
            termina: e.terminaEm,
            origem: "google_sync" as const,
            situacao: "confirmed" as const,
          };
        }) as AgendamentoDaTela[],
      )}
    />
  );
}
