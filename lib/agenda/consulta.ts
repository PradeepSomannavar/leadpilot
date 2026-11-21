import { googleRpc } from "./google/sync-store";
import { consultarServico, lerServico, type DisponibilidadeDoServico } from "./servicos/consulta";
import { lerCorposDoLembrete } from "./lembretes";
/** OS HORÁRIOS LIVRES DE UMA ORGANIZAÇÃO — a coleta, num lugar só. */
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

/** Teto de dias por consulta: uma varredura de ano inteiro é erro de chamada, não pedido. */
export const MAXIMO_DE_DIAS = 62;

export type CodigoDeRecusaDaConsulta =
  | "tipo_desconhecido"
  | "tipo_desativado"
  | "sem_responsavel"
  | "jornada_mal_configurada"
  | "erro_interno";

export interface ParametrosDaConsulta {
  /** O tipo, por id OU por slug — exatamente um dos dois. */
  eventTypeId?: string | null;
  eventTypeSlug?: string | null;
  /** Ausente = o responsável padrão do tipo. */
  ownerUserId?: string | null;
  de: Date;
  ate: Date;
  /**
   * A duração escolhida para ESTE atendimento, em minutos — ausente, a do tipo
   * (issue #3709).
   */
  duracaoMin?: number | null;
  /** INJETADO, como em `horariosLivres`. Relógio lido aqui dentro é o defeito que `janela-do-canal.ts` documenta. */
  agora: Date;
  /** Um agendamento que NÃO conta como ocupação — o que está sendo REMARCADO. */
  ignorarAgendamentoId?: string;
}

export type ResultadoDaConsulta =
  | {
      ok: true;
      slots: Slot[];
      fusoDaRegra: string;
      /** DECISÃO 1.1: "não publiquei" e "não tenho vaga" não podem chegar como a mesma lista vazia. */
      publicouHorarios: boolean;
      /** DECISÃO 20.2: o fuso veio do default, ninguém escolheu — e a IA oferece horário com ele. */
      fusoSuposto: boolean;
      fontesDefasadas: SituacaoDaConexao[];
      /** NENHUMA conexão viva jamais sincronizou. */
      agendaExternaNuncaLida: boolean;
      /** Cobertura incompleta para o trecho futuro consultado; o passado não oferece horários. */
      googleCoberturaParcial: boolean;
      servico?: { event_type_id: string; booking_mode: string; revision: number; availability: DisponibilidadeDoServico[] };
    }
  | {
      ok: false;
      codigo: CodigoDeRecusaDaConsulta;
      /** Nomeia campo e pessoa. Plateia: quem configura. */
      motivoParaOperador: string;
      /** Sem nome de campo, e diz o que fazer. Plateia: o modelo, e por tabela o cliente. */
      motivoParaCliente: string;
    };

/**
 * Um dia em milissegundos — a margem de cada lado com que os dias locais são
 * visitados, a MESMA de `horarios-livres.ts` (lá `naoAntesDe - DIA` … …
 */
const DIA = 86_400_000;

/**
 * O intervalo antes/depois do atendimento é regra de OFERTA — quem o aplica é o
 * motor, inflando cada candidato (`horarios-livres.ts`).
 */
const MINUTO = 60_000;

const NAO_OFERECA =
  "Don't offer times and don't say there are no openings — let them know someone from the team will confirm the time.";

