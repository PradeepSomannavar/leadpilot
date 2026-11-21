import { guardServiceEffect } from "@/lib/atendimento/fronteira-server";
import { currentExecutionBoundary } from "@/lib/atendimento/fronteira-server";
import { atualizarFontesDoServico } from "@/lib/agenda/servicos/consulta";
import { execucaoDoServico, reciboDoServico, rpcDoServico } from "@/lib/agenda/servicos/escrita";
import { createAdminClient } from "@/lib/supabase/admin";
import { randomUUID } from "node:crypto";
import type { Json } from "@/lib/database.types";
/** A REGRA de marcar, remarcar e cancelar — fora da rota, de propósito. */
import {
  payloadDoAviso,
  type RecorteDoCompromisso,
  type TipoDoAtendimento,
} from "@/lib/agenda/aviso-do-compromisso";
import { coletaOQueOcupa, horariosLivresDaOrg } from "@/lib/agenda/consulta";
import { normalizarConvidadosDaEquipe, separarConvidadosDaEquipe } from "@/lib/agenda/convidados-da-equipe";
import {
  DURACAO_MAXIMA_MIN,
  DURACAO_MINIMA_MIN,
  duracaoEscolhidaValida,
} from "@/lib/agenda/duracao-escolhida";
import { aposVagaLiberada, fecharEncaixeConfirmado } from "@/lib/agenda/encaixe-supabase";
import { colide } from "@/lib/agenda/horarios-livres";
import {
  atividadeDaTransicao,
  autorParaTimeline,
  gatilhoDaTransicao,
  type SituacaoAnterior,
  type Transicao,
} from "@/lib/agenda/laco";
import {
  ALVO_DE_VINCULO_DO_AGENDAMENTO,
  ENTIDADE_DO_AGENDAMENTO,
  NOME_GENERICO_DO_TIPO,
  VINCULO_DE_AGENDAMENTO,
} from "@/lib/agenda/tipos";
import { ApiError } from "@/lib/api/types";
import { comIdempotencia, hashDoCorpo } from "@/lib/api/idempotency";
import type { Actor, HandlerCtx } from "@/lib/api/handlers/types";
import { audit } from "@/lib/audit";
import { roleAtLeast } from "@/lib/auth/types";
import { resolveActiveLeadForContact, type LeadCandidate } from "@/lib/leads/active-lead";
import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import { registraFalhaDeAtividade } from "@/lib/leads/activity-write-failure";
import { moverLeadParaEtapaDeAgendamento } from "@/lib/leads/appointment-stage-move";
import { logger } from "@/lib/logger";
import type { SupabaseClient } from "@supabase/supabase-js";

type SB = SupabaseClient;

/** OS CONVIDADOS DA EQUIPE, CONFERIDOS ANTES DE GRAVAR (#4006). */
async function convidadosDaEquipeConferidos(
  supabase: SB,
  ctx: { organization_id: string; requestId: string },
  ids: readonly string[] | null | undefined,
): Promise<string[]> {
  const pedidos = normalizarConvidadosDaEquipe(ids);
  if (!pedidos.length) return [];
  const { data, error } = await supabase
    .from("user_organizations")
    .select("user_id")
    .eq("organization_id", ctx.organization_id)
    .in("user_id", pedidos)
    .is("revoked_at", null);
  if (error) throw new ApiError(500, "internal_error", undefined, ctx.requestId, error.message);
  const { aceitos, recusados } = separarConvidadosDaEquipe(
    pedidos,
    new Set(((data ?? []) as Array<{ user_id: string }>).map((m) => String(m.user_id).toLowerCase())),
  );
  if (recusados.length) {
    throw new ApiError(
      422,
      "convidado_fora_da_organizacao",
      undefined,
      ctx.requestId,
      `These people aren't part of this organization's team: ${recusados.join(", ")}. Remove them from the guest list to save the appointment.`,
    );
  }
  return aceitos;
}


/** A recusa da coleta vira código de wire — um mapa, não `if` espalhado. */
const CODIGO_DA_RECUSA = {
  tipo_desconhecido: { status: 404, code: "not_found" },
  tipo_desativado: { status: 422, code: "agenda_tipo_desativado" },
  sem_responsavel: { status: 422, code: "agenda_sem_responsavel" },
  jornada_mal_configurada: { status: 422, code: "agenda_disponibilidade_invalida" },
  erro_interno: { status: 500, code: "internal_error" },
} as const;

export interface MarcarInput {
  event_type_id: string;
  starts_at: string;
  owner_user_id?: string;
  contact_id?: string;
  conversation_id?: string;
  title?: string;
  notes?: string;
  /** Observação do compromisso — o campo `description` do calendário externo. */
  description?: string;
  /**
   * Endereço/local DESTE compromisso. Ausente herda o do tipo; `""` grava
   * vazio — quem apagou o que o tipo sugeria quis apagar, não herdar de novo.
   */
  location_details?: string;
  /** Convidado externo, digitado na tela. `""` limpa; ausente não mexe. */
  guest_email?: string;
  /** Convidados da EQUIPE (#4006) — ids de membros ATIVOS desta organização. */
  team_guest_user_ids?: string[];
  participant_name?: string;
  participants?: string[];
  /** A duração deste atendimento, em minutos — ausente, a do tipo (issue #3709). */
  duration_minutes?: number;
  /**
   * O lugar reservado e quantas pessoas vêm (issue #4029). O serviço com
   * lugares recusa sem `space_id` (`space_required`) em vez de escolher a mesa …
   */
  space_id?: string;
  party_size?: number;
  expected_service_revision?: number;
}

export interface AlterarInput {
  id: string;
  revision?: number;
  outcome_message_id?: string;
  confirmation_next_at?: string;
  starts_at?: string;
  status?: "confirmed" | "completed" | "no_show";
  notes?: string;
  /** Igual ao de `MarcarInput`: `""` desconvida, ausente não mexe. */
  guest_email?: string;
  /** Igual ao de `MarcarInput`: `[]` desconvidava a equipe, ausente não mexe. */
  team_guest_user_ids?: string[];
  /**
   * O texto do bloco na grade (#3776). Ausente não mexe; vazio é RECUSA — a
   * régua da edição, e o porquê, estão em `tituloDoCompromisso` na rota.
   */
  title?: string;
  /**
   * A duração NOVA deste compromisso, em minutos — a SEGUNDA porta do mesmo
   * campo da #3709 (#4450).
   */
  duration_minutes?: number;
}

