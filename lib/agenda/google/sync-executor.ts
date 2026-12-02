import { randomUUID } from "node:crypto";
import { observeMeeting, type MeetingObservation } from "./meet";
import type { SupabaseClient } from "@supabase/supabase-js";
import { nomeDoContato } from "@/lib/contacts/rotulo-do-contato";
import {
  paraEventoDoGoogle,
  participantesDoAgendamento,
  PREFIXO_PROPRIEDADE,
  type EventoDoGoogle,
} from "./evento";
import { emailsDeQuemSaiuDoEvento, emailsDosConvidadosDaEquipe } from "./convidados-da-equipe";
import { blocoDoNegocioDoEvento } from "./contexto-do-negocio";
import {
  compare,
  comConviteDaFicha,
  checkpoint,
  delta,
  groups,
  hash,
  localProjection,
  remoteProjection,
  sameShared,
  type GoogleConflict,
  type PendingWrite,
  type Projection,
} from "./sync-model";
import { googleTransport, GoogleHttpError, type GoogleFetch } from "./transport";
import {
  googleRpc,
  appointmentSnapshotSchema,
  expectedAppointment,
  type CalendarFence,
} from "./sync-store";
import { decryptWebhookSecret } from "@/lib/webhooks/secrets";
import { classificarErroDoGoogle, type OperacaoNoGoogle } from "./erros";
import { deveCriarEspacoAberto } from "./oauth";
import { meetAbertoLigado } from "@/lib/schemas/settings";
import { logger } from "@/lib/logger";
import { emitirMudancaVindaDoGoogle } from "./mudanca-vinda-do-google";

const OPERATION_BY_METHOD: Record<PendingWrite["method"], OperacaoNoGoogle> = {
  POST: "criar",
  PATCH: "atualizar",
  DELETE: "apagar",
};

const CURRENT_VERSION_MESSAGE =
  "The appointment changed. Sync will reread the current version.";

const UNAVAILABLE_CALENDAR_MESSAGE =
  'The destination calendar no longer appears in the Google account. Sync resumes on its own if it reappears; to speed it up, use "Refresh list and sync" in the calendar settings.';

const PERMANENT_ERROR_MESSAGE =
  "Sync stopped and won't resume on its own. Review the appointment and the connection in the settings.";

function databaseCode(errorLocal: unknown): string | null {
  if (!(errorLocal instanceof Error)) return null;
  const code = (errorLocal as { code?: unknown }).code;
  return code === undefined || code === null || code === "" ? null : String(code);
}

export function mensagemDaRecusaDePublicacao(
  errorLocal: unknown,
  methodLocal: PendingWrite["method"],
): string {
  if (errorLocal instanceof GoogleHttpError) {
    if (errorLocal.status === 412) return errorLocal.message;
    return classificarErroDoGoogle(errorLocal, OPERATION_BY_METHOD[methodLocal]).mensagem;
  }
  const code = databaseCode(errorLocal);
  if (code === null)
    return "Couldn't sync. Check the connection and try again.";
  const text = errorLocal instanceof Error ? errorLocal.message : "";
  if (code === "PT409" || /google_stale|appointment_stale/.test(text))
    return CURRENT_VERSION_MESSAGE;
  if (text.includes("google_connection_unavailable")) return UNAVAILABLE_CALENDAR_MESSAGE;
  return PERMANENT_ERROR_MESSAGE;
}

export async function emailDoContato(
  db: SupabaseClient,
  org: string,
  contactId: string | null,
): Promise<{ email: string; nome: string | null } | null> {
  if (!contactId) return null;
  if (typeof db.from !== "function") return null;
  try {
    const { data, error } = await db
      .from("contacts")
      .select("email,name,display_name,is_anonymized")
      .eq("organization_id", org)
      .eq("id", contactId)
      .maybeSingle();
    if (error || !data || data.is_anonymized) return null;
    const email = typeof data.email === "string" ? data.email.trim() : "";
    if (!email) return null;
    return { email, nome: nomeDoContato(data) };
  } catch {
    return null;
  }
}