export async function horariosLivresDaOrg(
  supabase: SupabaseClient,
  organizationId: string,
  params: ParametrosDaConsulta,
): Promise<ResultadoDaConsulta> {
  const { data: tipo, error: erroTipo } = await supabase
    .from("calendar_event_types")
    .select(
      "id, name, is_active, duration_minutes, buffer_before_minutes, buffer_after_minutes, minimum_notice_minutes, slot_interval_minutes, booking_window_days, default_owner_user_id, service_enabled",
    )
    .eq("organization_id", organizationId)
    .eq(params.eventTypeSlug ? "slug" : "id", params.eventTypeSlug ?? params.eventTypeId ?? "")
    .maybeSingle();

  if (erroTipo) {
    return {
      ok: false,
      codigo: "erro_interno",
      motivoParaOperador: erroTipo.message,
      motivoParaCliente: `Couldn't check the calendar right now. ${NAO_OFERECA}`,
    };
  }
  if (!tipo) {
    return {
      ok: false,
      codigo: "tipo_desconhecido",
      motivoParaOperador: "Appointment type not found.",
      // Devolve o que foi pedido: sem isso o modelo não sabe QUAL nome errou, e
      // a recusa que não ensina faz ele tentar de novo igual.
      motivoParaCliente:
        `There's no service called "${params.eventTypeSlug ?? params.eventTypeId ?? ""}". Ask the person what type of service they want and use one of the types the organization offers.`,
    };
  }
  if (!tipo.is_active) {
    return {
      ok: false,
      codigo: "tipo_desativado",
      motivoParaOperador: `"${tipo.name}" is turned off.`,
      motivoParaCliente: `"${tipo.name}" isn't being booked at the moment. ${NAO_OFERECA}`,
    };
  }

  if (tipo.service_enabled) {
    try {
      // ⚠️ `params.duracaoMin` NÃO entra aqui de propósito: num serviço o
      // comprimento é da agenda publicada (`calendar_service_schedule`), e a …
      const service = await lerServico(supabase, organizationId, tipo.id);
      if (!service) throw new Error("Service not found.");
      const result = await consultarServico(supabase, organizationId, service, { de: params.de, ate: params.ate, agora: params.agora, ownerUserId: params.ownerUserId });
      const unverified = result.availability.some((row) => row.reason === "availability_unverified" || row.reason === "publication_unavailable");
      return { ok: true, slots: result.availability.filter((row) => row.available && row.ends_at)
        .map((row) => ({ inicio: new Date(row.starts_at), fim: new Date(row.ends_at!) })),
        fusoDaRegra: service.service_timezone, publicouHorarios: service.schedule.length > 0, fusoSuposto: false,
        fontesDefasadas: [], agendaExternaNuncaLida: unverified, googleCoberturaParcial: unverified,
        servico: { event_type_id: tipo.id, booking_mode: service.booking_mode, revision: service.service_revision, availability: result.availability } };
    } catch (error) {
      return { ok: false, codigo: "erro_interno", motivoParaOperador: error instanceof Error ? error.message : "Couldn't look up the service.",
        motivoParaCliente: `Couldn't check this service's times right now. ${NAO_OFERECA}` };
    }
  }

  const donoId = params.ownerUserId ?? tipo.default_owner_user_id;
  if (!donoId) {
    // Sem dono não há jornada, e sem jornada não há horário. Lista vazia aqui
    // faria a tela dizer "nenhum horário disponível" para uma configuração …
    return {
      ok: false,
      codigo: "sem_responsavel",
      motivoParaOperador: `"${tipo.name}" has no one responsible set, and without someone responsible there's no calendar to check.`,
      motivoParaCliente: `There's no one responsible set for "${tipo.name}" yet. ${NAO_OFERECA}`,
    };
  }

  const { data: disponibilidade, error: erroDisp } = await supabase
    .from("attendant_availability")
    .select("schedule")
    .eq("organization_id", organizationId)
    .eq("user_id", donoId)
    .maybeSingle();
  if (erroDisp) {
    return {
      ok: false,
      codigo: "erro_interno",
      motivoParaOperador: erroDisp.message,
      motivoParaCliente: `Couldn't check the calendar right now. ${NAO_OFERECA}`,
    };
  }

  const leitura = lerJornadaDoBanco(disponibilidade?.schedule);
  if (!leitura.ok) {
    // Falha fechada na AÇÃO, aberta na INFORMAÇÃO: schedule corrompido não pode
    // virar lista vazia, senão o dono conclui que está sem vaga e essa conclusão …
    return {
      ok: false,
      codigo: "jornada_mal_configurada",
      // `leitura.motivoParaOperador` já vem como fragmento pensado para
      // encaixar aqui ("ainda não foi configurada.
      motivoParaOperador: `This person's availability ${leitura.motivoParaOperador}`,
      motivoParaCliente: `${leitura.motivoParaCliente} ${NAO_OFERECA}`,
    };
  }

  // ⚠️ As exceções de data são a MESMA régua de `horariosLivres`: coluna `date`
  // no Postgres, sem fuso — o dia LOCAL DA REGRA (`leitura.jornada.timezone`) …
  const fusoDaRegra = leitura.jornada.timezone;
  const primeiroDiaDaRegra = diaLocalISO(new Date(params.de.getTime() - DIA), fusoDaRegra);
  const ultimoDiaDaRegra = diaLocalISO(new Date(params.ate.getTime() + DIA), fusoDaRegra);

  const [{ data: excecoesRaw, error: erroExc }, oQueOcupa] = await Promise.all([
    supabase
      .from("calendar_availability_exceptions")
      .select("exception_date, is_unavailable, start_minute, end_minute")
      .eq("organization_id", organizationId)
      .eq("user_id", donoId)
      .gte("exception_date", primeiroDiaDaRegra)
      .lte("exception_date", ultimoDiaDaRegra),
    coletaOQueOcupa(supabase, organizationId, {
      donoId,
      de: new Date(params.de.getTime() - Number(tipo.buffer_before_minutes ?? 0) * MINUTO),
      ate: new Date(params.ate.getTime() + Number(tipo.buffer_after_minutes ?? 0) * MINUTO),
      // Remarcar: o compromisso de saída não é ocupação do destino (#1084). A
      // janela alargada acima é justamente o que o fazia parecer um vizinho.
      ignorarAgendamentoId: params.ignorarAgendamentoId,
    }),
  ]);

  if (erroExc) {
    return {
      ok: false,
      codigo: "erro_interno",
      motivoParaOperador: erroExc.message,
      motivoParaCliente: `Couldn't check the calendar right now. ${NAO_OFERECA}`,
    };
  }
  if (!oQueOcupa.ok) {
    return {
      ok: false,
      codigo: "erro_interno",
      motivoParaOperador: oQueOcupa.erro,
      motivoParaCliente: `Couldn't check the calendar right now. ${NAO_OFERECA}`,
    };
  }
  const { ocupados, fontesDefasadas } = oQueOcupa;

  // A situação das conexões do dono, para distinguir "não tem Google" de "tem
  // Google que nunca foi lido". Sem `.select` de erro:
  const { data: conexoesRaw } = await supabase.rpc("fn_agenda_conexoes_google_do_dono", {
    p_org: organizationId,
    p_owner: donoId,
  });

  const excecoes: ExcecaoDeData[] = (excecoesRaw ?? []).map((linha) => ({
    // ⚠️ `exception_date` é `date` no Postgres e chega como "YYYY-MM-DD" pelo
    // PostgREST.
    data: String(linha.exception_date).slice(0, 10),
    indisponivel: linha.is_unavailable,
    inicioMinuto: linha.start_minute,
    fimMinuto: linha.end_minute,
  }));

  const slots = horariosLivres({
    jornada: leitura.jornada,
    excecoes,
    ocupados,
    tipo: {
      duracaoMin: tipo.duration_minutes,
      bufferAntesMin: tipo.buffer_before_minutes,
      bufferDepoisMin: tipo.buffer_after_minutes,
      avisoMinimoMin: tipo.minimum_notice_minutes,
      intervaloMin: tipo.slot_interval_minutes,
      janelaDias: tipo.booking_window_days,
    },
    // A escolha da tela entra no MOTOR, e não só no INSERT: é o comprimento do
    // slot que decide se um horário está livre (issue #3709).
    duracaoMin: params.duracaoMin ?? null,
    de: params.de,
    ate: params.ate,
    agora: params.agora,
  });

  // A grade semanal inclui dias passados no começo do recorte, mas a cobertura
  // do Google começa em torno de agora.
  const inicioDaCobertura = Math.max(params.de.getTime(), params.agora.getTime());
  let googleCoberturaParcial = params.ate.getTime() > inicioDaCobertura;
  if (googleCoberturaParcial) {
    try {
      googleCoberturaParcial = Boolean(await googleRpc(supabase, "fn_google_coverage", {
        p_org: organizationId,
        p_owner: donoId,
        p_start: new Date(inicioDaCobertura).toISOString(),
        p_end: params.ate.toISOString(),
      }));
    } catch { /* leitura incerta não afirma cobertura */ }
  }
  return {
    ok: true,
    googleCoberturaParcial,
    slots,
    fusoDaRegra: leitura.jornada.timezone,
    publicouHorarios: leitura.publicouHorarios,
    fusoSuposto: leitura.fusoSuposto,
    fontesDefasadas,
    agendaExternaNuncaLida: agendaExternaNuncaLida(conexoesRaw ?? []),
  };
}