export interface CancelarInput {
  id: string;
  revision?: number;
  reason: string;
}

/** A AGENDA DO COLEGA SÓ É DO COLEGA QUANDO A ORGANIZAÇÃO DESLIGA A OPÇÃO. */
async function colegasPodemMexerNaAgenda(supabase: SB, ctx: HandlerCtx): Promise<boolean> {
  const { data, error } = await supabase.rpc("fn_colegas_podem_mexer_na_agenda", {
    p_org: ctx.organization_id,
  });
  if (error) throw new ApiError(500, "internal_error", undefined, ctx.requestId, error.message);
  // Ausente ou corpo estranho é LIGADO — o padrão, a mesma régua do banco e de
  // `colegasPodemMexerNaAgendaLigado` (lib/schemas/settings.ts).
  return data !== false;
}

/** A recusa de mexer na agenda alheia com a opção desligada — uma frase só. */
const RECUSA_DO_COLEGA =
  "This company has “Agents can change their colleagues' calendars” turned off: you can only change the appointments you're responsible for. Ask a manager or administrator.";

/** A PERGUNTA QUE VEM ANTES DA LEITURA — e ela é o que evita ler a opção à toa. */
export function aOpcaoPodeRecortar(actor: Actor, ehDono: boolean): boolean {
  // IA e integração não são "um atendente" e não têm agenda própria: o que as
  // governa é o papel do token, cobrado na rota.
  if (actor.type !== "user") return false;
  // Gerente e Administrador seguem mexendo em tudo — a decisão diz os dois.
  if (roleAtLeast(actor.role, "manager")) return false;
  // O dono mexe no que é dele em QUALQUER posição da opção. Compromisso SEM dono
  // (`ehDono` falso para todo mundo) fica com Gerente e Administrador, acima.
  return !ehDono;
}

export function recusaMudancaNaAgendaAlheia(
  actor: Actor,
  opcaoLigada: boolean,
  ehDono: boolean,
): boolean {
  // LIGADA é o padrão e o comportamento de sempre: nada muda.
  return aOpcaoPodeRecortar(actor, ehDono) && !opcaoLigada;
}

/** A opção está desligada e o compromisso NÃO é de quem está pedindo? */
async function exigeDonoDoCompromisso(
  supabase: SB,
  ctx: HandlerCtx,
  atual: Record<string, unknown>,
): Promise<void> {
  // Serviço coletivo sem profissional é uma agenda da equipe, não a agenda privada de um colega.
  if (atual.service_occurrence_id && atual.owner_user_id === null) return;
  const ehDono = ctx.actor.type === "user" && atual.owner_user_id === ctx.actor.id;
  if (!aOpcaoPodeRecortar(ctx.actor, ehDono)) return;
  const ligada = await colegasPodemMexerNaAgenda(supabase, ctx);
  if (!recusaMudancaNaAgendaAlheia(ctx.actor, ligada, ehDono)) return;
  throw new ApiError(403, "appointment_do_colega", undefined, ctx.requestId, RECUSA_DO_COLEGA);
}

const ENDPOINT_IDEMPOTENCIA_AGENDA = "/api/v1/agenda/agendamentos";

/**
 * Cria o recibo no handler compartilhado, onde REST e MCP chegam ao mesmo
 * efeito persistente. Requests externos fornecem a chave pelo header;
 */
export async function marcarAgendamentoHandler(
  supabase: SB,
  ctx: HandlerCtx,
  input: MarcarInput,
): Promise<Record<string, unknown>> {
  const chave =
    ctx.idempotencyKey ??
    (ctx.sourceJobId ? `agent-job:${ctx.sourceJobId}:${hashDoCorpo(input)}` : null);
  if (chave === null) return executarCriacaoDeAgendamento(supabase, ctx, input);

  const desfecho = await comIdempotencia({
    db: supabase,
    organizationId: ctx.organization_id,
    endpoint: ENDPOINT_IDEMPOTENCIA_AGENDA,
    chave,
    corpo: input,
    executar: async () => ({
      resposta: await executarCriacaoDeAgendamento(supabase, ctx, input),
      status: 201,
    }),
  });

  if (desfecho.tipo === "conflito") {
    throw new ApiError(
      409,
      "idempotency_conflict",
      undefined,
      ctx.requestId,
      "This idempotency key has already been used with different content.",
    );
  }
  if (desfecho.tipo === "em_curso") {
    throw new ApiError(
      409,
      "idempotency_in_progress",
      undefined,
      ctx.requestId,
      "The same request is still in progress. Try again in a moment.",
    );
  }
  if (desfecho.tipo === "replay" && desfecho.resposta.service_occurrence_id) {
    const receipts = Array.isArray(desfecho.resposta.appointments) ? desfecho.resposta.appointments as Record<string, unknown>[] : [desfecho.resposta];
    const { data: rows, error } = await supabase.from("calendar_appointments").select("*")
      .eq("organization_id", ctx.organization_id).in("id", receipts.map((r) => String(r.id)));
    if (error || !rows || rows.length !== receipts.length) throw new ApiError(409, "conflict", undefined, ctx.requestId, "The receipt changed. Check the current bookings before continuing.");
    const current = rows.map((row) => reciboDoServico({ ...row, deduplicated: true }));
    return { ...current[0], ...(Array.isArray(desfecho.resposta.appointments) ? { appointments: current } : {}) };
  }
  return desfecho.resposta;
}