function eventHasEmail(event: EventoDoGoogle | null | undefined, email: string): boolean {
  const key = email.trim().toLowerCase();
  return (event?.attendees ?? []).some((p) => p.email?.trim().toLowerCase() === key);
}

export async function tokenForConnection(db: SupabaseClient, org: string, connectionId: string) {
  const { data, error } = await db
    .from("calendar_connections")
    .select("oauth_access_token_encrypted,user_id,status")
    .eq("organization_id", org)
    .eq("id", connectionId)
    .single();
  if (error || data?.status !== "healthy")
    throw new Error("The Google connection needs attention in the settings.");
  const { data: member, error: membershipError } = await db
    .from("user_organizations")
    .select("user_id")
    .eq("organization_id", org)
    .eq("user_id", data.user_id)
    .is("revoked_at", null)
    .maybeSingle();
  if (membershipError || !member) throw new Error("The person responsible has no active membership.");
  const token = await decryptWebhookSecret(db, data.oauth_access_token_encrypted);
  if (!token) throw new Error("Reconnect the Google account to continue.");
  return token;
}

export async function decidirEspacoAberto(
  db: SupabaseClient,
  org: string,
  connectionId: string | null,
): Promise<boolean> {
  if (!connectionId) return false;
  try {
    const [{ data: orgRow, error: organizationError }, { data: connRow, error: connectionError }] = await Promise.all([
      db.from("organizations").select("settings").eq("id", org).maybeSingle(),
      db
        .from("calendar_connections")
        .select("scopes")
        .eq("organization_id", org)
        .eq("id", connectionId)
        .maybeSingle(),
    ]);
    if (organizationError || connectionError) return false;
    const enabled = meetAbertoLigado((orgRow as { settings?: unknown } | null)?.settings);
    const scopes = (connRow as { scopes?: string[] | null } | null)?.scopes ?? [];
    return deveCriarEspacoAberto({ ligada: enabled }, scopes);
  } catch {
    return false;
  }
}
export interface ExecuteOptions {
  transport?: GoogleFetch;
  calendarFence?: CalendarFence;
  remote?: EventoDoGoogle;
  token?: string;
}
export async function reconcileAppointment(
  db: SupabaseClient,
  org: string,
  id: string,
  options: ExecuteOptions = {},
): Promise<"busy" | "processed" | "unchanged" | "terminal" | "failed"> {
  const raw = await googleRpc(db, "fn_google_appointment", {
    p_org: org,
    p_id: id,
    p_action: "claim",
    p_args: options.calendarFence ? { calendar_fence: options.calendarFence } : {},
  });
  if (!raw) return "busy";
  if (
    typeof raw === "object" &&
    "terminal" in raw &&
    (raw.terminal === "redacted" ||
      raw.terminal === "not_configured" ||
      raw.terminal === "calendar_unavailable")
  )
    return "terminal";
  let a = appointmentSnapshotSchema.parse(raw);
  const call = (action: string, extra: Record<string, unknown> = {}) =>
    googleRpc(db, "fn_google_appointment", {
      p_org: org,
      p_id: id,
      p_action: action,
      p_args: { ...expectedAppointment(a, options.calendarFence), ...extra },
    });
  const commit = async (result: Record<string, unknown>) => {
    const saved = await call("commit", { result });
    if (saved && typeof saved === "object" && "overlap" in saved) return false;
    a = appointmentSnapshotSchema.parse(saved);
    return true;
  };
  let metodoEmVoo: PendingWrite["method"] = "PATCH";
  try {
    if (!a.google_event_id && a.status === "cancelled") {
      await commit({ ack: true });
      return "processed";
    }
    const contact = await emailDoContato(db, org, a.contact_id);
    const teamGuests = await emailsDosConvidadosDaEquipe(db, org, a.team_guest_user_ids);
    const dealBlock = await blocoDoNegocioDoEvento(db, org, a);
    const withTeam = <T extends object>(x: T) => ({
      ...x,
      convidados_da_equipe: teamGuests,
      convidados_equipe_ids: a.team_guest_user_ids,
      contexto_do_negocio: dealBlock,
    });
    if (!a.google_connection_id || !a.google_calendar_id || !a.google_event_id)
      throw new Error("Old publication without a complete identity. Review the connection.");
    const api = googleTransport(
      options.token ?? (await tokenForConnection(db, org, a.google_connection_id)),
      options.transport,
    );
    let meetingObserved = false;
    const meetingDue =
      a.meeting_state === "pending" &&
      (!a.meeting_next_attempt_at || Date.parse(a.meeting_next_attempt_at) <= Date.now());
    const saveMeeting = async (observation: MeetingObservation, etag?: string | null) => {
      a = appointmentSnapshotSchema.parse(await call("meet", { result: { ...observation, etag } }));
      meetingObserved = true;
    };
    const createOpenSlot = async (): Promise<boolean> => {
      try {
        const { meetingUri } = await api.criarEspacoAberto();
        await saveMeeting({ state: "ready", received: true, url: meetingUri, error: null });
        return true;
      } catch (e) {
        logger.warn("[meet-aberto] a API do Meet recusou; o evento nasce com o Meet do Calendar", {
          organization_id: org,
          appointment_id: id,
          meet_status: e instanceof GoogleHttpError ? e.status : null,
        });
        return false;
      }
    };
    let openSlotNow = false;
    const publishedOpenSlot = () =>
      Boolean(a.meeting_url?.trim() && base?.local.location === hash(a.meeting_url));
    let base = a.google_base_projection;
    const openSlotInIntent = Boolean(
      a.meeting_url?.trim() &&
        a.google_pending_write &&
        "operation_id" in a.google_pending_write &&
        a.google_pending_write.desired.outbound.location === hash(a.meeting_url),
    );
    const openSlot = () => publishedOpenSlot() || openSlotInIntent;
    let local = localProjection(withTeam({ ...a, meet_aberto: openSlot() }));
    const event = await api.get(a.google_calendar_id, a.google_event_id);
    const linked = event?.extendedProperties?.private;
    const association =
      linked?.[`${PREFIXO_PROPRIEDADE}_org`] === org &&
      linked?.[`${PREFIXO_PROPRIEDADE}_appointment`] === id;
    const whoLeft = association
      ? await emailsDeQuemSaiuDoEvento(
          db,
          org,
          (linked?.[`${PREFIXO_PROPRIEDADE}_guests`] ?? "").split(","),
          a.team_guest_user_ids,
        )
      : [];
    const managedGuests = () => [
      a.guest_email,
      ...teamGuests.map((g) => g.email),
      ...whoLeft,
    ];
    const wasPublished = base !== null;
    const conflict = async (
      reason: GoogleConflict["reason"],
      remote: Projection | null,
      fields: (typeof groups)[number][] = [],
    ) => {
      await commit({
        conflict: {
          reason,
          local: local.shared,
          remote: remote?.shared ?? null,
          groups: fields,
          etag: event?.etag ?? null,
          revision: a.revision,
          local_revision: a.google_local_revision,
        },
        etag: event?.etag ?? null,
      });
    };
    if (
      event &&
      !wasPublished &&
      a.google_pending_write &&
      ("reservation" in a.google_pending_write || a.google_pending_write.method === "POST") &&
      !association
    ) {
      await conflict("identity", null);
      return "processed";
    }
    if (event?.recurrence?.length || event?.recurringEventId) {
      await conflict("series", null);
      return "processed";
    }
    let remote = event ? remoteProjection(event, local, base, managedGuests()) : null;
    if (a.google_conflict?.reason === "series" && event && remote) {
      await commit({ conflict: null, etag: event.etag ?? null });
    }

    if (
      meetingDue &&
      event &&
      event.status !== "cancelled" &&
      a.status !== "cancelled" &&
      !a.google_conflict &&
      a.meeting_request_id
    ) {
      const observed = observeMeeting(event, a.meeting_request_id, a.meeting_requested_at === null);
      if (observed) await saveMeeting(observed, event.etag);
      else if (a.meeting_received_at)
        await saveMeeting(
          { state: "pending", received: false, url: null, error: null },
          event.etag,
        );
    }

    if (a.google_pending_write && "operation_id" in a.google_pending_write) {
      const pending = a.google_pending_write;
      const historical = event ? remoteProjection(event, pending.desired, base, managedGuests()) : null;
      const reached =
        pending.method === "DELETE"
          ? !event || event.status === "cancelled"
          : historical &&
            (!pending.shared || sameShared(pending.desired.shared, historical.shared)) &&
            pending.groups.every((g) => pending.desired.outbound[g] === historical.outbound[g]);
      if (reached) {
        const observed = historical ?? {
          ...pending.desired,
          shared: { ...pending.desired.shared, cancelled: true },
        };
        base = checkpoint(base, pending.desired, observed, pending.groups, pending.shared);
        const ack =
          a.google_local_revision === pending.local_revision &&
          sameShared(local.shared, observed.shared);
        await commit({
          base,
          etag: event?.etag ?? null,
          clear_pending: true,
          operation_id: pending.operation_id,
          ack,
        });
        if (ack) return "processed";
      } else if (
        (pending.method === "POST" && !event) ||
        (event?.etag && event.etag === pending.etag)
      ) {
        await commit({
          clear_pending: true,
          operation_id: pending.operation_id,
          retry_creation: pending.method === "POST" && !event,
        });
      } else if (
        event?.etag &&
        pending.method !== "POST" &&
        base &&
        remote &&
        compare(base, local, remote).kind !== "conflict"
      ) {
        await commit({ clear_pending: true, operation_id: pending.operation_id });
      } else {
        await conflict("shared", remote);
        return "processed";
      }
    }
    remote = event ? remoteProjection(event, local, base, managedGuests()) : null;
    if (a.google_conflict) {
      const conflictState = a.google_conflict;
      const resolution = conflictState.resolution;
      if (!resolution) {
        if (
          conflictState.etag !== (event?.etag ?? null) ||
          conflictState.revision !== a.revision ||
          conflictState.local_revision !== a.google_local_revision
        )
          await conflict(conflictState.reason, remote, conflictState.groups);
        return "processed";
      }
      if (
        conflictState.revision !== a.revision ||
        conflictState.local_revision !== a.google_local_revision ||
        conflictState.etag !== (event?.etag ?? null)
      ) {
        await conflict(conflictState.reason, remote, conflictState.groups);
        return "processed";
      }
      if (!remote) {
        await conflict("missing", remote);
        return "processed";
      }
      base ??= checkpoint(null, local, remote, groups, true);
      if (resolution.choice === "google") {
        if (conflictState.groups.length || !["pending", "confirmed"].includes(a.status)) {
          await conflict("outcome", remote);
          return "processed";
        }
        const next = checkpoint(base, local, remote, [], true);
        const before = a;
        const accepted = await commit({
          base: next,
          remote: remote.shared,
          apply_remote: true,
          conflict: null,
          clear_pending: true,
          etag: event?.etag ?? null,
          ack: groups.every((g) => next.local[g] === local.outbound[g]),
        });
        if (!accepted) await conflict("overlap", remote);
        else await emitirMudancaVindaDoGoogle(db, org, before, a);
        return "processed";
      }
      if (resolution.choice === "preserve_remote") {
        if (!conflictState.groups.length) {
          await conflict("shared", remote);
          return "processed";
        }
        const next = structuredClone(base);
        for (const group of conflictState.groups) next.local[group] = local.outbound[group];
        await commit({
          base: next,
          conflict: null,
          clear_pending: true,
          etag: event?.etag ?? null,
        });
      } else {
        if (!event || event.status === "cancelled") {
          await conflict("missing", remote);
          return "processed";
        }
        const next = structuredClone(base);
        next.shared = remote.shared;
        for (const group of conflictState.groups) {
          next.remote[group] = remote.outbound[group];
          if (conflictState.reason === "legacy") next.local[group] = remote.outbound[group];
        }
        await commit({ base: next, conflict: null, clear_pending: true, etag: event.etag });
      }
    }
    local = localProjection(withTeam({ ...a, meet_aberto: openSlot() }));
    base = a.google_base_projection;
    if (!event) {
      if (wasPublished) {
        remote = { ...local, shared: { ...base!.shared, cancelled: true } };
      } else if (a.status === "cancelled") {
        await commit({ ack: true, clear_pending: true });
        return "processed";
      } else if (!a.google_pending_write || !("reservation" in a.google_pending_write)) {
        await conflict("missing", null);
        return "processed";
      } else {
        await send(
          "POST",
          paraEventoDoGoogle(
            withTeam({
              ...a,
              participantes: participantesDoAgendamento({
                contactEmail: contact?.email,
                contactName: contact?.nome,
                guestEmail: a.guest_email,
                teamGuests: teamGuests,
              }),
            }),
          ) as unknown as Record<string, unknown>,
          null,
          [...groups],
          true,
        );
        return "processed";
      }
    }
    if (!remote) throw new Error("Event without a valid projection.");
    const decision = comConviteDaFicha(compare(base, local, remote), {
      temEmail: Boolean(contact?.email),
      eventoJaTemOEmail: Boolean(contact?.email && event && eventHasEmail(event, contact.email)),
      cancelado: event?.status === "cancelled" || a.status === "cancelled",
    });
    if (decision.kind === "conflict") {
      await conflict(decision.reason!, remote, decision.groups);
      return "processed";
    }
    if (decision.kind === "accept_remote") {
      if (!["pending", "confirmed"].includes(a.status)) {
        await conflict("outcome", remote);
        return "processed";
      }
      const next = checkpoint(base, local, remote, [], true);
      const before = a;
      const accepted = await commit({
        base: next,
        remote: remote.shared,
        apply_remote: true,
        etag: event?.etag ?? null,
        ack: groups.every((g) => next.local[g] === local.outbound[g]),
      });
      if (!accepted) await conflict("overlap", remote);
      else await emitirMudancaVindaDoGoogle(db, org, before, a);
      return "processed";
    }
    if (
      decision.kind === "converged" &&
      meetingDue &&
      a.meeting_state === "pending" &&
      !a.meeting_received_at &&
      event &&
      event.status !== "cancelled" &&
      a.status !== "cancelled"
    ) {
      await send("PATCH", {}, event.etag ?? null, [], false);
      return "processed";
    }
    if (
      decision.kind === "converged" &&
      !a.google_pending_write &&
      a.google_local_revision === a.google_synced_local_revision &&
      a.google_etag === (event?.etag ?? null) &&
      !decision.shared &&
      !decision.groups.length
    ) {
      await call("idle");
      return meetingObserved ? "processed" : "unchanged";
    }
    if (decision.kind === "converged") {
      await commit({
        base: checkpoint(base, local, remote, decision.groups, decision.shared),
        etag: event?.etag ?? null,
        ack: true,
        clear_pending: true,
      });
      return "processed";
    }
    if (!event || event.status === "cancelled") {
      await conflict("missing", remote);
      return "processed";
    }
    await send(
      local.shared.cancelled ? "DELETE" : "PATCH",
      local.shared.cancelled
        ? undefined
        : delta(
            withTeam({
              ...a,
              contact_email: contact?.email ?? null,
              contact_nome: contact?.nome ?? null,
            }),
            event,
            base,
            decision.groups,
            decision.shared,
            { convidadosAnteriores: whoLeft },
          ),
      event.etag ?? null,
      decision.groups,
      decision.shared,
    );
    return "processed";

    async function send(
      method: PendingWrite["method"],
      body: Record<string, unknown> | undefined,
      etag: string | null,
      fields: (typeof groups)[number][],
      shared: boolean,
    ) {
      let conferenceRequestId: string | undefined;
      let fieldsLocal = fields;
      if (
        method !== "DELETE" &&
        a.meeting_state === "pending" &&
        !a.meeting_received_at &&
        a.meeting_request_id &&
        (meetingDue || method === "POST")
      ) {
        if (!a.meeting_allowed_types?.includes("hangoutsMeet")) {
          await saveMeeting({
            state: "failed",
            received: false,
            url: null,
            error: a.meeting_allowed_types === null ? "unknown" : "unsupported",
          });
        } else {
          openSlotNow =
            (await decidirEspacoAberto(db, org, a.google_connection_id)) && (await createOpenSlot());
          if (!openSlotNow) {
            conferenceRequestId = a.meeting_request_id;
            body = {
              ...body,
              conferenceData: {
                createRequest: {
                  requestId: conferenceRequestId,
                  conferenceSolutionKey: { type: "hangoutsMeet" },
                },
              },
            };
          }
        }
      }
      if (method !== "DELETE" && (openSlotNow || openSlotInIntent)) {
        local = localProjection(withTeam({ ...a, meet_aberto: true }));
        if (method === "POST") {
          body = paraEventoDoGoogle(
            withTeam({
              ...a,
              meet_aberto: true,
              participantes: participantesDoAgendamento({
                contactEmail: contact?.email,
                contactName: contact?.nome,
                guestEmail: a.guest_email,
                teamGuests: teamGuests,
              }),
            }),
          ) as unknown as Record<string, unknown>;
        } else if (method === "PATCH") {
          fieldsLocal = [...new Set([...fieldsLocal, "location" as const])];
          body = delta(
            withTeam({
              ...a,
              meet_aberto: true,
              contact_email: contact?.email ?? null,
              contact_nome: contact?.nome ?? null,
            }),
            event!,
            base,
            fieldsLocal,
            shared,
            { convidadosAnteriores: whoLeft },
          );
        }
      }
      if (method === "PATCH" && !shared && !fieldsLocal.length && !conferenceRequestId) return;
      const onlyDescription =
        method === "PATCH" && !shared && fieldsLocal.length > 0 && fieldsLocal.every((c) => c === "description");
      const pending: PendingWrite = {
        ...(conferenceRequestId ? { conference_request_id: conferenceRequestId } : {}),
        operation_id: randomUUID(),
        method,
        etag,
        revision: a.revision,
        local_revision: a.google_local_revision,
        desired: local,
        groups: fieldsLocal,
        shared,
      };
      await call("prepare", { operation: pending });
      await call("renew");
      metodoEmVoo = method;
      const response = await api.write(
        a.google_calendar_id!,
        a.google_event_id!,
        method,
        body,
        etag,
        onlyDescription ? "none" : "all",
      );
      const observed = response
        ? remoteProjection(response, local, base, managedGuests())
        : { ...local, shared: { ...local.shared, cancelled: true } };
      await commit({
        base: checkpoint(base, local, observed, fieldsLocal, shared),
        etag: response?.etag ?? null,
        operation_id: pending.operation_id,
        clear_pending: true,
        ack: shared || fieldsLocal.length > 0,
      });
      if (conferenceRequestId && response && a.status !== "cancelled") {
        const observation = observeMeeting(response, conferenceRequestId) ?? {
          state: "pending" as const,
          received: false,
          url: null,
          error: null,
        };
        await saveMeeting(observation, response.etag);
      }
    }
  } catch (e) {
    const message = mensagemDaRecusaDePublicacao(e, metodoEmVoo);
    try {
      await call("error", { message });
    } catch {
      /* aquisição perdida não escreve erro tardio */
    }
    return "failed";
  } finally {
    try {
      await call("release");
    } catch {
      /* só a aquisição original pode liberar */
    }
  }
}