/** Uma linha de `fn_agenda_ocupacao_google_do_dono` — as cinco colunas que a função declara, e só elas. */
interface LinhaDaOcupacaoDoGoogle {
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
  /**
   * Um compromisso que NÃO conta: o que está sendo remarcado. Ele ocupa o
   * horário de onde está saindo, e sem isto se veria como conflito ao ser movido …
   */
  ignorarAgendamentoId?: string;
}

/** O QUE OCUPA a agenda de um dono numa janela — a coleta, num lugar só. */
export async function coletaOQueOcupa(
  supabase: SupabaseClient,
  organizationId: string,
  params: ParametrosDaOcupacao,
): Promise<({ ok: true } & OQueOcupa) | { ok: false; erro: string }> {
  let agendamentos = supabase
    .from("calendar_appointments")
    .select("starts_at, ends_at, status")
    .eq("organization_id", organizationId)
    .eq("owner_user_id", params.donoId)
    .lt("starts_at", params.ate.toISOString())
    .gt("ends_at", params.de.toISOString());
  if (params.ignorarAgendamentoId) agendamentos = agendamentos.neq("id", params.ignorarAgendamentoId);

  const [{ data: agendaRaw, error: erroAg }, { data: externosRaw, error: erroExt }] = await Promise.all([
    agendamentos,
    // `calendar_external_events` NÃO tem `user_id`: o dono vem por
    // `connection_id → calendar_connections.user_id`, e a situação da conexão …
    supabase.rpc("fn_agenda_ocupacao_google_do_dono", {
      p_org: organizationId,
      p_owner: params.donoId,
      p_de: params.de.toISOString(),
      p_ate: params.ate.toISOString(),
    }),
  ]);

  const erro = erroAg ?? erroExt;
  if (erro) return { ok: false, erro: erro.message };

  return {
    ok: true,
    ...ocupadosDoDono(
      (agendaRaw ?? []) as LinhaDeAgendamento[],
      ((externosRaw ?? []) as LinhaDaOcupacaoDoGoogle[]).map(
        (linha) =>
          ({
            starts_at: linha.starts_at,
            ends_at: linha.ends_at,
            transparency: linha.transparency,
            status: linha.status,
            situacaoDaConexao: linha.connection_status ?? "error",
          }) satisfies LinhaDeEventoExterno,
      ),
    ),
  };
}