async function executarCriacaoDeAgendamento(
  supabase: SB,
  ctx: HandlerCtx,
  input: MarcarInput,
): Promise<Record<string, unknown>> {
  const inicio = new Date(input.starts_at);

  // A DURAÇÃO ESCOLHIDA NA MARCAÇÃO (issue #3709). Fora da faixa dos moldes é
  // recusa NOMEADA, não troca silenciosa pelo padrão:
  if (input.duration_minutes !== undefined && !duracaoEscolhidaValida(input.duration_minutes)) {
    throw new ApiError(
      422,
      "agenda_duracao_invalida",
      undefined,
      ctx.requestId,
      `The duration must be a whole number of minutes between ${DURACAO_MINIMA_MIN} and ${DURACAO_MAXIMA_MIN}.`,
    );
  }

  const { data: tipo, error: erroTipo } = await supabase
    .from("calendar_event_types")
    .select(
      "id, name, is_active, duration_minutes, default_owner_user_id, requires_confirmation, location_kind, location_details, service_enabled",
    )
    .eq("organization_id", ctx.organization_id)
    .eq("id", input.event_type_id)
    .maybeSingle();
  if (erroTipo) throw new ApiError(500, "internal_error", undefined, ctx.requestId, erroTipo.message);
  if (!tipo) {
    throw new ApiError(404, "not_found", undefined, ctx.requestId, "Appointment type not found.");
  }
  if (!tipo.is_active) {
    throw new ApiError(422, "agenda_tipo_desativado", undefined, ctx.requestId, `"${tipo.name}" is turned off.`);
  }

  if (tipo.service_enabled) {
    // ⚠️ NUM SERVIÇO A DURAÇÃO NÃO É DA MARCAÇÃO. Ela vem da agenda publicada
    // (`calendar_service_schedule.duration_minutes`, por faixa ou por horário) e …
    if (input.duration_minutes !== undefined) {
      throw new ApiError(
        422,
        "agenda_duracao_do_servico",
        undefined,
        ctx.requestId,
        "For this service the duration is set in the service's calendar and can't be changed when booking.",
      );
    }
    // A reserva de serviço não grava `team_guest_user_ids` (`fn_calendar_service_book`
    // lista as colunas uma a uma):
    if (input.team_guest_user_ids?.length) {
      throw new ApiError(
        422,
        "agenda_equipe_no_servico",
        undefined,
        ctx.requestId,
        "For this service you can't invite the team when booking.",
      );
    }
    // Refresh de servidor explícito. A mutação humana abaixo continua pela sessão e pelo escritor nativo.
    await atualizarFontesDoServico(ctx.actor.type === "user" ? createAdminClient() : supabase, ctx.organization_id, tipo.id, input.owner_user_id);
    const booking = tipo.location_kind === "google_meet" ? ctx.meetingBooking : undefined;
    if (booking && (booking.boundary.organization_id !== ctx.organization_id || booking.boundary.contact_id !== input.contact_id || ctx.actor.type !== "ai_agent"))
      throw new ApiError(403, "forbidden", undefined, ctx.requestId, "This conversation's thread changed.");
    await guardServiceEffect();
    const serviceInput = { ...input, expected_revision: input.expected_service_revision,
        operation_key: ctx.idempotencyKey ?? (ctx.sourceJobId ? `agent-job:${ctx.sourceJobId}:${hashDoCorpo(input)}` : randomUUID()),
        conversation_id: currentExecutionBoundary()?.conversation_id ?? input.conversation_id ?? null,
        meeting_delivery: booking ? { state: "waiting_for_link", generation: randomUUID(), service_boundary: booking.boundary,
          source_operation_id: booking.sourceJobId, booking_claim: booking.claim, authorized_by: { kind: ctx.actor.type, id: ctx.actor.id } } : { state: "none" } };
    const raw = ctx.actor.type === "user"
      ? await rpcDoServico(supabase, ctx, "fn_appointment_change", { p_id: null, p_revision: null, p_patch: { create_service_booking: serviceInput } }, false)
      : await rpcDoServico(supabase, ctx, input.participants ? "fn_calendar_service_book_group" : "fn_calendar_service_book", { p_input: serviceInput, p_execution: execucaoDoServico() });
    const rows = (Array.isArray(raw) ? raw : [raw]).map(reciboDoServico);
    for (const row of rows.filter((r) => !r.deduplicated)) {
      const transicao: Transicao = row.status === "pending" ? "pending" : "confirmed";
      await fecharOLaco(supabase, ctx, { appointmentId: String(row.id), contactId: input.contact_id ?? null,
        atividade: atividadeDaTransicao(null, transicao), gatilho: gatilhoDaTransicao(null, transicao), transicao,
        fusoDoCompromisso: String(row.time_zone), nomeDoTipo: tipo.name });
      void audit({ action: "agenda.appointment_created", actorUserId: ctx.actor.type === "user" ? ctx.actor.id : null,
        organizationId: ctx.organization_id, resourceType: "calendar_appointment", resourceId: row.id, requestId: ctx.requestId,
        metadata: { event_type_id: tipo.id, service: true, participant_count: rows.length } });
    }
    return { ...rows[0], ...(input.participants ? { appointments: rows } : {}) };
  }

  const donoId = input.owner_user_id ?? tipo.default_owner_user_id;
  if (!donoId) {
    throw new ApiError(
      422,
      "agenda_sem_responsavel",
      undefined,
      ctx.requestId,
      `"${tipo.name}" has no one responsible set, and without someone responsible there's no calendar.`,
    );
  }

  // A recusa existe só quando as TRÊS coisas valem juntas: (a) quem pede é
  // pessoa e está abaixo de `manager` — a régua é `aOpcaoPodeRecortar` —, (b) o …
  const ehDonoDoQueVaiNascer = ctx.actor.type === "user" && donoId === ctx.actor.id;
  if (aOpcaoPodeRecortar(ctx.actor, ehDonoDoQueVaiNascer)) {
    const agendaDosColegasLigada = await colegasPodemMexerNaAgenda(supabase, ctx);
    if (recusaMudancaNaAgendaAlheia(ctx.actor, agendaDosColegasLigada, ehDonoDoQueVaiNascer)) {
      throw new ApiError(403, "appointment_do_colega", undefined, ctx.requestId, RECUSA_DO_COLEGA);
    }
  }

  // O `contact_id` É INPUT EXTERNO E PRECISA SER RESOLVIDO, não repassado.
  if (input.contact_id) {
    const { data: contato, error: erroContato } = await supabase
      .from("contacts")
      .select("id")
      .eq("id", input.contact_id)
      .eq("organization_id", ctx.organization_id)
      .maybeSingle();
    if (erroContato) {
      throw new ApiError(500, "internal_error", undefined, ctx.requestId, erroContato.message);
    }
    if (!contato) {
      throw new ApiError(404, "not_found", undefined, ctx.requestId, "Contact not found.");
    }
  }

  // O FIM nasce da duração ESCOLHIDA quando ela veio, e do molde quando não.
  // Tudo o que depende do tamanho do bloco sai daqui:
  const duracaoMin = input.duration_minutes ?? Number(tipo.duration_minutes);
  const fim = new Date(inicio.getTime() + duracaoMin * 60_000);
  const consulta = await exigeHorarioLivre(supabase, ctx, {
    eventTypeId: tipo.id,
    donoId,
    inicio,
    fim,
    duracaoMin,
  });

  const booking = tipo.location_kind === "google_meet" ? ctx.meetingBooking : undefined;
  if (booking && (booking.boundary.organization_id !== ctx.organization_id || booking.boundary.contact_id !== input.contact_id || ctx.actor.type !== "ai_agent")) {
    throw new ApiError(403,"forbidden",undefined,ctx.requestId,"This conversation's thread changed.");
  }
  const delivery = booking ? { state:"waiting_for_link",generation:randomUUID(),service_boundary:booking.boundary,source_operation_id:booking.sourceJobId,
    booking_claim:booking.claim,authorized_by:{kind:ctx.actor.type,id:ctx.actor.id} } : {state:"none"};
  // A consulta pode esperar rede. Revalidar o turno depois dela, antes da escrita.
  await guardServiceEffect();
  const convidadosDaEquipe = await convidadosDaEquipeConferidos(
    supabase,
    ctx,
    input.team_guest_user_ids,
  );
  const { data: criado, error: erroInsert } = await supabase
    .from("calendar_appointments")
    .insert({
      organization_id: ctx.organization_id,
      event_type_id: tipo.id,
      title: input.title ?? tipo.name,
      starts_at: inicio.toISOString(),
      ends_at: fim.toISOString(),
      // O fuso do compromisso é campo de primeira classe: é o da JORNADA, onde
      // o horário foi decidido, e ele viaja até o lembrete (ACHADO 09).
      time_zone: consulta.fusoDaRegra,
      status: tipo.requires_confirmation ? "pending" : "confirmed",
      owner_user_id: donoId,
      contact_id: input.contact_id ?? null,
      conversation_id: booking?.boundary.conversation_id ?? input.conversation_id ?? null,
      meeting_delivery: delivery as unknown as Json,
      location_kind: tipo.location_kind,
      location_details:
        input.location_details !== undefined
          ? input.location_details.trim() || null
          : tipo.location_details,
      description: input.description !== undefined ? input.description.trim() || null : null,
      notes: input.notes ?? null,
      // `|| null` e não `?? null`: a rota deixa passar `""` (o campo limpo na
      // tela), e string vazia gravada seria um convidado sem e-mail — que faz o …
      guest_email: input.guest_email || null,
      // Sempre um array: a coluna é `not null default '{}'`, e mandar `null`
      // seria trocar o default por ausência em toda marcação sem equipe.
      team_guest_user_ids: convidadosDaEquipe,
      created_by_kind: autorParaCriacao(ctx.actor),
      created_by_user_id: ctx.actor.type === "user" ? ctx.actor.id : null,
      source: ctx.actor.type === "user" ? "ui" : "mcp",
    })
    .select("id, starts_at, ends_at, status, time_zone, revision, meeting_state, meeting_url")
    .single();
  if (erroInsert) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, erroInsert.message);
  }

  const transicao: Transicao = criado.status === "pending" ? "pending" : "confirmed";
  await fecharOLaco(supabase, ctx, {
    appointmentId: criado.id,
    contactId: input.contact_id ?? null,
    atividade: atividadeDaTransicao(null, transicao),
    gatilho: gatilhoDaTransicao(null, transicao),
    transicao,
    fusoDoCompromisso: criado.time_zone,
    nomeDoTipo: tipo.name,
  });

  void audit({
    action: "agenda.appointment_created",
    actorUserId: ctx.actor.type === "user" ? ctx.actor.id : null,
    organizationId: ctx.organization_id,
    resourceType: "calendar_appointment",
    resourceId: criado.id,
    requestId: ctx.requestId,
    metadata: { event_type_id: tipo.id, owner_user_id: donoId, time_zone: criado.time_zone },
  });

  return criado as Record<string, unknown>;
}

