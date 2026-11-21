/** A tradução de campos entre um agendamento nosso e um evento do Google. */

import { instanteDaParede, primeiroInstanteDoDia } from "./tempo";
import { descricaoDoEvento } from "@/lib/agenda/contexto-do-negocio";

/** O sufixo que marca um evento como nosso, gravado DENTRO do Google. */
export const SUFIXO_ICAL_UID = "deskcomm.app";

/** Prefixo das `extendedProperties.private` que carregam a identidade do tenant. */
export const PREFIXO_PROPRIEDADE = "deskcomm";

/** Versão do formato das propriedades privadas — permite migrar sem adivinhar. */
const VERSAO_DA_PROPRIEDADE = "1";

// ─── O nosso lado ──────────────────────────────────────────────────────────

/** `calendar_appointments.status` (`01-ARQUITETURA.md` §2.2). */
export type StatusDoAgendamento = "pending" | "confirmed" | "cancelled" | "completed" | "no_show";

/** `calendar_appointments.location_kind` (`01-ARQUITETURA.md` §4). */
export type TipoDeLocal = "in_person" | "phone" | "whatsapp" | "video_link" | "google_meet";

/** Quem participa do compromisso, já resolvido pelo chamador. */
export interface ParticipanteDoAgendamento {
  email: string;
  nome?: string | null;
  /** O dono da agenda. Exatamente um participante deve marcar isto. */
  organizador?: boolean;
  /** Este participante ainda NÃO confirmou nada aqui — o Google deve perguntar. */
  aguardandoResposta?: boolean;
}

/**
 * A lista de convidados do evento: e-mail da ficha do contato, o convidado
 * digitado na tela e, por último, os CONVIDADOS DA EQUIPE (#4006) — as pessoas …
 */
export function participantesDoAgendamento(input: {
  contactEmail?: string | null;
  contactName?: string | null;
  guestEmail?: string | null;
  teamGuests?: readonly { email?: string | null; nome?: string | null }[] | null;
}): ParticipanteDoAgendamento[] {
  const out: ParticipanteDoAgendamento[] = [];
  const vistos = new Set<string>();
  const entra = (email: string | null | undefined, nome?: string | null) => {
    const limpo = email?.trim();
    if (!limpo) return;
    const chave = limpo.toLowerCase();
    if (vistos.has(chave)) return;
    vistos.add(chave);
    const p: ParticipanteDoAgendamento = { email: limpo, aguardandoResposta: true };
    if (nome?.trim()) p.nome = nome.trim();
    out.push(p);
  };
  entra(input.contactEmail, input.contactName);
  entra(input.guestEmail);
  for (const membro of input.teamGuests ?? []) entra(membro.email, membro.nome);
  return out;
}

/** O subconjunto de `calendar_appointments` que o Google entende. */
export interface AgendamentoParaGoogle {
  id: string;
  organization_id: string;
  title: string;
  description?: string | null;
  /** ISO-8601. É instante, não hora de parede. */
  starts_at: string;
  ends_at: string;
  /** IANA — o fuso em que o compromisso foi marcado. */
  time_zone: string;
  status: StatusDoAgendamento;
  location_kind: TipoDeLocal;
  location_details?: string | null;
  meeting_url?: string | null;
  /**
   * #2063 — o `meeting_url` nasceu do espaço ABERTO (`spaces.create` com
   * `accessType: OPEN`), não do Meet "confiável" do Calendar.
   */
  meet_aberto?: boolean | null;
  participantes?: ParticipanteDoAgendamento[];
  /** Os convidados da equipe (#4006) — ids e e-mails resolvidos pelo executor. */
  convidados_da_equipe?: readonly { email: string; nome?: string | null }[] | null;
  convidados_equipe_ids?: readonly string[] | null;
  /** O bloco do negócio (#4006), JÁ MONTADO (`montarBlocoDoNegocio`). */
  contexto_do_negocio?: string | null;
  /** Quando já existe, é a identidade do evento lá — nunca se gera outra. */
  google_ical_uid?: string | null;
}

// ─── O lado do Google ──────────────────────────────────────────────────────

export interface InstanteDoGoogle {
  dateTime?: string | null;
  date?: string | null;
  timeZone?: string | null;
}

export interface ParticipanteDoGoogle {
  email?: string | null;
  displayName?: string | null;
  organizer?: boolean;
  responseStatus?: string | null;
  /** O Google marca com `self: true` o participante que é o dono da agenda lida. */
  self?: boolean;
}