// A LISTAGEM — "o que este cliente tem marcado?" e "como está o dia da equipe?"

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
  /** O TIPO DE ATENDIMENTO de que o compromisso nasceu (`calendar_event_types`). */
  tipo?: { id: string; slug: string; nome: string } | null;
  /**
   * COMO e ONDE se atende — o mesmo par `location_kind`/`location_details` que
   * `lib/agenda/locais.ts` rotula na tela.
   */
  local?: { tipo: string | null; descricao: string | null };
  /**
   * Negócios do funil vinculados a este compromisso (`crm_lead_links`,
   * `target_kind='appointment'` — DECISÃO 6: não há `lead_id` na linha).
   */
  leadIds?: string[];
  /** Pessoas da equipe convidadas além do responsável (#4006). */
  convidadosDaEquipe?: string[];
  servico?: { occurrence_id: string; participant_name: string | null; booking_mode: string; capacity_limit: number | null; google_publication: string; pessoas: number };
}

export interface ParametrosDaLista {
  somenteColetivas?: boolean;
  contactId?: string | null;
  /** Resolvido por `crm_lead_links` — ver o aviso acima. */
  leadId?: string | null;
  /** `YYYY-MM-DD`; filtra o dia inteiro. */
  dia?: string | null;
  /** Recorte por PERÍODO, em instantes ISO. É o que a grade da tela usa: */
  de?: string | null;
  ate?: string | null;
  ownerUserId?: string | null;
  situacao?: SituacaoDoAgendamento | null;
  /**
   * Cursor opaco devolvido em `proximo` — retoma DEPOIS do último item da
   * página anterior, pelo par `(starts_at, id)`. Um UUID não bastaria:
   */
  depoisDe?: string | null;
  /**
   * Traz `leadIds`. Custa uma consulta extra por página, então só quem publica
   * o vínculo liga isto — a grade da tela continua sem pagar por ele.
   */
  comLeadIds?: boolean;
  limite: number;
}