/** ⚠️ REMARCAR NÃO É CANCELAR MAIS CRIAR — é a MESMA linha mudando de horário. */
export async function alterarAgendamentoHandler(
  supabase: SB,
  ctx: HandlerCtx,
  input: AlterarInput,
): Promise<Record<string, unknown>> {
  const atual = await exigeAgendamento(supabase, ctx, input.id, [
    "id",
    "revision",
    "event_type_id",
    "owner_user_id",
    "contact_id",
    "starts_at",
    // `ends_at` entrou com a #3709: remarcar PRESERVA o comprimento do bloco.
    "ends_at",
    "status",
    "time_zone",
    "service_occurrence_id",
  ]);

  await exigeDonoDoCompromisso(supabase, ctx, atual);

  if (input.revision !== undefined && input.revision !== Number(atual.revision)) throw new ApiError(409,"conflict",undefined,ctx.requestId,"The appointment changed. Reload before confirming.");
  if (atual.status === "cancelled") {
    throw new ApiError(
      422,
      "agenda_ja_cancelado",
      undefined,
      ctx.requestId,
      "This appointment was canceled. Book a new one instead of reopening this one.",
    );
  }

  const mudanca: Record<string, unknown> = {};
  if (input.status === "completed" || input.status === "no_show") {
    if (ctx.actor.type !== "user") throw new ApiError(403,"forbidden",undefined,ctx.requestId,"Ask the team to confirm attendance at the appointment. Interpreting text doesn't record the fact.");
    if (input.outcome_message_id) mudanca.outcome_message_id=input.outcome_message_id;
  }
  if(input.confirmation_next_at) mudanca.confirmation_next_at=input.confirmation_next_at;
  if (input.notes !== undefined) mudanca.notes = input.notes;
  /** O TÍTULO ENTRA PELO MESMO `mudanca` — e o vazio morre aqui TAMBÉM. */
  if (input.title !== undefined) {
    const titulo = input.title.trim();
    if (!titulo) {
      throw new ApiError(
        422,
        "agenda_titulo_vazio",
        undefined,
        ctx.requestId,
        "The appointment title can't be empty. Write a name or unmark and mark it again with the type's title.",
      );
    }
    mudanca.title = titulo;
  }
  // Trocar SÓ o convidado não é remarcação nem mudança de situação, então não
  // produz `transicao` — e não deveria:
  if (input.guest_email !== undefined) mudanca.guest_email = input.guest_email || null;
  // Mesma régua da criação: id fora da organização é RECUSA, e `[]` desconvidava
  // a equipe (o "tirar todo mundo" é uma edição legítima, não um campo vazio).
  if (input.team_guest_user_ids !== undefined) {
    mudanca.team_guest_user_ids = await convidadosDaEquipeConferidos(
      supabase,
      ctx,
      input.team_guest_user_ids,
    );
  }
  let transicao: Transicao | null = null;

  /** A DURAÇÃO NOVA (#4450) — a MESMA régua da criação. */
  if (input.duration_minutes !== undefined && !duracaoEscolhidaValida(input.duration_minutes)) {
    throw new ApiError(
      422,
      "agenda_duracao_invalida",
      undefined,
      ctx.requestId,
      `The duration must be a whole number of minutes between ${DURACAO_MINIMA_MIN} and ${DURACAO_MAXIMA_MIN}.`,
    );
  }

  /**
   * REMARCAR (início novo) E MUDAR O TEMPO (duração nova) SÃO A MESMA PERGUNTA:
   * quanto do horário este compromisso ocupa, a partir de quando.
   */
  if (input.starts_at || input.duration_minutes !== undefined) {
    const novoInicio = input.starts_at ? new Date(input.starts_at) : new Date(atual.starts_at as string);
    const { data: tipo } = await supabase
      .from("calendar_event_types")
      .select("id, duration_minutes, service_enabled")
      .eq("organization_id", ctx.organization_id)
      .eq("id", (atual.event_type_id as string | null) ?? "")
      .maybeSingle();
    if (!tipo) {
      throw new ApiError(404, "not_found", undefined, ctx.requestId, "This appointment's type no longer exists.");
    }

    // Num SERVIÇO o comprimento é o da agenda publicada — a MESMA recusa da
    // criação. Não é zelo:
    if (input.duration_minutes !== undefined && (tipo.service_enabled || atual.service_occurrence_id)) {
      throw new ApiError(
        422,
        "agenda_duracao_do_servico",
        undefined,
        ctx.requestId,
        "For this service the duration is set in the service's calendar and doesn't change through the appointment.",
      );
    }

    /** O COMPRIMENTO DO BLOCO QUE JÁ EXISTE — ele viaja com a remarcação. */
    const duracaoAtualMin = duracaoDoBloco(
      atual.starts_at as string,
      atual.ends_at as string | null,
      Number(tipo.duration_minutes),
    );
    // A escolha da tela vence o que o bloco tinha; ausente, o bloco é a régua.
    const duracaoDoBlocoMin = input.duration_minutes ?? duracaoAtualMin;
    const novoFim = new Date(novoInicio.getTime() + duracaoDoBlocoMin * 60_000);

    // ⚠️ O PRÓPRIO COMPROMISSO OCUPA O HORÁRIO DELE. Remarcar para o mesmo
    // instante, com o mesmo comprimento, é no-op — sem esta guarda ele se veria …
    const mesmoHorario = new Date(atual.starts_at as string).getTime() === novoInicio.getTime();
    const mesmaDuracao = duracaoDoBlocoMin === duracaoAtualMin;
    if (!mesmoHorario || !mesmaDuracao) {
      // REMARCAR segue a mesma assimetria de marcar (`exigeHorarioLivre`):
      if (atual.service_occurrence_id) {
        await atualizarFontesDoServico(ctx.actor.type === "user" ? createAdminClient() : supabase, ctx.organization_id, tipo.id, atual.owner_user_id as string | null);
        if (input.starts_at) mudanca.starts_at = novoInicio.toISOString();
      } else {
      const consulta = await exigeHorarioLivre(supabase, ctx, {
        eventTypeId: tipo.id,
        donoId: atual.owner_user_id as string,
        inicio: novoInicio,
        fim: novoFim,
        // A grade confere o tamanho do bloco que ESTE compromisso passa a ter —
        // a duração nova, quando veio; senão, a que ele já tinha.
        duracaoMin: duracaoDoBlocoMin,
        ignorarAgendamentoId: atual.id as string,
      });
      // O INÍCIO só é reescrito quando o pedido trouxe início: mudar só o tempo
      // não é remarcação.
      if (input.starts_at) {
        mudanca.starts_at = novoInicio.toISOString();
        mudanca.time_zone = consulta.fusoDaRegra;
      }
      mudanca.ends_at = novoFim.toISOString();
      }
      if (input.starts_at) transicao = "rescheduled";
    }
  }

  if (input.status && input.status !== atual.status) {
    // ⚠️ DESFECHO É SOBRE O PASSADO. `completed` e `no_show` respondem "o que
    // aconteceu?", e num compromisso que ainda não começou não aconteceu nada.
    if (
      (input.status === "completed" || input.status === "no_show") &&
      new Date(atual.starts_at as string).getTime() > Date.now()
    ) {
      throw new ApiError(
        422,
        "agenda_ainda_nao_aconteceu",
        undefined,
        ctx.requestId,
        "This appointment hasn't started yet — you can't record whether the person showed up or not. If they let you know they're not coming, cancel it instead of marking a no-show.",
      );
    }
    mudanca.status = input.status;
    // Remarcar vence: se vieram os dois, a notícia da timeline é a remarcação.
    transicao = transicao ?? input.status;
  }

  if (Object.keys(mudanca).length === 0) return { id: atual.id, inalterado: true };

  const salvo = await alteraComRevisao(supabase,ctx,input.id,input.revision ?? Number(atual.revision),mudanca);

  if (transicao) {
    await fecharOLaco(supabase, ctx, {
      appointmentId: atual.id as string,
      contactId: (atual.contact_id as string | null) ?? null,
      atividade: atividadeDaTransicao(atual.status as SituacaoAnterior, transicao),
      gatilho: gatilhoDaTransicao(atual.status as SituacaoAnterior, transicao),
      transicao,
      fusoDoCompromisso: String(salvo.time_zone),
      nomeDoTipo: await nomeDoTipoDoCompromisso(supabase, ctx, atual.event_type_id as string | null),
      outcome: {revision:salvo.revision,source_kind:salvo.outcome_source_kind,message_id:salvo.outcome_message_id,recorded_at:salvo.outcome_recorded_at},
    });

    void audit({action: transicao === "rescheduled" ? "agenda.appointment_rescheduled" : transicao === "completed" || transicao === "no_show" ? "agenda.appointment_outcome_recorded" : "agenda.appointment_updated",
      actorUserId:ctx.actor.type === "user" ? ctx.actor.id : null,organizationId:ctx.organization_id,
      resourceType:"calendar_appointment",resourceId:input.id,requestId:ctx.requestId,
      metadata:{status:salvo.status,revision:salvo.revision,outcome_source_kind:salvo.outcome_source_kind,outcome_message_id:salvo.outcome_message_id}});

  }

  // A vaga segurada da lista de espera pode ser confirmada por qualquer porta da
  // agenda (tela, `crm_confirm_appointment`): a inscrição fecha aqui, numa só.
  if (String(salvo.status ?? "") === "confirmed" && String(atual.status) !== "confirmed") {
    await fecharEncaixeConfirmado({ organizationId: ctx.organization_id, appointmentId: input.id });
  }

  if (!transicao) void audit({action:"agenda.appointment_updated",actorUserId:ctx.actor.type==="user"?ctx.actor.id:null,
    organizationId:ctx.organization_id,resourceType:"calendar_appointment",resourceId:input.id,requestId:ctx.requestId,
    metadata:{revision:salvo.revision,confirmation_next_at:salvo.confirmation_next_at}});
  return salvo as Record<string, unknown>;
}