/** O recurso `events` do Google, no recorte que lemos e escrevemos. */
export interface EventoDoGoogle {
  conferenceData?: unknown;
  hangoutLink?: string | null;
  etag?: string | null;
  organizer?: ParticipanteDoGoogle | null;
  originalStartTime?: InstanteDoGoogle | null;
  id?: string | null;
  status?: string | null;
  /** `default | outOfOffice | focusTime | workingLocation | birthday | fromGmail`. */
  eventType?: string | null;
  summary?: string | null;
  description?: string | null;
  location?: string | null;
  start?: InstanteDoGoogle | null;
  end?: InstanteDoGoogle | null;
  transparency?: string | null;
  iCalUID?: string | null;
  sequence?: number | null;
  recurrence?: string[] | null;
  recurringEventId?: string | null;
  updated?: string | null;
  attendees?: ParticipanteDoGoogle[] | null;
  reminders?: { useDefault?: boolean } | null;
  extendedProperties?: { private?: Record<string, string> | null } | null;
}

/** O corpo que mandamos no `events.insert` / `events.update`. */
export interface CorpoDeEventoDoGoogle {
  summary: string;
  description?: string;
  location?: string;
  start: { dateTime: string; timeZone: string };
  end: { dateTime: string; timeZone: string };
  status: "confirmed" | "tentative" | "cancelled";
  transparency: "opaque";
  /** ⚠️ NÃO EXISTE MAIS, e a ausência é o conserto. */
  reminders: { useDefault: true };
  attendees?: ParticipanteDoGoogle[];
  extendedProperties: { private: Record<string, string> };
}

// ─── IDA: nosso → Google ───────────────────────────────────────────────────

/** O `status` do Google só tem três valores; o nosso tem cinco. */
const STATUS_PARA_GOOGLE: Record<StatusDoAgendamento, "confirmed" | "tentative" | "cancelled"> = {
  pending: "tentative",
  confirmed: "confirmed",
  cancelled: "cancelled",
  completed: "confirmed",
  no_show: "confirmed",
};

/** ⚠️ `icalUidDoAgendamento` e `ehIcalUidNosso` FORAM REMOVIDAS aqui. */

/** O que escrever no campo `location`, que é o que a pessoa lê no calendário. */
function localDoEvento(a: AgendamentoParaGoogle): string | undefined {
  const detalhes = a.location_details?.trim() || "";
  switch (a.location_kind) {
    case "in_person":
      return detalhes || undefined;
    case "phone":
      return detalhes || undefined;
    case "whatsapp":
      return detalhes ? `WhatsApp — ${detalhes}` : "WhatsApp";
    case "video_link":
      return a.meeting_url?.trim() || detalhes || undefined;
    case "google_meet":
      // Só o espaço ABERTO troca o local pelo link (#2063). O Meet do
      // Calendar continua fora da projeção — ver o cabeçalho desta função.
      return (a.meet_aberto ? a.meeting_url?.trim() : "") || detalhes || undefined;
  }
}

function instanteValido(iso: string, campo: string): Date {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    throw new Error(`appointment with invalid ${campo}: ${JSON.stringify(iso)}`);
  }
  return d;
}

/** As `extendedProperties.private` que marcam o evento como nosso. */
export function propriedadesPrivadas(a: {
  organization_id: string;
  id: string;
  convidados_equipe_ids?: readonly string[] | null;
}): Record<string, string> {
  return {
    [`${PREFIXO_PROPRIEDADE}_org`]: a.organization_id,
    [`${PREFIXO_PROPRIEDADE}_appointment`]: a.id,
    [`${PREFIXO_PROPRIEDADE}_v`]: VERSAO_DA_PROPRIEDADE,
    // A lista de convidados da EQUIPE, por id (#4006). É o que permite
    // desconvidar quem saiu da lista:
    ...(a.convidados_equipe_ids?.length
      ? { [`${PREFIXO_PROPRIEDADE}_guests`]: a.convidados_equipe_ids.join(",") }
      : {}),
  };
}