export type ResultadoDaLista =
  | {
      ok: true;
      agendamentos: AgendamentoListado[];
      /**
       * Cursor para a PRÓXIMA página — `null` quando não sobrou nada além do
       * `limite`.
       */
      proximo?: string | null;
    }
  | {
      ok: false;
      // `alvo_nao_e_lead`: o id veio no parâmetro `lead_id` e não é um negócio
      // do funil — quase sempre um id de CONTATO, que é o que o contexto do …
      codigo: "erro_interno" | "sem_alvo" | "alvo_nao_e_lead" | "janela_invalida" | "cursor_invalido";
      motivoParaOperador: string;
      motivoParaCliente: string;
    };

/**
 * O embed do PostgREST vem objeto ou array conforme o gerador de tipos; aceite
 * os dois. A DECISÃO de como a pessoa se chama não mora aqui:
 */
function contatoDoEmbed(
  c: ContatoNomeavel | ContatoNomeavel[] | null | undefined,
): string | null {
  return nomeDoContato(Array.isArray(c) ? (c[0] ?? null) : c);
}

// O CURSOR DA LISTAGEM (issue #1744)
export interface CursorDaLista {
  inicio: string;
  id: string;
}

export function codificarCursorDaLista(c: CursorDaLista): string {
  return Buffer.from(JSON.stringify(c), "utf8").toString("base64url");
}

export function decodificarCursorDaLista(bruto: string): CursorDaLista | null {
  try {
    const c = JSON.parse(Buffer.from(bruto, "base64url").toString("utf8")) as Partial<CursorDaLista>;
    if (typeof c.inicio !== "string" || typeof c.id !== "string") return null;
    if (Number.isNaN(new Date(c.inicio).getTime())) return null;
    return { inicio: c.inicio, id: c.id };
  } catch {
    return null;
  }
}

/**
 * O fuso da organização (`organizations.timezone`) — o que decide qual é o
 * "dia 12" para quem olha a agenda.
 */
async function fusoDaOrganizacao(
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

/**
 * O intervalo UTC de um dia CIVIL no fuso dado — `[início do dia, início do
 * próximo dia)`.
 */
export function janelaDoDiaNoFuso(dia: string, fuso: string): { de: string; ate: string } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dia);
  if (!m) return null;
  const [ano, mes, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  // O dia seguinte no calendário GREGORIANO (e não `+ 86400000`), para que a
  // virada de mês e de ano se resolva sozinhas antes de virar parede.
  const seguinte = new Date(Date.UTC(ano, mes - 1, d + 1));
  try {
    const de = instanteDe({ ano, mes, dia: d }, fuso);
    const ate = instanteDe(
      {
        ano: seguinte.getUTCFullYear(),
        mes: seguinte.getUTCMonth() + 1,
        dia: seguinte.getUTCDate(),
      },
      fuso,
    );
    if (Number.isNaN(de.getTime()) || Number.isNaN(ate.getTime())) return null;
    return { de: de.toISOString(), ate: ate.toISOString() };
  } catch {
    return null;
  }
}

