import { googleRpc } from "./google/sync-store";
import { consultarServico, lerServico, type DisponibilidadeDoServico } from "./servicos/consulta";
import { lerCorposDoLembrete } from "./lembretes";
import type { SupabaseClient } from "@supabase/supabase-js";

import { nomeDoContato, type ContatoNomeavel } from "@/lib/contacts/rotulo-do-contato";

import { diaLocalISO, instanteDe } from "./fuso";
import { horariosLivres, type ExcecaoDeData, type Slot } from "./horarios-livres";
import { lerJornadaDoBanco } from "./jornada";
import {
  agendaExternaNuncaLida,
  ocupadosDoDono,
  type LinhaDeAgendamento,
  type LinhaDeEventoExterno,
  type OQueOcupa,
} from "./ocupados";
import type { SituacaoDaConexao, SituacaoDoAgendamento } from "./tipos";

export const MAXIMO_DE_DIAS = 62;

export type CodigoDeRecusaDaConsulta =
  | "tipo_desconhecido"
  | "tipo_desativado"
  | "sem_responsavel"
  | "jornada_mal_configurada"
  | "erro_interno";

export interface ParametrosDaConsulta {
  eventTypeId?: string | null;
  eventTypeSlug?: string | null;
  ownerUserId?: string | null;
  de: Date;
  ate: Date;
  duracaoMin?: number | null;
  agora: Date;
  ignorarAgendamentoId?: string;
}

export type ResultadoDaConsulta =
  | {
      ok: true;
      slots: Slot[];
      fusoDaRegra: string;
      publicouHorarios: boolean;
      fusoSuposto: boolean;
      fontesDefasadas: SituacaoDaConexao[];
      agendaExternaNuncaLida: boolean;
      googleCoberturaParcial: boolean;
      servico?: { event_type_id: string; booking_mode: string; revision: number; availability: DisponibilidadeDoServico[] };
    }
  | {
      ok: false;
      codigo: CodigoDeRecusaDaConsulta;
      motivoParaOperador: string;
      motivoParaCliente: string;
    };

const DAY = 86_400_000;

const MINUTE = 60_000;

const DO_NOT_OFFER =
  "Don't offer times and don't say there are no openings — let them know someone from the team will confirm the time.";