/** Traduz um agendamento nosso no corpo do evento do Google. */
export function paraEventoDoGoogle(a: AgendamentoParaGoogle): CorpoDeEventoDoGoogle {
  const titulo = a.title?.trim();
  if (!titulo) throw new Error("appointment without a title: Google saves an unnamed event and nobody understands the calendar");

  const inicio = instanteValido(a.starts_at, "starts_at");
  const fim = instanteValido(a.ends_at, "ends_at");
  if (fim.getTime() < inicio.getTime()) {
    throw new Error(`appointment ending before it starts: ${a.starts_at} → ${a.ends_at}`);
  }
  const fuso = a.time_zone?.trim();
  if (!fuso) throw new Error("appointment without time_zone: the event would get the right time and the server's time zone");

  const participantes = (a.participantes ?? []).map((p) => {
    const email = p.email?.trim();
    if (!email) {
      throw new Error("participant without email: Google refuses the whole event, not just the guest");
    }
    // `responseStatus: "accepted"` é o DEFAULT, e continua sendo de propósito:
    const convidado: ParticipanteDoGoogle = {
      email,
      responseStatus: p.aguardandoResposta ? "needsAction" : "accepted",
    };
    if (p.nome?.trim()) convidado.displayName = p.nome.trim();
    if (p.organizador) convidado.organizer = true;
    return convidado;
  });

  const corpo: CorpoDeEventoDoGoogle = {
    summary: titulo,
    start: { dateTime: inicio.toISOString(), timeZone: fuso },
    end: { dateTime: fim.toISOString(), timeZone: fuso },
    status: STATUS_PARA_GOOGLE[a.status],
    // Compromisso nosso SEMPRE ocupa. Um agendamento que não ocupasse seria um
    // horário oferecido duas vezes.
    transparency: "opaque",
    reminders: { useDefault: true },
    extendedProperties: {
      private: propriedadesPrivadas(a),
    },
  };

  // A descrição leva o texto da pessoa e, no fim, o bloco do negócio (#4006).
  const descricao = descricaoDoEvento(a.description, a.contexto_do_negocio);
  if (descricao) corpo.description = descricao;
  const local = localDoEvento(a);
  if (local) corpo.location = local;
  if (participantes.length > 0) corpo.attendees = participantes;

  return corpo;
}

// ─── VOLTA: Google → nosso ─────────────────────────────────────────────────

/** Uma linha de `calendar_external_events` (`01-ARQUITETURA.md` §2.7). */
export interface EventoExternoLido {
  external_event_id: string;
  title: string | null;
  /** ISO-8601 UTC. */
  starts_at: string;
  ends_at: string;
  is_all_day: boolean;
  status: "confirmed" | "tentative";
  transparency: "opaque" | "transparent";
  external_updated_at: string | null;
  /** Só para reconhecer eco da nossa própria escrita — não é coluna. */
  ical_uid: string | null;
  sequence: number | null;
  /** Este evento tira horário da agenda? */
  ocupa: boolean;
}

export type MotivoDeRecusa =
  | "sem_id"
  | "sem_instante"
  | "instante_invalido"
  | "fuso_invalido"
  | "recorrencia_nao_expandida";

export type LeituraDeEvento =
  | { tipo: "evento"; evento: EventoExternoLido }
  /** Deixou de ocupar. A linha, se existir, sai da conta de horário. */
  | { tipo: "cancelado"; externalEventId: string }
  | { tipo: "recusado"; motivo: MotivoDeRecusa; detalhe: string };

function recusa(motivo: MotivoDeRecusa, detalhe: string): LeituraDeEvento {
  return { tipo: "recusado", motivo, detalhe };
}

/** `Z`, `+00:00` ou `-0300` no fim — a marca de que a string já é um instante. */
const COM_DESLOCAMENTO = /(?:Z|[+-]\d{2}:?\d{2})$/i;
const SO_DATA_NO_CAMPO_ERRADO = /^\d{4}-\d{2}-\d{2}$/;
const DATA_E_HORA = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/;