export async function listaAgendamentos(
  supabase: SupabaseClient,
  organizationId: string,
  params: ParametrosDaLista,
): Promise<ResultadoDaLista> {
  // `de`/`ate` são INSTANTES e dispensam qualquer outro recorte: com os dois, a
  // listagem da organização inteira é permitida (é o `temAlvo` de baixo).
  const veioPeriodo = params.de !== undefined && params.de !== null
    || params.ate !== undefined && params.ate !== null;
  if (veioPeriodo) {
    const de = params.de ? new Date(params.de) : null;
    const ate = params.ate ? new Date(params.ate) : null;
    const inteiro = (d: Date | null): d is Date => d !== null && !Number.isNaN(d.getTime());
    if (!inteiro(de) || !inteiro(ate)) {
      return {
        ok: false,
        codigo: "janela_invalida",
        motivoParaOperador:
          "incomplete or invalid period: `de` and `ate` come TOGETHER, as ISO instants (e.g.: 2026-09-01T00:00:00Z).",
        motivoParaCliente:
          "I need the start and end of the period. Ask which range the person wants to see and send both, with date and time.",
      };
    }
    if (ate.getTime() <= de.getTime()) {
      return {
        ok: false,
        codigo: "janela_invalida",
        motivoParaOperador: "`ate` is before (or equal to) `de`: the period has to go from start to end.",
        motivoParaCliente:
          "The end of the period ended up before the start. Ask again which range the person wants to see.",
      };
    }
    if (ate.getTime() - de.getTime() > MAXIMO_DE_DIAS * 86_400_000) {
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

  const temAlvo = Boolean(
    params.contactId || params.leadId || params.dia || params.ownerUserId || (params.de && params.ate),
  );
  if (!temAlvo) {
    // Sem recorte, isto varreria a agenda inteira da organização. Recusa com ensino,
    // não lista vazia: vazio faria o modelo concluir que não há nada marcado.
    return {
      ok: false,
      codigo: "sem_alvo",
      motivoParaOperador:
        "listing without a filter: provide contact, lead, day, period (de+ate), or assignee.",
      motivoParaCliente:
        "I need to know whose or which day. Ask which customer or which date you want to see the appointments for.",
    };
  }

  let idsPorLead: string[] | null = null;
  if (params.leadId) {
    // DECISÃO 6: o vínculo é polimórfico. `target_kind='appointment'` já está no CHECK
    // de `crm_lead_links` desde antes desta entrega.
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
    idsPorLead = (data ?? []).map((l) => String(l.target_id));
    if (idsPorLead.length === 0) {
      // ⚠️ SEM VÍNCULO, HÁ DUAS HISTÓRIAS DIFERENTES — e só uma delas pode ser
      // contada ao cliente.
      const { data: ehLead } = await supabase
        .from("crm_leads")
        .select("id")
        .eq("organization_id", organizationId)
        .eq("id", params.leadId)
        .maybeSingle();

      if (!ehLead) {
        return {
          ok: false,
          codigo: "alvo_nao_e_lead",
          motivoParaOperador:
            `id ${params.leadId} isn't a pipeline deal. In the turn's context, the \`lead_id\` field carries the CONTACT's id — to look up a person's appointments, use \`contact_id\`.`,
          motivoParaCliente:
            "Couldn't confirm this person's calendar right now. DON'T say they have nothing booked — say you'll confirm with the team.",
        };
      }
      // Lead de verdade, sem nenhum vínculo: "nada marcado" é a resposta certa.
      return { ok: true, agendamentos: [] };
    }
  }

  // O `+ 1` é o truque do `has_more` de sempre: vendo uma linha a mais do que
  // o `limite` eu sei que sobrou página, sem contar tudo.
  let q = supabase
    .from("calendar_appointments")
    .select(
      "id, title, starts_at, ends_at, time_zone, status, revision, meeting_state, meeting_url, owner_user_id, contact_id, location_kind, location_details, calendar_event_types(id, name, slug), contacts(name, display_name), service_occurrence_id, participant_name, service_booking_mode, service_capacity_limit, service_party_size, service_publication_mode, google_event_id, google_local_revision, google_synced_local_revision, google_conflict, google_sync_error, team_guest_user_ids",
    )
    .eq("organization_id", organizationId)
    .order("starts_at", { ascending: true })
    // O DESEMPATE por `id` é o que faz o cursor ser determinístico: sem ele,
    // dois compromissos no mesmo instante trocam de lugar entre uma página e
    // outra e a paginação pula ou repete item. (issue #1744)
    .order("id", { ascending: true })
    .limit(params.limite + 1);

  q = q.eq("service_block", false);

  if (idsPorLead) q = q.in("id", idsPorLead);
  if (params.contactId) q = q.eq("contact_id", params.contactId);
  if (params.somenteColetivas) q = q.in("service_booking_mode", ["collective_limited", "collective_unlimited"]);
  if (params.ownerUserId) {
    /** A AGENDA DE QUEM FOI CONVIDADO TAMBÉM É DELE (#4006). */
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
    // O corte em UTC estava escrito no próprio código: em São Paulo três horas
    // do dia ANTERIOR entravam e as três últimas do dia pedido ficavam de fora …
    const fuso = await fusoDaOrganizacao(supabase, organizationId);
    const janela = fuso ? janelaDoDiaNoFuso(params.dia, fuso) : null;
    if (janela) {
      q = q.gte("starts_at", janela.de).lt("starts_at", janela.ate);
    } else {
      q = q.gte("starts_at", `${params.dia}T00:00:00Z`).lt("starts_at", `${params.dia}T23:59:59.999Z`);
    }
  }
  // O período vence o dia quando os dois vêm: quem manda instante está pedindo
  // recorte exato, e sobrepor o corte grosseiro do `dia` devolveria a interseção …
  if (params.de && params.ate) {
    q = q.gte("starts_at", params.de).lt("starts_at", params.ate);
  } else if (!params.dia) {
    // ⚠️ SEM RECORTE DE TEMPO, O PISO É AGORA — e sem este `else if` a listagem
    // respondia a pergunta errada.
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

  const linhas = data ?? [];
  const temMais = linhas.length > params.limite;
  const pagina = temMais ? linhas.slice(0, params.limite) : linhas;
  const ultima = pagina[pagina.length - 1];

  // O vínculo com o negócio é uma segunda tabela (DECISÃO 6), então é uma
  // segunda consulta — paga só por quem pediu, e nunca quando a página veio …
  let vinculosPorAlvo: Map<string, string[]> | null = null;
  if (params.comLeadIds && pagina.length > 0) {
    const { data: vinculos, error: erroVinculos } = await supabase
      .from("crm_lead_links")
      .select("lead_id, target_id")
      .eq("organization_id", organizationId)
      .eq("target_kind", "appointment")
      .in("target_id", pagina.map((l) => String(l.id)));
    if (erroVinculos) {
      // Vínculo é cortesia: a listagem não pode morrer por ele. Sem mapa, os
      // itens saem com `leadIds` vazio — que é o que a tela da grade já mostra.
      vinculosPorAlvo = null;
    } else {
      vinculosPorAlvo = new Map();
      for (const v of vinculos ?? []) {
        const alvo = String((v as { target_id: unknown }).target_id);
        const lead = String((v as { lead_id: unknown }).lead_id);
        const lista = vinculosPorAlvo.get(alvo) ?? [];
        lista.push(lead);
        vinculosPorAlvo.set(alvo, lista);
      }
    }
  }

  return {
    ok: true,
    agendamentos: pagina.map((l) => {
      // O embed chega objeto ou array conforme o gerador de tipos — o mesmo
      // aviso de `contatoDoEmbed`, aqui de novo porque é o MESMO embed.
      const tipo = (Array.isArray(l.calendar_event_types)
        ? (l.calendar_event_types[0] ?? null)
        : (l.calendar_event_types ?? null)) as { id?: unknown; name?: unknown; slug?: unknown } | null;
      const texto = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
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
        // O ID sozinho não serve a nenhum dos dois consumidores: a grade precisa do
        // nome para dizer "com quem", e o AGENTE recebia um uuid cru onde devia …
        contatoNome: contatoDoEmbed(l.contacts),
        tipo: tipo ? { id: String(tipo.id), slug: texto(tipo.slug) ?? "", nome: texto(tipo.name) ?? "" } : null,
        local: { tipo: texto(l.location_kind), descricao: texto(l.location_details) },
        leadIds: vinculosPorAlvo?.get(String(l.id)) ?? [],
        convidadosDaEquipe: Array.isArray(l.team_guest_user_ids)
          ? (l.team_guest_user_ids as unknown[]).map(String)
          : [],
        ...(l.service_occurrence_id ? { servico: { occurrence_id: String(l.service_occurrence_id), participant_name: texto(l.participant_name),
          booking_mode: String(l.service_booking_mode), capacity_limit: l.service_capacity_limit == null ? null : Number(l.service_capacity_limit),
          pessoas: Number(l.service_party_size ?? 1),
          google_publication: l.service_publication_mode === "none" ? "not_configured" : l.google_conflict ? "conflict" : l.google_sync_error ? "failed"
            : l.google_event_id && l.google_synced_local_revision === l.google_local_revision ? l.status === "cancelled" ? "removed" : "synced" : "pending" } } : {}),
      } satisfies AgendamentoListado;
    }),
    proximo:
      temMais && ultima
        ? codificarCursorDaLista({ inicio: String(ultima.starts_at), id: String(ultima.id) })
        : null,
  };
}


/**
 * O id do tipo a partir do SLUG — a ponte entre o que o modelo sabe e o que o
 * handler pede.
 */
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


/** O que uma organização OFERECE para marcar. */
export interface TipoDeAtendimento {
  /** Chave de lista e alvo de PATCH/DELETE na TELA. Nunca vai ao modelo (ver a tool). */
  id: string;
  nome: string;
  /** O handle estável que as ferramentas de agenda aceitam em `event_type_slug`. */
  slug: string;
  descricao: string | null;
  categoria: string;
  duracaoMin: number;
  localKind: string;
  localDetalhes: string | null;
  /** true = o compromisso nasce aguardando o cliente confirmar (`pending`). */
  precisaConfirmacao: boolean;
  ativo: boolean;
  /** Sem dono não há jornada, e sem jornada não há horário (`sem_responsavel`). */
  donoPadraoId: string | null;
  /**
   * Os quatro números da grade. Eles NÃO vão ao modelo — `horariosLivresDaOrg`
   * já os aplicou antes de devolver os horários, e repassá-los convidaria a IA a …
   */
  bufferAntesMin: number;
  bufferDepoisMin: number;
  antecedenciaMinimaMin: number;
  janelaDeAgendamentoDias: number;
  /**
   * O LEMBRETE deste tipo — o que o cron `agenda-reminder` lê para decidir se
   * manda mensagem, e quantos minutos antes.
   */
  lembreteLigado: boolean;
  /** true = a descrição do evento no Google leva o bloco do negócio (migration 9209). Desligado de fábrica. */
  levarDadosDoNegocio: boolean;
  lembreteCanalId?: string | null;
  /** Modelo aprovado para quando a janela de 24 h do cliente fechou (`lib/agenda/lembrete-por-modelo.ts`). */
  lembreteModeloId?: string | null;
  lembreteAntecedenciaMin: number;
  /** Degraus ADICIONAIS, somados ao principal. Vazio = um lembrete só. */
  lembreteDegrausExtras: number[];
  /** Texto próprio do lembrete principal. null = a frase padrão do cron. */
  lembreteMensagem: string | null;
  /** Texto de cada extra, chave = minutos antes. Vazio = nenhum extra tem texto próprio. */
  lembreteMensagens: Record<string, string>;
  /** Preço padrão em centavos, ou null quando o negócio digita na hora. */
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

/**
 * As colunas do tipo de agendamento, numa lista só: a da tela de configuração e a
 * da rota.
 */
export const COLUNAS_DO_TIPO_DE_AGENDAMENTO =
  "id, name, slug, description, category, duration_minutes, location_kind, location_details, requires_confirmation, is_active, default_owner_user_id, buffer_before_minutes, buffer_after_minutes, minimum_notice_minutes, booking_window_days, reminder_channel_session_id, reminder_meta_template_id, reminder_enabled, levar_dados_do_negocio, reminder_minutes_before, reminder_extra_offsets_minutes, reminder_body, reminder_bodies, default_price_cents, service_enabled, booking_mode, service_capacity, service_revision, service_publication_mode";

/** Os tipos de atendimento da organização. */
export async function listaTiposDeAtendimento(
  supabase: SupabaseClient,
  organizationId: string,
  opcoes?: { incluirInativos?: boolean },
): Promise<ResultadoDosTipos> {
  const incluirInativos = opcoes?.incluirInativos ?? false;

  let q = supabase
    .from("calendar_event_types")
    .select(COLUNAS_DO_TIPO_DE_AGENDAMENTO)
    // Service role bypassa a RLS: este filtro é a única proteção no caminho da
    // ferramenta MCP (ver o cabeçalho do arquivo).
    .eq("organization_id", organizationId);
  if (!incluirInativos) q = q.eq("is_active", true);

  const { data, error } = await q.order("is_active", { ascending: false }).order("name");

  if (error) {
    return {
      ok: false,
      codigo: "erro_interno",
      motivoParaOperador: error.message,
      motivoParaCliente: `Couldn't see what the calendar offers right now. ${NAO_OFERECA}`,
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