export async function horariosLivresDaOrg(
  supabase: SupabaseClient,
  organizationId: string,
  params: ParametrosDaConsulta,
): Promise<ResultadoDaConsulta> {
  const { data: type, error: typeError } = await supabase
    .from("calendar_event_types")
    .select(
      "id, name, is_active, duration_minutes, buffer_before_minutes, buffer_after_minutes, minimum_notice_minutes, slot_interval_minutes, booking_window_days, default_owner_user_id, service_enabled",
    )
    .eq("organization_id", organizationId)
    .eq(params.eventTypeSlug ? "slug" : "id", params.eventTypeSlug ?? params.eventTypeId ?? "")
    .maybeSingle();

  if (typeError) {
    return {
      ok: false,
      codigo: "erro_interno",
      motivoParaOperador: typeError.message,
      motivoParaCliente: `Couldn't check the calendar right now. ${DO_NOT_OFFER}`,
    };
  }
  if (!type) {
    return {
      ok: false,
      codigo: "tipo_desconhecido",
      motivoParaOperador: "Appointment type not found.",
      motivoParaCliente:
        `There's no service called "${params.eventTypeSlug ?? params.eventTypeId ?? ""}". Ask the person what type of service they want and use one of the types the organization offers.`,
    };
  }
  if (!type.is_active) {
    return {
      ok: false,
      codigo: "tipo_desativado",
      motivoParaOperador: `"${type.name}" is turned off.`,
      motivoParaCliente: `"${type.name}" isn't being booked at the moment. ${DO_NOT_OFFER}`,
    };
  }

  if (type.service_enabled) {
    try {
      const service = await lerServico(supabase, organizationId, type.id);
      if (!service) throw new Error("Service not found.");
      const result = await consultarServico(supabase, organizationId, service, { de: params.de, ate: params.ate, agora: params.agora, ownerUserId: params.ownerUserId });
      const unverified = result.availability.some((row) => row.reason === "availability_unverified" || row.reason === "publication_unavailable");
      return { ok: true, slots: result.availability.filter((row) => row.available && row.ends_at)
        .map((row) => ({ inicio: new Date(row.starts_at), fim: new Date(row.ends_at!) })),
        fusoDaRegra: service.service_timezone, publicouHorarios: service.schedule.length > 0, fusoSuposto: false,
        fontesDefasadas: [], agendaExternaNuncaLida: unverified, googleCoberturaParcial: unverified,
        servico: { event_type_id: type.id, booking_mode: service.booking_mode, revision: service.service_revision, availability: result.availability } };
    } catch (error) {
      return { ok: false, codigo: "erro_interno", motivoParaOperador: error instanceof Error ? error.message : "Couldn't look up the service.",
        motivoParaCliente: `Couldn't check this service's times right now. ${DO_NOT_OFFER}` };
    }
  }

  const ownerId = params.ownerUserId ?? type.default_owner_user_id;
  if (!ownerId) {
    return {
      ok: false,
      codigo: "sem_responsavel",
      motivoParaOperador: `"${type.name}" has no one responsible set, and without someone responsible there's no calendar to check.`,
      motivoParaCliente: `There's no one responsible set for "${type.name}" yet. ${DO_NOT_OFFER}`,
    };
  }

  const { data: availability, error: availabilityError } = await supabase
    .from("attendant_availability")
    .select("schedule")
    .eq("organization_id", organizationId)
    .eq("user_id", ownerId)
    .maybeSingle();
  if (availabilityError) {
    return {
      ok: false,
      codigo: "erro_interno",
      motivoParaOperador: availabilityError.message,
      motivoParaCliente: `Couldn't check the calendar right now. ${DO_NOT_OFFER}`,
    };
  }

  const reading = lerJornadaDoBanco(availability?.schedule);
  if (!reading.ok) {
    return {
      ok: false,
      codigo: "jornada_mal_configurada",
      motivoParaOperador: `This person's availability ${reading.motivoParaOperador}`,
      motivoParaCliente: `${reading.motivoParaCliente} ${DO_NOT_OFFER}`,
    };
  }

  const ruleTimezone = reading.jornada.timezone;
  const firstRuleDay = diaLocalISO(new Date(params.de.getTime() - DAY), ruleTimezone);
  const lastRuleDay = diaLocalISO(new Date(params.ate.getTime() + DAY), ruleTimezone);

  const [{ data: rawExceptions, error: exceptionError }, occupancy] = await Promise.all([
    supabase
      .from("calendar_availability_exceptions")
      .select("exception_date, is_unavailable, start_minute, end_minute")
      .eq("organization_id", organizationId)
      .eq("user_id", ownerId)
      .gte("exception_date", firstRuleDay)
      .lte("exception_date", lastRuleDay),
    coletaOQueOcupa(supabase, organizationId, {
      donoId: ownerId,
      de: new Date(params.de.getTime() - Number(type.buffer_before_minutes ?? 0) * MINUTE),
      ate: new Date(params.ate.getTime() + Number(type.buffer_after_minutes ?? 0) * MINUTE),
      ignorarAgendamentoId: params.ignorarAgendamentoId,
    }),
  ]);

  if (exceptionError) {
    return {
      ok: false,
      codigo: "erro_interno",
      motivoParaOperador: exceptionError.message,
      motivoParaCliente: `Couldn't check the calendar right now. ${DO_NOT_OFFER}`,
    };
  }
  if (!occupancy.ok) {
    return {
      ok: false,
      codigo: "erro_interno",
      motivoParaOperador: occupancy.erro,
      motivoParaCliente: `Couldn't check the calendar right now. ${DO_NOT_OFFER}`,
    };
  }
  const { ocupados: busy, fontesDefasadas: staleSources } = occupancy;

  const { data: rawConnections } = await supabase.rpc("fn_agenda_conexoes_google_do_dono", {
    p_org: organizationId,
    p_owner: ownerId,
  });

  const exceptions: ExcecaoDeData[] = (rawExceptions ?? []).map((rowLocal) => ({
    data: String(rowLocal.exception_date).slice(0, 10),
    indisponivel: rowLocal.is_unavailable,
    inicioMinuto: rowLocal.start_minute,
    fimMinuto: rowLocal.end_minute,
  }));

  const slots = horariosLivres({
    jornada: reading.jornada,
    excecoes: exceptions,
    ocupados: busy,
    tipo: {
      duracaoMin: type.duration_minutes,
      bufferAntesMin: type.buffer_before_minutes,
      bufferDepoisMin: type.buffer_after_minutes,
      avisoMinimoMin: type.minimum_notice_minutes,
      intervaloMin: type.slot_interval_minutes,
      janelaDias: type.booking_window_days,
    },
    duracaoMin: params.duracaoMin ?? null,
    de: params.de,
    ate: params.ate,
    agora: params.agora,
  });

  const coverageStart = Math.max(params.de.getTime(), params.agora.getTime());
  let partialGoogleCoverage = params.ate.getTime() > coverageStart;
  if (partialGoogleCoverage) {
    try {
      partialGoogleCoverage = Boolean(await googleRpc(supabase, "fn_google_coverage", {
        p_org: organizationId,
        p_owner: ownerId,
        p_start: new Date(coverageStart).toISOString(),
        p_end: params.ate.toISOString(),
      }));
    } catch { /* leitura incerta não afirma cobertura */ }
  }
  return {
    ok: true,
    googleCoberturaParcial: partialGoogleCoverage,
    slots,
    fusoDaRegra: reading.jornada.timezone,
    publicouHorarios: reading.publicouHorarios,
    fusoSuposto: reading.fusoSuposto,
    fontesDefasadas: staleSources,
    agendaExternaNuncaLida: agendaExternaNuncaLida(rawConnections ?? []),
  };
}