/** Lê o `dateTime` de um evento — e trata o caso em que ele NÃO traz deslocamento. */
function instanteDoCampo(
  bruto: string,
  fusoDoEvento: string | null | undefined,
  fusoDoCalendario: string,
): Date | null {
  const texto = bruto.trim();
  if (!texto) return null;

  if (COM_DESLOCAMENTO.test(texto)) {
    const d = new Date(texto);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  const fuso = fusoDoEvento?.trim() || fusoDoCalendario;
  if (SO_DATA_NO_CAMPO_ERRADO.test(texto)) return primeiroInstanteDoDia(texto, fuso);

  const m = DATA_E_HORA.exec(texto);
  if (!m) return null;
  const [, ano, mes, dia, hora, minuto, segundo] = m;
  if (!ano || !mes || !dia || !hora || !minuto) return null;
  return instanteDaParede(
    {
      ano: Number(ano),
      mes: Number(mes),
      dia: Number(dia),
      hora: Number(hora),
      minuto: Number(minuto),
      segundo: segundo ? Number(segundo) : 0,
    },
    fuso,
  );
}

/** O dono desta agenda RECUSOU o convite? */
function donoRecusou(evento: EventoDoGoogle): boolean {
  return (evento.attendees ?? []).some(
    (p) => p?.self === true && (p.responseStatus ?? "").trim().toLowerCase() === "declined",
  );
}

/** Lê um evento do Google como ocupação de agenda. */
export function doEventoDoGoogle(
  evento: EventoDoGoogle,
  opcoes: { fusoDoCalendario: string },
): LeituraDeEvento {
  const id = evento.id?.trim();
  if (!id) return recusa("sem_id", "event without `id`: there's no way to match it to the stored row");

  // Cancelado vem primeiro, e antes de qualquer exigência de horário:
  const statusBruto = (evento.status ?? "").trim().toLowerCase();
  if (statusBruto === "cancelled") return { tipo: "cancelado", externalEventId: id };

  // Série não expandida: o evento-mestre traz `recurrence` e descreve só a
  // PRIMEIRA ocorrência.
  const ehMestreDeSerie = (evento.recurrence?.length ?? 0) > 0 && !evento.recurringEventId;
  if (ehMestreDeSerie) {
    return recusa(
      "recorrencia_nao_expandida",
      "series master event: list with `singleEvents: true` to receive the instances",
    );
  }

  const inicio = evento.start;
  const fim = evento.end;
  if (!inicio || !fim) return recusa("sem_instante", "event without `start` or without `end`");

  // A narrowing sai da própria leitura: guardar a data numa constante evita o
  // `as string` que um booleano solto obrigaria — e cast é onde erro de tipo se …
  const dataDeDiaInteiro = typeof inicio.date === "string" && !inicio.dateTime ? inicio.date : null;
  const diaInteiro = dataDeDiaInteiro !== null;
  let inicioEm: Date | null;
  let fimEm: Date | null;

  if (dataDeDiaInteiro !== null) {
    if (typeof fim.date !== "string") {
      return recusa("instante_invalido", "all-day event with `start.date` and without `end.date`");
    }
    inicioEm = primeiroInstanteDoDia(dataDeDiaInteiro, opcoes.fusoDoCalendario);
    // `end.date` do Google é EXCLUSIVO: um evento no dia 2 vem com
    // `end.date = "2026-09-03"`.
    fimEm = primeiroInstanteDoDia(fim.date, opcoes.fusoDoCalendario);
    if (!inicioEm || !fimEm) {
      // Distingue as duas causas: fuso que este runtime não conhece é problema
      // de configuração da conexão; data malformada é problema do evento.
      const fusoRuim = primeiroInstanteDoDia("2000-01-01", opcoes.fusoDoCalendario) === null;
      return fusoRuim
        ? recusa("fuso_invalido", `unknown calendar time zone: ${JSON.stringify(opcoes.fusoDoCalendario)}`)
        : recusa("instante_invalido", `unreadable all-day date: ${dataDeDiaInteiro} → ${fim.date}`);
    }
  } else {
    if (!inicio.dateTime || !fim.dateTime) {
      return recusa("sem_instante", "event without `dateTime` in `start` or `end`");
    }
    inicioEm = instanteDoCampo(inicio.dateTime, inicio.timeZone, opcoes.fusoDoCalendario);
    fimEm = instanteDoCampo(fim.dateTime, fim.timeZone, opcoes.fusoDoCalendario);
    if (!inicioEm || !fimEm) {
      const fusoRuim = primeiroInstanteDoDia("2000-01-01", opcoes.fusoDoCalendario) === null;
      return fusoRuim
        ? recusa("fuso_invalido", `unknown calendar time zone: ${JSON.stringify(opcoes.fusoDoCalendario)}`)
        : recusa("instante_invalido", `unreadable dateTime: ${inicio.dateTime} → ${fim.dateTime}`);
    }
  }

  if (fimEm.getTime() < inicioEm.getTime()) {
    return recusa("instante_invalido", `end before start: ${inicioEm.toISOString()} → ${fimEm.toISOString()}`);
  }

  // `transparent` é o "Disponível" da tela do Google: o evento existe na agenda
  // e NÃO tira horário.
  const transparencyBruta = (evento.transparency ?? "").trim().toLowerCase();
  const transparency = transparencyBruta === "transparent" ? "transparent" : "opaque";
  // `cancelled` já saiu acima; sobra `tentative` e `confirmed`. Valor
  // desconhecido cai em `confirmed` pela mesma razão.
  const status = statusBruto === "tentative" ? "tentative" : "confirmed";

  // `workingLocation` é MARCADOR, não compromisso: o Google o usa para dizer
  // "hoje estou no escritório".
  const ehMarcadorDeLocal = (evento.eventType ?? "").trim().toLowerCase() === "workinglocation";
  const ocupa = transparency === "opaque" && !ehMarcadorDeLocal && !donoRecusou(evento);

  const atualizadoEm = evento.updated ? new Date(evento.updated) : null;

  return {
    tipo: "evento",
    evento: {
      external_event_id: id,
      title: evento.summary?.trim() || null,
      starts_at: inicioEm.toISOString(),
      ends_at: fimEm.toISOString(),
      is_all_day: diaInteiro,
      status,
      transparency,
      external_updated_at:
        atualizadoEm && !Number.isNaN(atualizadoEm.getTime()) ? atualizadoEm.toISOString() : null,
      ical_uid: evento.iCalUID?.trim() || null,
      sequence: typeof evento.sequence === "number" ? evento.sequence : null,
      ocupa,
    },
  };
}