/**
 * Cancela de verdade (status), não apaga a linha: o histórico do que foi marcado
 * e desmarcado é o que deixa o Radar distinguir lead que desistiu de lead que …
 */
export async function cancelarAgendamentoHandler(
  supabase: SB,
  ctx: HandlerCtx,
  input: CancelarInput,
): Promise<Record<string, unknown>> {
  const atual = await exigeAgendamento(supabase, ctx, input.id, [
    "id",
    "revision",
    // `owner_user_id` entrou com a opção "agenda dos colegas" (migration 0343,
    // issue #978): é a coluna que a recusa lê.
    "owner_user_id",
    "contact_id",
    "event_type_id",
    "status",
    "time_zone",
  ]);

  await exigeDonoDoCompromisso(supabase, ctx, atual);

  // Idempotente: cancelar o que já está cancelado devolve o estado, não erro —
  // quem chamou queria o compromisso desmarcado, e ele está.
  if (input.revision !== undefined && input.revision !== Number(atual.revision)) throw new ApiError(409,"conflict",undefined,ctx.requestId,"The appointment changed. Reload before confirming.");
  if (atual.status === "cancelled") {
    return { id: atual.id, status: "cancelled", ja_estava: true };
  }

  const salvo = await alteraComRevisao(supabase,ctx,input.id,input.revision ?? Number(atual.revision),{
    status:"cancelled",cancellation_reason:input.reason,
  });

  await fecharOLaco(supabase, ctx, {
    appointmentId: atual.id as string,
    contactId: (atual.contact_id as string | null) ?? null,
    atividade: atividadeDaTransicao(atual.status as SituacaoAnterior, "cancelled"),
    gatilho: gatilhoDaTransicao(atual.status as SituacaoAnterior, "cancelled"),
    transicao: "cancelled",
    fusoDoCompromisso: atual.time_zone as string,
    nomeDoTipo: await nomeDoTipoDoCompromisso(supabase, ctx, atual.event_type_id as string | null),
  });

  void audit({
    action: "agenda.appointment_cancelled",
    actorUserId: ctx.actor.type === "user" ? ctx.actor.id : null,
    organizationId: ctx.organization_id,
    resourceType: "calendar_appointment",
    resourceId: atual.id as string,
    requestId: ctx.requestId,
    metadata: { reason: input.reason },
  });

  // A vaga abriu: com o módulo de lista de espera ligado, ela passa adiante agora,
  // e não numa varredura minutos depois. `aposVagaLiberada` não lança.
  await aposVagaLiberada({
    organizationId: ctx.organization_id,
    appointmentId: atual.id as string,
    agora: new Date(),
  });

  return salvo as Record<string, unknown>;
}