interface GoogleOccupancyRow {
  starts_at: string;
  ends_at: string;
  transparency: string;
  status: string;
  connection_status: string | null;
}

export interface ParametrosDaOcupacao {
  donoId: string;
  de: Date;
  ate: Date;
  ignorarAgendamentoId?: string;
}

export async function coletaOQueOcupa(
  supabase: SupabaseClient,
  organizationId: string,
  params: ParametrosDaOcupacao,
): Promise<({ ok: true } & OQueOcupa) | { ok: false; erro: string }> {
  let appointments = supabase
    .from("calendar_appointments")
    .select("starts_at, ends_at, status")
    .eq("organization_id", organizationId)
    .eq("owner_user_id", params.donoId)
    .lt("starts_at", params.ate.toISOString())
    .gt("ends_at", params.de.toISOString());
  if (params.ignorarAgendamentoId) appointments = appointments.neq("id", params.ignorarAgendamentoId);

  const [{ data: calendarRaw, error: appointmentError }, { data: rawExternal, error: externalError }] = await Promise.all([
    appointments,
    supabase.rpc("fn_agenda_ocupacao_google_do_dono", {
      p_org: organizationId,
      p_owner: params.donoId,
      p_de: params.de.toISOString(),
      p_ate: params.ate.toISOString(),
    }),
  ]);

  const errorLocal = appointmentError ?? externalError;
  if (errorLocal) return { ok: false, erro: errorLocal.message };

  return {
    ok: true,
    ...ocupadosDoDono(
      (calendarRaw ?? []) as LinhaDeAgendamento[],
      ((rawExternal ?? []) as GoogleOccupancyRow[]).map(
        (rowLocal) =>
          ({
            starts_at: rowLocal.starts_at,
            ends_at: rowLocal.ends_at,
            transparency: rowLocal.transparency,
            status: rowLocal.status,
            situacaoDaConexao: rowLocal.connection_status ?? "error",
          }) satisfies LinhaDeEventoExterno,
      ),
    ),
  };
}



export interface AgendamentoListado {
  meetingState?: string;
  meetingUrl?: string | null;
  revision?:number;
  id: string;
  titulo: string;
  iniciaEm: string;
  terminaEm: string;
  fuso: string;
  situacao: string;
  donoId: string | null;
  contatoId: string | null;
  contatoNome: string | null;
  tipo?: { id: string; slug: string; nome: string } | null;
  local?: { tipo: string | null; descricao: string | null };
  leadIds?: string[];
  convidadosDaEquipe?: string[];
  servico?: { occurrence_id: string; participant_name: string | null; booking_mode: string; capacity_limit: number | null; google_publication: string; pessoas: number };
}

