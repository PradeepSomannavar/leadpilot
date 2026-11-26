import { NextResponse, type NextRequest } from "next/server";
import { refreshCatalog, syncCalendar } from "@/lib/agenda/google/calendar-executor";
import { apenasDeMembrosAtivos } from "@/lib/agenda/google/membros";
import { janelaDaRodada, LOTE_DE_CONEXOES } from "@/lib/agenda/google/rodizio-de-conexoes";
import { comIdDaRequisicao, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { recursoOcioso } from "@/lib/cron/piso-ocioso";
export const dynamic = "force-dynamic";
/** The same deadline the RPC gives the calendar that failed (`sync_next_attempt_at` + 15 min). */
const CATALOG_BACKOFF_MS = 15 * 60_000;

/** WHAT RUNS AFTER THE IDLE-FLOOR GATE (#3773), in file order. */
const PASSOS_DEPOIS_DO_PORTAO = [
  "const db",
  "const {count}",
  "const eligibleConnections",
  "const rotationWindow",
  "const {data, error}",
  "if (error)",
  "const connections",
  "const effects",
  "let remainingCalendars",
  "for (connection of connections)",
  "for ([organizationId, amount] of effects)",
  "return",
] as const;
void PASSOS_DEPOIS_DO_PORTAO;

async function executar(req: NextRequest) {
  if (!autorizaCron(req))
    return comIdDaRequisicao(NextResponse.json(
      { error: { code: "unauthenticated", message: "invalid cron secret" } },
      { status: 401 },
    ), req);
  // THE IDLE FLOOR (#3731): an installation with no healthy Google connection has no
  // calendar to sync, and the every-minute run was hitting the database (count + …
  if (await recursoOcioso("agenda_google")) return ok({ pulado: "recurso_ocioso" });
  const db = createAdminClient();
  // Up to here the rotation WAS the connection's `updated_at`: the run read
  // `order=updated_at.asc&limit=25` and stamped `updated_at` on every connection in the …
  const { count: totalEligible } = await db
    .from("calendar_connections")
    .select("id", { count: "exact", head: true })
    .eq("status", "healthy")
    .eq("provider", "google_calendar");
  const eligibleConnections = () =>
    db
      .from("calendar_connections")
      .select("id,organization_id,user_id,calendar_selection_revision,catalog_retry_at")
      .eq("status", "healthy")
      .eq("provider", "google_calendar")
      .order("id");
  const rotationWindow = janelaDaRodada(totalEligible, new Date());
  const { data: raw, error } = rotationWindow
    ? await eligibleConnections().range(rotationWindow.inicio, rotationWindow.fim)
    : await eligibleConnections().limit(LOTE_DE_CONEXOES);
  if (error)
    return comIdDaRequisicao(NextResponse.json(
      { error: { code: "internal_error", message: "Couldn't read the Google connections." } },
      { status: 500 },
    ), req);
  const connections = await apenasDeMembrosAtivos(db, raw ?? []);
  const effects = new Map<string, number>();
  let remainingCalendars = 25;
  for (const connection of connections) {
    if (remainingCalendars === 0) break;
    const org = connection.organization_id;
    let complete = true;
    let completedCalendars = 0;
    try {
      const { data: catalog } = await db
        .from("calendar_connection_calendars")
        .select("catalog_checked_at")
        .eq("organization_id", org)
        .eq("connection_id", connection.id)
        .order("catalog_checked_at", { nullsFirst: true })
        .limit(1);
      if (
        !catalog?.[0]?.catalog_checked_at ||
        Date.parse(catalog[0].catalog_checked_at) < Date.now() - 86_400_000
      ) {
        // Only success writes `catalog_checked_at`. Without this backoff, the catalog
        // read that fails (429, 5xx, 403) would be repeated on every tick of the cron …
        if (connection.catalog_retry_at && Date.parse(connection.catalog_retry_at) > Date.now()) continue;
        try {
          await refreshCatalog(db, org, connection.id);
        } catch (catalogError) {
          await db
            .from("calendar_connections")
            .update({ catalog_retry_at: new Date(Date.now() + CATALOG_BACKOFF_MS).toISOString() })
            .eq("organization_id", org)
            .eq("id", connection.id);
          throw catalogError;
        }
        effects.set(org, (effects.get(org) ?? 0) + 1);
      }
      const { data: calendars, error: calendarError } = await db
        .from("calendar_connection_calendars")
        .select("id,external_calendar_id,counts_for_conflicts,is_destination")
        .eq("organization_id", org)
        .eq("connection_id", connection.id)
        .eq("available", true)
        .lte("sync_next_attempt_at", new Date().toISOString())
        .order("sync_next_attempt_at")
        .limit(remainingCalendars);
      if (calendarError) throw calendarError;
      for (const calendar of calendars ?? []) {
        if (!calendar.counts_for_conflicts && !calendar.is_destination) {
          const { data: serviceSources, error: sourceError } = await db.from("calendar_service_calendar_sources")
            .select("event_type_id").eq("organization_id", org).eq("calendar_id", calendar.id).limit(1);
          const { data: serviceDestinations, error: destinationError } = await db.from("calendar_event_types")
            .select("id").eq("organization_id", org).eq("destination_calendar_id", calendar.id).eq("service_enabled", true).limit(1);
          if (sourceError || destinationError) throw sourceError ?? destinationError;
          const { data: linked, error: linkError } = await db
            .from("calendar_google_reconcilable_appointments")
            .select("id")
            .eq("organization_id", org)
            .eq("google_connection_id", connection.id)
            .eq("google_calendar_id", calendar.external_calendar_id)
            .limit(1);
          if (linkError) throw linkError;
          if (!linked?.length && !serviceSources?.length && !serviceDestinations?.length) {
            // No consumer right now: pull it off the start of the batch. A future
            // choice rearms the deadline in the selection RPC itself.
            const { error: deferredError } = await db
              .from("calendar_connection_calendars")
              .update({ sync_next_attempt_at: new Date(Date.now() + 86_400_000).toISOString() })
              .eq("organization_id", org)
              .eq("connection_id", connection.id)
              .eq("id", calendar.id);
            if (deferredError) throw deferredError;
            continue;
          }
        }
        remainingCalendars -= 1;
        const result = await syncCalendar(db, org, calendar.id);
        if (result !== "complete") complete = false;
        else completedCalendars += 1;
        // The page deferred by a busy link also consumed a Google read.
        if (result !== "busy") effects.set(org, (effects.get(org) ?? 0) + 1);
        // The mark of THIS calendar's own read. `last_sync_at` is per calendar,
        // not per account:
        if (result === "complete" || result === "partial") {
          const { error: stampError } = await db
            .from("calendar_connection_calendars")
            .update({ last_sync_at: new Date().toISOString() })
            .eq("organization_id", org)
            .eq("connection_id", connection.id)
            .eq("id", calendar.id);
          if (stampError) throw stampError;
        }
      }
      // ONLY WRITES WHAT CHANGED (#3695). This `update` was unconditional:
      if (complete && completedCalendars > 0) {
        const { error: stampError } = await db
          .from("calendar_connections")
          .update({
            last_sync_error: null,
            last_sync_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq("organization_id", org)
          .eq("id", connection.id);
        if (stampError) throw stampError;
      }
    } catch {
      await db
        .from("calendar_connections")
        .update({
          last_sync_error:
            "Couldn't update the calendars. Check the connection in the settings.",
        })
        .eq("organization_id", org)
        .eq("id", connection.id);
      effects.set(org, (effects.get(org) ?? 0) + 1);
    }
  }
  for (const [organizationId, amount] of effects) {
    if (amount > 0)
      await audit({
        action: "agenda.google.sync_executado",
        organizationId,
        metadata: { direcao: "volta", calendarios: amount },
      });
  }
  return comIdDaRequisicao(NextResponse.json({ data: { conexoes: connections.length, organizacoes: effects.size } }), req);
}
export const GET = executar;
export const POST = executar;