/** O compromisso, ou 404 — sempre com o filtro de organização. */
/** O NOME DO TIPO DE ATENDIMENTO — lido da linha, nunca digitado aqui. */
async function nomeDoTipoDoCompromisso(
  supabase: SB,
  ctx: HandlerCtx,
  eventTypeId: string | null,
): Promise<string> {
  if (!eventTypeId) return NOME_GENERICO_DO_TIPO;
  const { data } = await supabase
    .from("calendar_event_types")
    .select("name")
    .eq("organization_id", ctx.organization_id)
    .eq("id", eventTypeId)
    .maybeSingle();
  const nome = (data as { name?: string | null } | null)?.name;
  // O tipo apagado depois do compromisso é o único caminho até aqui. Falhar a
  // leitura NÃO pode desfazer um cancelamento já gravado.
  return nome?.trim() ? nome : NOME_GENERICO_DO_TIPO;
}

async function exigeAgendamento(
  supabase: SB,
  ctx: HandlerCtx,
  id: string,
  colunas: string[],
): Promise<Record<string, unknown>> {
  const { data, error } = await supabase
    .from("calendar_appointments")
    .select([...new Set([...colunas, "service_occurrence_id", "service_block"])].join(", "))
    .eq("organization_id", ctx.organization_id)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new ApiError(500, "internal_error", undefined, ctx.requestId, error.message);
  if (!data) {
    throw new ApiError(404, "not_found", undefined, ctx.requestId, "Appointment not found.");
  }
  const row = data as unknown as Record<string, unknown>;
  if (row.service_block) throw new ApiError(403, "forbidden", undefined, ctx.requestId, "Manage this block in Calendar Settings, with its scope stated explicitly.");
  return row;
}

/** Quem pode marcar FORA da grade de horários. */
export function podeMarcarForaDaGrade(actor: Actor): boolean {
  return actor.type === "user";
}

/**
 * QUANTO DURA O BLOCO QUE JÁ EXISTE, em minutos — o comprimento que a
 * remarcação carrega junto (issue #3709).
 */
function duracaoDoBloco(inicioISO: string, fimISO: string | null, padraoMin: number): number {
  if (!fimISO) return padraoMin;
  const minutos = Math.round((new Date(fimISO).getTime() - new Date(inicioISO).getTime()) / 60_000);
  return duracaoEscolhidaValida(minutos) ? minutos : padraoMin;
}