export interface ParametrosDaLista {
  somenteColetivas?: boolean;
  contactId?: string | null;
  leadId?: string | null;
  dia?: string | null;
  de?: string | null;
  ate?: string | null;
  ownerUserId?: string | null;
  situacao?: SituacaoDoAgendamento | null;
  depoisDe?: string | null;
  comLeadIds?: boolean;
  limite: number;
}

export type ResultadoDaLista =
  | {
      ok: true;
      agendamentos: AgendamentoListado[];
      proximo?: string | null;
    }
  | {
      ok: false;
      codigo: "erro_interno" | "sem_alvo" | "alvo_nao_e_lead" | "janela_invalida" | "cursor_invalido";
      motivoParaOperador: string;
      motivoParaCliente: string;
    };

function embeddedContactName(
  c: ContatoNomeavel | ContatoNomeavel[] | null | undefined,
): string | null {
  return nomeDoContato(Array.isArray(c) ? (c[0] ?? null) : c);
}

export interface CursorDaLista {
  inicio: string;
  id: string;
}

export function codificarCursorDaLista(c: CursorDaLista): string {
  return Buffer.from(JSON.stringify(c), "utf8").toString("base64url");
}

export function decodificarCursorDaLista(raw: string): CursorDaLista | null {
  try {
    const c = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as Partial<CursorDaLista>;
    if (typeof c.inicio !== "string" || typeof c.id !== "string") return null;
    if (Number.isNaN(new Date(c.inicio).getTime())) return null;
    return { inicio: c.inicio, id: c.id };
  } catch {
    return null;
  }
}

async function organizationTimezone(
  supabase: SupabaseClient,
  organizationId: string,
): Promise<string | null> {
  try {
    const { data, error } = await supabase
      .from("organizations")
      .select("timezone")
      .eq("id", organizationId)
      .maybeSingle();
    if (error) return null;
    const tz = (data as { timezone?: unknown } | null)?.timezone;
    return typeof tz === "string" && tz.trim() ? tz.trim() : null;
  } catch {
    return null;
  }
}

export function janelaDoDiaNoFuso(day: string, timezone: string): { de: string; ate: string } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return null;
  const [year, month, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const next = new Date(Date.UTC(year, month - 1, d + 1));
  try {
    const from = instanteDe({ ano: year, mes: month, dia: d }, timezone);
    const until = instanteDe(
      {
        ano: next.getUTCFullYear(),
        mes: next.getUTCMonth() + 1,
        dia: next.getUTCDate(),
      },
      timezone,
    );
    if (Number.isNaN(from.getTime()) || Number.isNaN(until.getTime())) return null;
    return { de: from.toISOString(), ate: until.toISOString() };
  } catch {
    return null;
  }
}