/** O horário pedido pode ser marcado por QUEM está pedindo? */
async function exigeHorarioLivre(
  supabase: SB,
  ctx: HandlerCtx,
  args: {
    eventTypeId: string;
    donoId: string;
    inicio: Date;
    fim: Date;
    /**
     * O comprimento que este pedido exige livre, em minutos — o mesmo de
     * `fim - inicio`, quando quem chama quer a grade calculada para ele.
     */
    duracaoMin?: number;
    /** O compromisso sendo remarcado: ocupa o horário de ONDE SAI, não o de DESTINO. */
    ignorarAgendamentoId?: string;
  },
): Promise<{ fusoDaRegra: string }> {
  const consulta = await horariosLivresDaOrg(supabase, ctx.organization_id, {
    eventTypeId: args.eventTypeId,
    ownerUserId: args.donoId,
    de: args.inicio,
    ate: args.fim,
    agora: new Date(),
    ignorarAgendamentoId: args.ignorarAgendamentoId,
    duracaoMin: args.duracaoMin ?? null,
  });

  if (!consulta.ok) {
    const { status, code } = CODIGO_DA_RECUSA[consulta.codigo];
    throw new ApiError(status, code, undefined, ctx.requestId, consulta.motivoParaOperador);
  }
  if (!consulta.publicouHorarios) {
    throw new ApiError(
      422,
      "agenda_fora_da_jornada",
      undefined,
      ctx.requestId,
      "This team member hasn't published business hours yet.",
    );
  }

  const foraDaGrade = podeMarcarForaDaGrade(ctx.actor);
  if (foraDaGrade) {
    await exigeSemSobreposicao(supabase, ctx, args);
  } else if (!consulta.slots.some((s) => s.inicio.getTime() === args.inicio.getTime())) {
    throw new ApiError(
      422,
      "agenda_horario_indisponivel",
      undefined,
      ctx.requestId,
      "This time isn't available. Check the open times and choose another one.",
    );
  }
  return { fusoDaRegra: consulta.fusoDaRegra };
}

/**
 * O encaixe não cruza a OCUPAÇÃO REAL do dono — a metade da grade que vale para
 * todo mundo.
 */
async function exigeSemSobreposicao(
  supabase: SB,
  ctx: HandlerCtx,
  args: { donoId: string; inicio: Date; fim: Date; ignorarAgendamentoId?: string },
): Promise<void> {
  const oQueOcupa = await coletaOQueOcupa(supabase, ctx.organization_id, {
    donoId: args.donoId,
    de: args.inicio,
    ate: args.fim,
    ignorarAgendamentoId: args.ignorarAgendamentoId,
  });
  if (!oQueOcupa.ok) {
    throw new ApiError(500, "internal_error", undefined, ctx.requestId, "Couldn't check the calendar.");
  }
  const pedido = { inicio: args.inicio.getTime(), fim: args.fim.getTime() };
  const cruza = oQueOcupa.ocupados.some((o) => colide(o.inicio.getTime(), o.fim.getTime(), pedido));
  if (cruza) {
    throw new ApiError(
      422,
      "agenda_horario_indisponivel",
      undefined,
      ctx.requestId,
      "This time is already taken on the agent's calendar — by another appointment or by Google Calendar.",
    );
  }
}

/** `Actor` → o vocabulário de `calendar_appointments.created_by_kind`. */
function autorParaCriacao(actor: Actor): string {
  if (actor.type === "user") return "user";
  if (actor.type === "api_token") return "system";
  return "ai";
}

/** Vínculo e atividade no mesmo fluxo da mutação. */
async function fecharOLaco(
  supabase: SB,
  ctx: HandlerCtx,
  args: {
    appointmentId: string;
    contactId: string | null;
    atividade: string | null;
    /** Gatilho de automação, ou `null` quando a transição não é notícia para uma regra. */
    gatilho: string | null;
    transicao: Transicao;
    fusoDoCompromisso: string;
    nomeDoTipo: string;
    outcome?: Record<string,unknown>;
  },
): Promise<void> {
  // Pendência Google é derivada da revisão publicável; não emite evento sem consumer.

  // O gatilho de automação, ANTES de qualquer early-return. Ele não depende de
  // haver negócio aberto:
  const leadId = args.contactId ? await leadAtivoDoContato(supabase, ctx, args.contactId) : null;

  if (args.gatilho) {
    // As linhas que o corpo do aviso carrega (#1612): o horário, a situação, o
    // local e o tipo.
    const compromisso = await compromissoParaOAviso(supabase, ctx, args.appointmentId);
    const tipo = compromisso?.event_type_id
      ? await tipoDoCompromisso(supabase, ctx, compromisso.event_type_id)
      : null;
    const leadIds = await leadIdsDoCompromisso(supabase, ctx, args.appointmentId, leadId);

    const { error } = await supabase.rpc("emit_event", {
      p_organization_id: ctx.organization_id,
      p_event_type: args.gatilho,
      p_entity_kind: ENTIDADE_DO_AGENDAMENTO,
      p_entity_id: args.appointmentId,
      p_payload: payloadDoAviso({
        appointmentId: args.appointmentId,
        contactId: args.contactId,
        transicao: args.transicao,
        fuso: args.fusoDoCompromisso,
        nomeDoTipo: args.nomeDoTipo,
        compromisso,
        tipo,
        leadIds,
        // Quem fez ESTA mudança — a mesma régua da coluna `created_by_kind`.
        autor: autorParaCriacao(ctx.actor),
      }),
      // `request_id` sem o prefixo `rule:` de propósito: ele correlaciona com o
      // audit log e NÃO aciona o anti-loop do motor, que só barra o que uma …
      p_metadata: { request_id: ctx.requestId },
    });
    if (error) {
      logger.error("[agenda] gatilho de automação não foi emitido", {
        appointment_id: args.appointmentId,
        organization_id: ctx.organization_id,
        gatilho: args.gatilho,
        error: error.message,
      });
    }
  }

  // ⚠️ ANTES do early-return de `!args.atividade`. Confirmar um agendamento
  // pendente é `atividade:
  if (leadId) {
    await moverLeadParaEtapaDeAgendamento(supabase, {
      organizationId: ctx.organization_id,
      leadId,
      transicao: args.transicao,
    }).catch((err) => {
      logger.error("[agenda] mirror de estágio falhou", {
        lead_id: leadId,
        organization_id: ctx.organization_id,
        transicao: args.transicao,
        error: err instanceof Error ? err.message : String(err),
      });
    });
  }

  if (!args.atividade) return;

  if (!leadId) {
    if (args.contactId) {
      await registraFalhaDeAtividade(supabase, {
        organizationId: ctx.organization_id,
        // Sem negócio não há âncora; o contato é o que se sabe, e vai no lugar
        // do id para o alerta não sair mudo sobre QUEM ficou sem rastro.
        leadId: args.contactId,
        tipo: args.atividade,
        origem: "calendar (no open deal to anchor it)",
        erro: undefined,
      });
    }
    return;
  }

  await supabase.from("crm_lead_links").insert({
    organization_id: ctx.organization_id,
    lead_id: leadId,
    target_kind: ALVO_DE_VINCULO_DO_AGENDAMENTO,
    target_id: args.appointmentId,
    link_kind: VINCULO_DE_AGENDAMENTO,
    created_by_user_id: ctx.actor.type === "user" ? ctx.actor.id : null,
  });

  await emitLeadActivity(supabase, {
    organizationId: ctx.organization_id,
    leadId,
    contactId: args.contactId,
    type: args.atividade as never,
    sourceModule: "agenda",
    sourceId: args.appointmentId,
    actor: ctx.actor,
    reason: `${args.nomeDoTipo} — ${args.atividade}`,
    payload: args.outcome ? {outcome:args.outcome} : {},
    // ⚠️ `sync` não existe no CHECK de `actor_kind`; `autorParaTimeline` mapeia.
    actorKind: autorParaTimeline(ctx.actor.type),
  } as never);
}

/**
 * O recorte da linha que o corpo do aviso carrega (#1612) — lido DEPOIS da
 * gravação, com o filtro de organização do resto do handler.
 */
 async function compromissoParaOAviso(
   supabase: SB,
   ctx: HandlerCtx,
   appointmentId: string,
 ): Promise<RecorteDoCompromisso | null> {
   const { data } = await supabase
     .from("calendar_appointments")
     .select("starts_at, ends_at, status, location_kind, event_type_id")
     .eq("organization_id", ctx.organization_id)
     .eq("id", appointmentId)
     .maybeSingle();
   return (data as RecorteDoCompromisso | null) ?? null;
 }

 /** O TIPO de atendimento — `slug` e `name` de `calendar_event_types`. */
 async function tipoDoCompromisso(
   supabase: SB,
   ctx: HandlerCtx,
   eventTypeId: unknown,
 ): Promise<TipoDoAtendimento | null> {
   if (typeof eventTypeId !== "string" || !eventTypeId) return null;
   const { data } = await supabase
     .from("calendar_event_types")
     .select("slug, name")
     .eq("organization_id", ctx.organization_id)
     .eq("id", eventTypeId)
     .maybeSingle();
   return (data as TipoDoAtendimento | null) ?? null;
 }

 /** Os negócios do compromisso, em `lead_ids` (#1612). */
 async function leadIdsDoCompromisso(
   supabase: SB,
   ctx: HandlerCtx,
   appointmentId: string,
   leadAtivo: string | null,
 ): Promise<string[]> {
   const { data } = await supabase
     .from("crm_lead_links")
     .select("lead_id")
     .eq("organization_id", ctx.organization_id)
     .eq("target_kind", ALVO_DE_VINCULO_DO_AGENDAMENTO)
     .eq("target_id", appointmentId);

   const vinculados = (Array.isArray(data) ? data : [])
     .map((linha) => (linha as { lead_id?: unknown }).lead_id)
     .filter((id): id is string => typeof id === "string" && !!id);
   const todos = leadAtivo ? [...vinculados, leadAtivo] : vinculados;
   // Sem duplicata: o vínculo e o ativo costumam ser o MESMO negócio, e uma
   // lista com o id duas vezes faz o receptor somar dois sistemas do mesmo lead.
   return todos.filter((id, i) => todos.indexOf(id) === i);
 }

 /** O negócio ativo do contato — pela MESMA régua do resto do produto. */
async function leadAtivoDoContato(
  supabase: SB,
  ctx: HandlerCtx,
  contactId: string,
): Promise<string | null> {
  const [{ data: candidatos }, { data: padrao }] = await Promise.all([
    supabase
      .from("crm_leads")
      .select("id, organization_id, pipeline_id, status, last_activity_at, created_at")
      .eq("organization_id", ctx.organization_id)
      .eq("contact_id", contactId),
    supabase
      .from("crm_pipelines")
      .select("id")
      .eq("organization_id", ctx.organization_id)
      .eq("is_default", true)
      .eq("is_archived", false)
      .maybeSingle(),
  ]);

  const rota = resolveActiveLeadForContact((candidatos ?? []) as LeadCandidate[], {
    defaultPipelineId: (padrao as { id: string } | null)?.id ?? null,
  });
  return rota.routed ? rota.leadId : null;
}

async function alteraComRevisao(supabase:SB,ctx:HandlerCtx,id:string,revision:number,patch:Record<string,unknown>):Promise<Record<string,unknown>> {
  await guardServiceEffect();
  const execution = execucaoDoServico();
  const {data,error}=await supabase.rpc("fn_appointment_change",{p_org:ctx.organization_id,p_id:id,p_revision:revision,p_patch:{...patch,...(execution ? {_service_execution:execution} : {})}});
  // Preserve upstream PT409 and the backward-compatible 40001 conflict mapping.
  const conflito=error?.code === "PT409" || error?.code === "40001";
  if(error) throw new ApiError(conflito ? 409 : error.code === "42501" ? 403 : error.code === "P0002" ? 404 : 422,
    conflito ? "conflict" : error.code === "42501" ? "forbidden" : error.code === "P0002" ? "not_found" : "validation_failed",undefined,ctx.requestId,
    conflito ? "This appointment changed. Refresh the details before confirming again." : error.message.includes("service_human_confirmation_required") ? "Confirmation of this service depends on the team. The booking keeps waiting." : "Couldn't change this appointment. Check the attendance, the time and the linked message.");
  const row = data as Record<string,unknown>;
  return row.service_occurrence_id ? reciboDoServico(row) : row;
}