export async function listaAgendamentos(
  supabase: SupabaseClient,
  organizationId: string,
  params: ParametrosDaLista,
): Promise<ResultadoDaLista> {
  const providedPeriod = params.de !== undefined && params.de !== null
    || params.ate !== undefined && params.ate !== null;
  if (providedPeriod) {
    const from = params.de ? new Date(params.de) : null;
    const until = params.ate ? new Date(params.ate) : null;
    const integer = (d: Date | null): d is Date => d !== null && !Number.isNaN(d.getTime());
    if (!integer(from) || !integer(until)) {
      return {
        ok: false,
        codigo: "janela_invalida",
        motivoParaOperador:
          "incomplete or invalid period: `de` and `ate` come TOGETHER, as ISO instants (e.g.: 2026-09-01T00:00:00Z).",
        motivoParaCliente:
          "I need the start and end of the period. Ask which range the person wants to see and send both, with date and time.",
      };
    }
    if (until.getTime() <= from.getTime()) {
      return {
        ok: false,
        codigo: "janela_invalida",
        motivoParaOperador: "`ate` is before (or equal to) `de`: the period has to go from start to end.",
        motivoParaCliente:
          "The end of the period ended up before the start. Ask again which range the person wants to see.",
      };
    }
    if (until.getTime() - from.getTime() > MAXIMO_DE_DIAS * 86_400_000) {
      return {
        ok: false,
        codigo: "janela_invalida",
        motivoParaOperador:
          `the requested period is longer than ${MAXIMO_DE_DIAS} days. Ask for a shorter range — one week per call is what a calendar draws.`,
        motivoParaCliente:
          `That range is too big for a single lookup. Split it into parts of up to ${MAXIMO_DE_DIAS} days and read one at a time.`,
      };
    }
  }

  const hasTarget = Boolean(
    params.contactId || params.leadId || params.dia || params.ownerUserId || (params.de && params.ate),
  );
  if (!hasTarget) {
    return {
      ok: false,
      codigo: "sem_alvo",
      motivoParaOperador:
        "listing without a filter: provide contact, lead, day, period (de+ate), or assignee.",
      motivoParaCliente:
        "I need to know whose or which day. Ask which customer or which date you want to see the appointments for.",
    };
  }

  let idsByLead: string[] | null = null;
  if (params.leadId) {
    const { data, error } = await supabase
      .from("crm_lead_links")
      .select("target_id")
      .eq("organization_id", organizationId)
      .eq("lead_id", params.leadId)
      .eq("target_kind", "appointment");
    if (error) {
      return {
        ok: false,
        codigo: "erro_interno",
        motivoParaOperador: error.message,
        motivoParaCliente: "Couldn't look up the appointments right now. Let them know someone from the team will confirm.",
      };
    }
    idsByLead = (data ?? []).map((l) => String(l.target_id));
    if (idsByLead.length === 0) {
      const { data: isLead } = await supabase
        .from("crm_leads")
        .select("id")
        .eq("organization_id", organizationId)
        .eq("id", params.leadId)
        .maybeSingle();

      if (!isLead) {
        return {
          ok: false,
          codigo: "alvo_nao_e_lead",
          motivoParaOperador:
            `id ${params.leadId} isn't a pipeline deal. In the turn's context, the \`lead_id\` field carries the CONTACT's id — to look up a person's appointments, use \`contact_id\`.`,
          motivoParaCliente:
            "Couldn't confirm this person's calendar right now. DON'T say they have nothing booked — say you'll confirm with the team.",
        };
      }
      return { ok: true, agendamentos: [] };
    }
  }

  let q = supabase
    .from("calendar_appointments")
    .select(
      "id, title, starts_at, ends_at, time_zone, status, revision, meeting_state, meeting_url, owner_user_id, contact_id, location_kind, location_details, calendar_event_types(id, name, slug), contacts(name, display_name), service_occurrence_id, participant_name, service_booking_mode, service_capacity_limit, service_party_size, service_publication_mode, google_event_id, google_local_revision, google_synced_local_revision, google_conflict, google_sync_error, team_guest_user_ids",
    )
    .eq("organization_id", organizationId)
    .order("starts_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(params.limite + 1);

  q = q.eq("service_block", false);

  if (idsByLead) q = q.in("id", idsByLead);
  if (params.contactId) q = q.eq("contact_id", params.contactId);
  if (params.somenteColetivas) q = q.in("service_booking_mode", ["collective_limited", "collective_unlimited"]);
  if (params.ownerUserId) {
    q = q.or(
      `owner_user_id.eq.${params.ownerUserId},team_guest_user_ids.cs.{${params.ownerUserId}}`,
    );
  }
  if (params.situacao) q = q.eq("status", params.situacao);
  if (params.depoisDe) {
    const cursor = decodificarCursorDaLista(params.depoisDe);
    if (!cursor) {
      return {
        ok: false,
        codigo: "cursor_invalido",
        motivoParaOperador:
          "`depois_de` isn't a cursor this listing issued. Pass `proximo` exactly as it came, or start reading without a cursor.",
        motivoParaCliente:
          "The reading stopped halfway and I couldn't continue from where it stopped. Start again from the beginning.",
      };
    }
    q = q.or(
      `starts_at.gt.${cursor.inicio},and(starts_at.eq.${cursor.inicio},id.gt.${cursor.id})`,
    );
  }
  if (params.dia && !(params.de && params.ate)) {
    const timezone = await organizationTimezone(supabase, organizationId);
    const window = timezone ? janelaDoDiaNoFuso(params.dia, timezone) : null;
    if (window) {
      q = q.gte("starts_at", window.de).lt("starts_at", window.ate);
    } else {
      q = q.gte("starts_at", `${params.dia}T00:00:00Z`).lt("starts_at", `${params.dia}T23:59:59.999Z`);
    }
  }
  if (params.de && params.ate) {
    q = q.gte("starts_at", params.de).lt("starts_at", params.ate);
  } else if (!params.dia) {
    q = q.gte("starts_at", new Date().toISOString());
  }

  const { data, error } = await q;
  if (error) {
    return {
      ok: false,
      codigo: "erro_interno",
      motivoParaOperador: error.message,
      motivoParaCliente: "Couldn't look up the appointments right now. Let them know someone from the team will confirm.",
    };
  }

  const rows = data ?? [];
  const hasMore = rows.length > params.limite;
  const page = hasMore ? rows.slice(0, params.limite) : rows;
  const last = page[page.length - 1];

  let linksByTarget: Map<string, string[]> | null = null;
  if (params.comLeadIds && page.length > 0) {
    const { data: links, error: linksError } = await supabase
      .from("crm_lead_links")
      .select("lead_id, target_id")
      .eq("organization_id", organizationId)
      .eq("target_kind", "appointment")
      .in("target_id", page.map((l) => String(l.id)));
    if (linksError) {
      linksByTarget = null;
    } else {
      linksByTarget = new Map();
      for (const v of links ?? []) {
        const target = String((v as { target_id: unknown }).target_id);
        const lead = String((v as { lead_id: unknown }).lead_id);
        const list = linksByTarget.get(target) ?? [];
        list.push(lead);
        linksByTarget.set(target, list);
      }
    }
  }

  return {
    ok: true,
    agendamentos: page.map((l) => {
      const type = (Array.isArray(l.calendar_event_types)
        ? (l.calendar_event_types[0] ?? null)
        : (l.calendar_event_types ?? null)) as { id?: unknown; name?: unknown; slug?: unknown } | null;
      const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
      return {
        id: String(l.id),
        titulo: String(l.title),
        meetingState: l.meeting_state,
        meetingUrl: l.meeting_state === "ready" ? l.meeting_url : null,
        revision:Number(l.revision),
        iniciaEm: String(l.starts_at),
        terminaEm: String(l.ends_at),
        fuso: String(l.time_zone),
        situacao: String(l.status),
        donoId: l.owner_user_id ? String(l.owner_user_id) : null,
        contatoId: l.contact_id ? String(l.contact_id) : null,
        contatoNome: embeddedContactName(l.contacts),
        tipo: type ? { id: String(type.id), slug: text(type.slug) ?? "", nome: text(type.name) ?? "" } : null,
        local: { tipo: text(l.location_kind), descricao: text(l.location_details) },
        leadIds: linksByTarget?.get(String(l.id)) ?? [],
        convidadosDaEquipe: Array.isArray(l.team_guest_user_ids)
          ? (l.team_guest_user_ids as unknown[]).map(String)
          : [],
        ...(l.service_occurrence_id ? { servico: { occurrence_id: String(l.service_occurrence_id), participant_name: text(l.participant_name),
          booking_mode: String(l.service_booking_mode), capacity_limit: l.service_capacity_limit == null ? null : Number(l.service_capacity_limit),
          pessoas: Number(l.service_party_size ?? 1),
          google_publication: l.service_publication_mode === "none" ? "not_configured" : l.google_conflict ? "conflict" : l.google_sync_error ? "failed"
            : l.google_event_id && l.google_synced_local_revision === l.google_local_revision ? l.status === "cancelled" ? "removed" : "synced" : "pending" } } : {}),
      } satisfies AgendamentoListado;
    }),
    proximo:
      hasMore && last
        ? codificarCursorDaLista({ inicio: String(last.starts_at), id: String(last.id) })
        : null,
  };
}


export async function idDoTipoPorSlug(
  supabase: SupabaseClient,
  organizationId: string,
  slug: string,
): Promise<{ id: string; nome: string } | null> {
  const { data } = await supabase
    .from("calendar_event_types")
    .select("id, name")
    .eq("organization_id", organizationId)
    .eq("slug", slug)
    .maybeSingle();
  return data ? { id: String(data.id), nome: String(data.name) } : null;
}


export interface TipoDeAtendimento {
  id: string;
  nome: string;
  slug: string;
  descricao: string | null;
  categoria: string;
  duracaoMin: number;
  localKind: string;
  localDetalhes: string | null;
  precisaConfirmacao: boolean;
  ativo: boolean;
  donoPadraoId: string | null;
  bufferAntesMin: number;
  bufferDepoisMin: number;
  antecedenciaMinimaMin: number;
  janelaDeAgendamentoDias: number;
  lembreteLigado: boolean;
  levarDadosDoNegocio: boolean;
  lembreteCanalId?: string | null;
  lembreteModeloId?: string | null;
  lembreteAntecedenciaMin: number;
  lembreteDegrausExtras: number[];
  lembreteMensagem: string | null;
  lembreteMensagens: Record<string, string>;
  precoPadraoCents: number | null;
  servico?: { booking_mode: string; capacity: number | null; revision: number; publication_mode: string };
}

export type ResultadoDosTipos =
  | { ok: true; tipos: TipoDeAtendimento[] }
  | {
      ok: false;
      codigo: "erro_interno";
      motivoParaOperador: string;
      motivoParaCliente: string;
    };

export const COLUNAS_DO_TIPO_DE_AGENDAMENTO =
  "id, name, slug, description, category, duration_minutes, location_kind, location_details, requires_confirmation, is_active, default_owner_user_id, buffer_before_minutes, buffer_after_minutes, minimum_notice_minutes, booking_window_days, reminder_channel_session_id, reminder_meta_template_id, reminder_enabled, levar_dados_do_negocio, reminder_minutes_before, reminder_extra_offsets_minutes, reminder_body, reminder_bodies, default_price_cents, service_enabled, booking_mode, service_capacity, service_revision, service_publication_mode";

export async function listaTiposDeAtendimento(
  supabase: SupabaseClient,
  organizationId: string,
  options?: { incluirInativos?: boolean },
): Promise<ResultadoDosTipos> {
  const includeInactive = options?.incluirInativos ?? false;

  let q = supabase
    .from("calendar_event_types")
    .select(COLUNAS_DO_TIPO_DE_AGENDAMENTO)
    .eq("organization_id", organizationId);
  if (!includeInactive) q = q.eq("is_active", true);

  const { data, error } = await q.order("is_active", { ascending: false }).order("name");

  if (error) {
    return {
      ok: false,
      codigo: "erro_interno",
      motivoParaOperador: error.message,
      motivoParaCliente: `Couldn't see what the calendar offers right now. ${DO_NOT_OFFER}`,
    };
  }

  return {
    ok: true,
    tipos: (data ?? []).map((t) => ({
      id: String(t.id),
      nome: String(t.name),
      slug: String(t.slug),
      descricao: t.description === null ? null : String(t.description),
      categoria: String(t.category),
      duracaoMin: Number(t.duration_minutes),
      localKind: String(t.location_kind),
      localDetalhes: t.location_details === null ? null : String(t.location_details),
      precisaConfirmacao: Boolean(t.requires_confirmation),
      ativo: Boolean(t.is_active),
      donoPadraoId: t.default_owner_user_id === null ? null : String(t.default_owner_user_id),
      bufferAntesMin: Number(t.buffer_before_minutes),
      bufferDepoisMin: Number(t.buffer_after_minutes),
      antecedenciaMinimaMin: Number(t.minimum_notice_minutes),
      janelaDeAgendamentoDias: Number(t.booking_window_days),
      lembreteLigado: Boolean(t.reminder_enabled),
      levarDadosDoNegocio: t.levar_dados_do_negocio === true,
      lembreteCanalId: t.reminder_channel_session_id ?? null,
      lembreteModeloId: t.reminder_meta_template_id ?? null,
      lembreteAntecedenciaMin: Number(t.reminder_minutes_before),
      lembreteDegrausExtras: Array.isArray(t.reminder_extra_offsets_minutes)
        ? t.reminder_extra_offsets_minutes.map(Number)
        : [],
      lembreteMensagem: t.reminder_body === null || t.reminder_body === undefined
        ? null
        : String(t.reminder_body),
      lembreteMensagens: lerCorposDoLembrete(t.reminder_bodies),
      precoPadraoCents:
        t.default_price_cents === null || t.default_price_cents === undefined
          ? null
          : Number(t.default_price_cents),
      ...(t.service_enabled ? { servico: { booking_mode: String(t.booking_mode), capacity: t.service_capacity == null ? null : Number(t.service_capacity),
        revision: Number(t.service_revision), publication_mode: String(t.service_publication_mode) } } : {}),
    })),
  };
}
