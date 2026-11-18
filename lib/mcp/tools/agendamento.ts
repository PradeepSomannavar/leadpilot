/**
 * As ferramentas de AGENDA — a IA consulta horário e (adiante) marca compromisso.
 *
 * ⚠️ FACHADA FINA. Nenhuma regra nasce aqui: o cálculo é de
 * `lib/agenda/horarios-livres.ts` e a coleta é de `lib/agenda/consulta.ts` — a
 * MESMA que `GET /api/v1/agenda/horarios-livres` usa. Duas coletas dariam à IA e
 * à tela respostas diferentes sobre o mesmo horário, e o sintoma seria a IA
 * oferecendo um horário que a tela não mostra.
 *
 * ⚠️ COMPROMISSO NÃO É RETORNO, e o catálogo tem as duas famílias com os MESMOS
 * verbos (`crm_schedule_followup` × marcar consulta). A `description` de cada
 * lado abre pelo discriminante — *a outra pessoa combinou e sabe?* e *isso ocupa
 * o tempo de alguém?* — antes de dizer o que a ferramenta faz. Contrato inteiro
 * em `cal-briefings/CONTRATO-MCP-agenda.md`.
 *
 * ⚠️ `ctx.supabase` É SERVICE ROLE e bypassa a RLS: `horariosLivresDaOrg` recebe
 * `ctx.organizationId` e filtra `organization_id` em toda query. Está escrito lá
 * dentro, e é o que separa esta chamada de um vazamento entre organizações.
 */
import { z } from "zod";

import {
  horariosLivresDaOrg,
  idDoTipoPorSlug,
  listaAgendamentos,
  listaTiposDeAtendimento,
  MAXIMO_DE_DIAS,
} from "@/lib/agenda/consulta";
import { rotuloDoLocal } from "@/lib/agenda/locais";
import { diaLocalISO } from "@/lib/agenda/fuso";
import { rotuloLocal } from "@/lib/tempo/agora";
import {
  alterarAgendamentoHandler,
  cancelarAgendamentoHandler,
  marcarAgendamentoHandler,
} from "@/app/api/v1/agenda/agendamentos/_handler";
import { ApiError } from "@/lib/api/types";
import { SITUACOES_DO_AGENDAMENTO } from "@/lib/agenda/tipos";
import { contatoDoNegocio } from "@/lib/operacao/modelos-de-mensagem";
import type { McpContext, McpToolDefinition } from "@/lib/mcp/types";
import { nomesDosAtendentesCom } from "@/lib/users/nome-do-atendente";

/** Teto do horizonte pedido — espelha o da rota, e o excesso é erro de chamada. */
const DIAS_PADRAO = 14;

/**
 * Quantos horários voltam ao modelo, e por que existe um teto.
 *
 * ⚠️ NÃO HAVIA NENHUM. Medido no formato atual, a chamada PADRÃO de 14 dias
 * devolve 177 horários — cerca de 3.600 tokens de lista, todos entrando inteiros
 * no contexto do turno; no teto de 62 dias são 788. Isso é caro e é pior que
 * caro: um modelo que recebe 177 opções escolhe mal, e a lista empurra para fora
 * do contexto o que a pessoa disse.
 *
 * A irmã `crm_list_appointments` já tinha teto (`limite`, máx. 50). Esta não —
 * a assimetria era descuido, não decisão.
 */
const HORARIOS_PADRAO = 24;
const HORARIOS_MAX = 50;

/**
 * ⚠️ CORTAR PELA CABEÇA ENVIESA. 24 horários numa grade de 30 minutos sobre um
 * expediente de 9h são um dia e meio: um pedido de "semana que vem" voltaria só
 * com amanhã, e o modelo concluiria que não há vaga na semana que vem.
 *
 * Espalhar pega os primeiros de CADA dia até o teto, o que preserva a forma da
 * janela pedida — a pessoa vê opções ao longo do período que ela citou.
 */
function espalhaPorDia(
  slots: readonly { inicio: Date; fim: Date }[],
  fuso: string,
  teto: number,
): { inicio: Date; fim: Date }[] {
  const porDia = new Map<string, { inicio: Date; fim: Date }[]>();
  for (const s of slots) {
    const dia = rotuloLocal(s.inicio, fuso).slice(0, 20);
    const lista = porDia.get(dia);
    if (lista) lista.push(s);
    else porDia.set(dia, [s]);
  }
  const escolhidos: { inicio: Date; fim: Date }[] = [];
  // Rodadas: um de cada dia por vez, na ordem em que os dias aparecem.
  for (let rodada = 0; escolhidos.length < teto; rodada += 1) {
    let achouAlgum = false;
    for (const lista of porDia.values()) {
      const s = lista[rodada];
      if (s === undefined) continue;
      achouAlgum = true;
      escolhidos.push(s);
      if (escolhidos.length >= teto) break;
    }
    if (!achouAlgum) break;
  }
  return escolhidos.sort((a, b) => a.inicio.getTime() - b.inicio.getTime());
}

/**
 * ⚠️ SEM INPUT, e o precedente é `crm_list_team_members` (`operacao.ts`). Um
 * filtro aqui só criaria como errar: o modelo passaria o nome que o paciente
 * disse ("botox") e receberia lista vazia de uma organização que atende
 * exatamente isso sob outro nome ("HOF e Botox").
 */
const tiposShape = {};

export const crmListEventTypes: McpToolDefinition<typeof tiposShape> = {
  name: "crm_list_event_types",
  description:
    "Lists what this organization offers — the types of service that can be booked, how long each one lasts and how it's done. CALL IT BEFORE offering a time or booking anything: `crm_find_free_slots` and `crm_book_appointment` require `event_type_slug`, and it has to be a `slug` that came back from here. NEVER make up a slug or translate what the person said on your own: they say 'botox' and the service may be called something else — you're the one who makes the connection, looking at this list. An empty list means nobody registered what the organization offers: don't make up a service, say someone from the team will confirm. `precisa_confirmacao: true` changes what you say after booking — the time is reserved WAITING for the person to confirm, not confirmed.",
  inputSchema: tiposShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (_input, ctx) => {
    const r = await listaTiposDeAtendimento(ctx.supabase, ctx.organizationId);
    if (!r.ok) {
      return { tipos: [], motivo: r.codigo, mensagem: r.motivoParaCliente };
    }
    return {
      tipos: r.tipos.map((t) => ({
        // O SLUG vem primeiro, e o `id` NÃO vem: o slug existe para dar à IA um
        // handle que ela não alucina, e devolver o uuid ao lado convidaria o
        // modelo a mandá-lo onde slug é esperado.
        slug: t.slug,
        nome: t.nome,
        descricao: t.descricao,
        duracao_minutos: t.duracaoMin,
        // Traduzido: `in_person` é vocabulário de banco e o modelo repassa o que
        // recebe. `rotuloDoLocal` é o MESMO tradutor que a tela usa.
        onde: rotuloDoLocal(t.localKind, t.localDetalhes) ?? null,
        // O preço que a RECEPÇÃO cobra por este tipo, em CENTAVOS e cru: é a
        // MESMA coluna (`calendar_event_types.default_price_cents`) que a
        // comanda lê para sugerir o valor. Formatar em reais aqui faria o
        // modelo repassar o texto formatado e errar a conta em qualquer
        // reajuste; `null` é "a clínica não definiu preço", e zero seria um
        // preço — grátis — que ninguém cadastrou.
        preco_padrao_cents: t.precoPadraoCents ?? null,
        precisa_confirmacao: t.precisaConfirmacao,
        ...(t.servico ? { servico: t.servico } : {}),
      })),
    };
  },
};

const horariosLivresShape = {
  event_type_slug: z
    .string()
    .min(1)
    .describe("the readable identifier of the service type (e.g.: 'initial-consultation')"),
  /**
   * ⚠️ O MODELO NÃO SABE QUE DIA É HOJE — medido neste repo, num turno real: pedido
   * "daqui a três dias", ele mandou a data do treino dele. Por isso o caminho
   * PADRÃO é relativo, e a data absoluta é a exceção de quem realmente a conhece.
   * Mesma decisão de `crm_schedule_followup` (`lib/mcp/tools/retencao.ts`).
   */
  dias_a_frente: z
    .number()
    .int()
    .min(1)
    .max(MAXIMO_DE_DIAS)
    .optional()
    .describe(
      `how many days to look from now (default ${DIAS_PADRAO}). Use THIS field if you don't know today's date. If 'dia' is also provided, the period starts on 'dia' and covers THIS number of days.`,
    ),
  /**
   * A data civil é deliberadamente diferente de um ISO com offset. O modelo sabe
   * que o cliente pediu "dia 13", mas não sabe onde começa esse dia no fuso da
   * agenda. Receber `de`/`ate` em UTC fez 13/09 terminar às 19:59 em Manaus e
   * descartou um horário das 21h que a própria ferramenta tinha oferecido.
   */
  dia: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "dia deve estar em YYYY-MM-DD")
    .optional()
    .describe(
      "calendar day requested by the customer, in YYYY-MM-DD. Use it for a specific date; the server applies the calendar's time zone. On its own, it narrows the response to that day; together with 'dias_a_frente', it's the FIRST day of the period.",
    ),
  owner_user_id: z.string().uuid().optional(),
  limite: z
    .number()
    .int()
    .min(1)
    .max(HORARIOS_MAX)
    .optional()
    .describe(`maximum number of time slots (default ${HORARIOS_PADRAO})`),
};

/** O ramo BOM da coleta — o que as DUAS ferramentas de agenda publicam. */
type ConsultaOk = Extract<Awaited<ReturnType<typeof horariosLivresDaOrg>>, { ok: true }>;

/**
 * A faixa UTC LARGA que CONTÉM um dia civil em qualquer fuso.
 *
 * Existe como função porque as DUAS ferramentas que OLHAM a agenda precisam
 * perguntar a mesma coisa: o dia que o cliente nomeou, sem converter "13/09" em
 * meia-noite UTC e perder a noite de Manaus (é isto que `-14h/+38h` cobre).
 */
function faixaAmplaDoDia(dia: string): { de: Date; ate: Date } {
  const inicioDoDiaUtc = new Date(`${dia}T00:00:00.000Z`);
  return {
    de: new Date(inicioDoDiaUtc.getTime() - 14 * 60 * 60 * 1000),
    ate: new Date(inicioDoDiaUtc.getTime() + 38 * 60 * 60 * 1000),
  };
}

/** "Seg 01/09 às 14:00" → "14:00": a hora local, na MESMA régua que o modelo fala. */
function horaLocalDoRotulo(rotulo: string): string {
  const marca = rotulo.lastIndexOf(" às ");
  return marca === -1 ? "" : rotulo.slice(marca + 4);
}

/** "9:00" e "09:00" são a mesma hora — o modelo escreve das duas formas. */
function normalizarHorario(horario: string): string {
  const [h = "", m = ""] = horario.split(":");
  return `${h.padStart(2, "0")}:${m.padStart(2, "0")}`;
}

/**
 * O que uma resposta de CONSULTA publica — usado por `crm_find_free_slots` E pela
 * ferramenta que consulta e marca numa chamada só (issue #831).
 *
 * Está aqui, e não copiado em cada handler, pela MESMA razão de a coleta ser uma
 * só: duas cópias divergem, e a divergência apareceria como a IA oferecendo um
 * horário que `quando`/`fuso_da_regra` desmentem.
 */
function payloadDeHorarios(
  consulta: ConsultaOk,
  slotsDoPeriodo: ConsultaOk["slots"],
  limite: number,
) {
  // O fuso é o DA REGRA (a jornada do atendente), nunca o da organização: é nele
  // que os horários foram calculados, e é o que esta resposta já publica.
  // Rotular com outro faria `quando` discordar de `fuso_da_regra` na mesma
  // resposta.
  const escolhidos = espalhaPorDia(slotsDoPeriodo, consulta.fusoDaRegra, limite);
  return {
    horarios: escolhidos.map((s) => ({
      // `inicio` é o que volta em `starts_at` — copie, não reescreva.
      inicio: s.inicio.toISOString(),
      fim: s.fim.toISOString(),
      // `quando` é para FALAR com a pessoa. Um só, e do início: o fim não
      // responde pergunta nenhuma (a duração é do tipo) e dobraria o custo.
      quando: rotuloLocal(s.inicio, consulta.fusoDaRegra),
    })),
    // Sem estes dois, uma lista cortada é indistinguível de uma agenda que
    // acabou — o mesmo modo de falha que `publicou_horarios` existe para
    // evitar.
    total_de_horarios: slotsDoPeriodo.length,
    ha_mais: slotsDoPeriodo.length > escolhidos.length,
    fuso_da_regra: consulta.fusoDaRegra,
    /** false = o atendente NÃO publicou jornada. Diferente de "sem vaga" (DECISÃO 1.1). */
    publicou_horarios: consulta.publicouHorarios,
    /** true = o fuso veio do padrão, ninguém escolheu (DECISÃO 20.2). */
    fuso_suposto: consulta.fusoSuposto,
    /** Agendas externas que não estão saudáveis: o horário pode estar defasado. */
    fontes_defasadas: consulta.fontesDefasadas,
    /**
     * NENHUMA conexão viva jamais sincronizou — a lista de ocupados pode estar
     * vazia porque ninguém perguntou, não porque a agenda está livre.
     *
     * O campo existia em `ResultadoDaConsulta` desde sempre e chegava SÓ à rota
     * REST (`app/api/v1/agenda/horarios-livres`): as duas tools MCP publicavam
     * `fontes_defasadas` e engoliam este, que é o mais grave dos dois. O próprio
     * comentário que o declara (lib/agenda/consulta.ts) diz que quem mais precisa
     * dele é a IA — "um agente que o oferece MARCA por cima da cirurgia e confirma
     * ao cliente" —, e com a ferramenta conjunta da #831 isso deixou de ser uma
     * segunda decisão do modelo: virou escrita na mesma chamada.
     */
    agenda_externa_nunca_lida: consulta.agendaExternaNuncaLida,
    ...(consulta.servico ? { servico: { modo: consulta.servico.booking_mode, revisao: consulta.servico.revision,
      horarios: consulta.servico.availability.map((a) => ({ inicio: a.starts_at, fim: a.ends_at, disponivel: a.available,
        motivo: a.reason, capacidade: a.capacity_limit, vagas: a.remaining_capacity, duracao_minutos: a.duration_minutes,
        cobertura_verificada: a.coverage_verified })), reserva: "nao_executada" } } : {}),
  };
}

/** A ressalva de agenda nunca sincronizada, ACRESCENTADA à mensagem da marcação. */
function comRessalvaDeAgendaNuncaLida(resultado: unknown): string {
  const original = String((resultado as { mensagem?: unknown } | null)?.mensagem ?? "").trim();
  const ressalva =
    "This agent's external calendar has never been synced, so there may be appointments that don't show up here. Say you set the time aside and the team will confirm — don't claim it's confirmed.";
  return original.length > 0 ? `${original} ${ressalva}` : ressalva;
}

export const crmFindFreeSlots: McpToolDefinition<typeof horariosLivresShape> = {
  name: "crm_find_free_slots",
  description:
    "Shows the free time slots for a service type, already taking into account the agent's working hours, days off, what they already have booked and their external calendar. Use it BEFORE offering a time to the customer: offering a time that doesn't exist and then going back on it is worse than taking a moment longer to reply. Each slot comes in two formats: `inicio` is the instant you COPY into `starts_at` of `crm_book_appointment`, without rewriting; `quando` is already in the calendar's local time and is what you say to the person. The list is cut at `limite` and spread across the period: `total_de_horarios` says how many exist and `ha_mais` warns that some were left out — a cut list is NOT a full calendar. WHEN: provide `dias_a_frente` (from now — e.g.: 7 for the next week). For a date the customer named, use `dia` in YYYY-MM-DD; the server applies the calendar's time zone. If you send BOTH, the period starts on `dia` and goes `dias_a_frente` days — `dia` narrows to a single day only when it comes alone. NEVER build a UTC range on your own. An empty list is NOT an error and does NOT mean the calendar is full: read `publicou_horarios`. If it's false, the agent hasn't published their hours yet — don't make up times and don't say it's fully booked; say someone from the team will confirm. If `fuso_suposto` is true, the calendar's time zone wasn't chosen by anyone, it came from the default: offer the time asking for confirmation instead of stating it. RESCHEDULING — the customer ALREADY has an appointment and asks for another day or time: first find it with `crm_list_appointments` (without `dia` for this conversation) and, with the free slot from here, close with the action question — \"I'll move your [service] to [day] at [time] — shall I apply it?\" — never \"do you want to confirm?\": asking again turns the next turn into an attendance confirmation. When they accept, MOVE it in the SAME reply with `crm_reschedule_appointment` (id from step 1 + `inicio` copied from here) BEFORE talking to them — offering the time again leaves the calendar on the old day.",
  inputSchema: horariosLivresShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    const agora = new Date();
    // Toleramos os dois campos juntos sem recusa silenciosa (#1436). Com os dois,
    // o período COMEÇA em `dia` e anda `dias_a_frente` dias (#2889).
    //
    // O caso da issue: modelos tipo GPT (OpenRouter) mandaram `dia = HOJE` junto
    // com `dias_a_frente` (auditoria `mcp.tool_called`), e a precedência do dia
    // colapsava a janela em HOJE só — resposta VAZIA, e o agente repetia a
    // chamada até desistir. Ignorar o `dia` também não serve: "tem vaga dia 05?"
    // com `dias_a_frente` pequeno não alcançaria o dia 05. `dia` SOZINHO segue
    // recortando naquele dia civil — o caminho de "o cliente pediu dia 13".

    // A faixa larga contém o dia civil em QUALQUER fuso. Depois de a coleta
    // revelar o fuso da regra, filtramos pelo mesmo dia local. Assim a IA não
    // converte "13/09" em meia-noite UTC e não perde a noite de Manaus.
    //
    // A aritmética é a de `faixaAmplaDoDia`, e é ELA que roda aqui: o helper
    // nasceu declarando que existe porque "as DUAS ferramentas que OLHAM a
    // agenda precisam perguntar a mesma coisa" e ficou com um chamador só,
    // enquanto esta cópia seguia inline — duas fontes para a mesma janela, que
    // divergem no primeiro ajuste.
    const DIA_MS = 86_400_000;
    const comPeriodo = input.dias_a_frente !== undefined;
    const janela = input.dia === undefined ? null : faixaAmplaDoDia(input.dia);
    let de = agora;
    let ate = new Date(agora.getTime() + (input.dias_a_frente ?? DIAS_PADRAO) * DIA_MS);
    if (janela !== null && !comPeriodo) {
      de = janela.de;
      ate = janela.ate;
    } else if (janela !== null && input.dias_a_frente !== undefined) {
      // Começa no dia pedido (nunca antes de agora) e cobre `dias_a_frente` dias
      // CIVIS inteiros a partir dele: o fim da faixa larga do dia mais N−1 dias.
      // O `max` com `de + N` só pesa quando `dia` é hoje e `agora` já passou dele.
      de = new Date(Math.max(janela.de.getTime(), agora.getTime()));
      ate = new Date(
        Math.max(de.getTime() + input.dias_a_frente * DIA_MS, janela.ate.getTime() + (input.dias_a_frente - 1) * DIA_MS),
      );
    }

    const consulta = await horariosLivresDaOrg(ctx.supabase, ctx.organizationId, {
      eventTypeSlug: input.event_type_slug,
      ownerUserId: input.owner_user_id ?? null,
      de,
      ate,
      agora,
    });

    // Recusa de NEGÓCIO volta como RESPOSTA, nunca exceção: exceção mata o turno
    // e o assistente emudece na frente do cliente (`repo-mcp.md` §7.5).
    if (!consulta.ok) {
      return {
        horarios: [],
        motivo: consulta.codigo,
        // A face do CLIENTE, nunca a do operador: `motivoParaOperador` nomeia
        // campo e pessoa, e o modelo repassa o que recebe (DECISÃO 20).
        mensagem: consulta.motivoParaCliente,
      };
    }

    // O fuso é o DA REGRA (a jornada do atendente), nunca o da organização: é
    // nele que os horários foram calculados, e é o que esta resposta já publica.
    // Rotular com outro faria `quando` discordar de `fuso_da_regra` na mesma
    // resposta.
    // `dia` sozinho recorta naquele dia local; com `dias_a_frente`, recorta só o
    // que vem ANTES dele (a faixa larga alcança a véspera em fusos a leste).
    // YYYY-MM-DD compara como string na ordem do calendário.
    const diaPedido = input.dia;
    const slotsDoPeriodo =
      diaPedido === undefined
        ? consulta.slots
        : consulta.slots.filter((s) => {
            const local = diaLocalISO(s.inicio, consulta.fusoDaRegra);
            return comPeriodo ? local >= diaPedido : local === diaPedido;
          });
    return payloadDeHorarios(consulta, slotsDoPeriodo, input.limite ?? HORARIOS_PADRAO);
  },
};


const listarShape = {
  // As duas descrições existem porque o modelo escolhia entre os dois campos no
  // escuro — nenhum tinha `.describe()`, e a única pista era o nome do campo no
  // contexto do turno, que chama o CONTATO de `lead_id`. (issue #509)
  contact_id: z
    .string()
    .uuid()
    .optional()
    .describe(
      "the PERSON's id (the conversation's contact). This is the one you want in almost every case: the `lead_id` field of the turn's context carries exactly the contact's id, so pass that value HERE.",
    ),
  lead_id: z
    .string()
    .uuid()
    .optional()
    .describe(
      "the DEAL's id in the pipeline (the opportunity), not the person's. Only use it when looking up the appointments linked to a specific deal.",
    ),
  dia: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .describe(
      "a calendar day, in the YYYY-MM-DD format, counted IN THE ORGANIZATION'S TIME ZONE — 10pm in New York belongs to that day. For a range with an exact time, prefer `de` + `ate`.",
    ),
  /**
   * ⚠️ `de`/`ate` são INSTANTES, e é isso que resolve o fuso na origem: quem
   * chama calcula os limites no fuso em que está olhando e manda o instante,
   * sem o servidor precisar adivinhar. Mesma escolha do `GET` da grade
   * (`app/api/v1/agenda/agendamentos/route.ts`) — duas portas, uma régua.
   */
  de: z
    .string()
    .datetime({ offset: true })
    .optional()
    .describe(
      `start of the PERIOD, as an ISO instant with time zone (e.g.: 2026-09-01T00:00:00-03:00). With \`ate\`, it lists the organization's WHOLE calendar in the range — no other filter is needed. Both come together; the window accepts at most ${MAXIMO_DE_DIAS} days.`,
    ),
  ate: z
    .string()
    .datetime({ offset: true })
    .optional()
    .describe(
      `end of the PERIOD, as an ISO instant with time zone. It always comes together with \`de\`, and the window accepts at most ${MAXIMO_DE_DIAS} days — more than that is refused.`,
    ),
  depois_de: z
    .string()
    .optional()
    .describe(
      "cursor for the NEXT page: it's the value of `proximo` from the previous response, passed as it is. Only use it when `proximo` comes filled in; without a cursor, reading starts from the beginning.",
    ),
  owner_user_id: z.string().uuid().optional(),
  /**
   * ⚠️ A constante, NUNCA os literais. `SITUACOES_DO_AGENDAMENTO` é a fonte
   * (`lib/agenda/tipos.ts`), e o invariante `vocabulario-banco-x-typescript` existe
   * para impedir a terceira lista. Escrevi `scheduled|done|cancelled` no contrato antes
   * de ler a fonte, e estava errado nos três.
   */
  situacao: z.enum(SITUACOES_DO_AGENDAMENTO).optional(),
  limite: z.number().int().min(1).max(50).optional(),
};

export const crmListAppointments: McpToolDefinition<typeof listarShape> = {
  name: "crm_list_appointments",
  description:
    `Lists the appointments with a SET TIME for a customer, a team member's day or a PERIOD, with the status of each. Provide at least one filter: contact_id, lead_id, dia, owner_user_id or the de+ate PAIR — without a filter the call is refused. The de+ate pair is the only one that doesn't need the others: with both provided the listing covers the organization's WHOLE calendar in the range, in windows of up to ${MAXIMO_DE_DIAS} days (one week per call is what a calendar draws). Pagination is by cursor: when the response brings \`proximo\` filled in, call again passing it in \`depois_de\` until it comes back \`null\`. DON'T CONFUSE IT WITH \`crm_list_followups\`, which lists FOLLOW-UPS — the times we decided to talk again, with nothing agreed with the customer. Here it's what was agreed WITH them and takes up an agent's time. The same customer can have both. USE IT BEFORE BOOKING and before chasing: a customer who already has an appointment booked shouldn't be offered a time as if they didn't, or be chased as if they were stalled. In a support conversation, it lists only the appointments of this conversation's contact. When RESCHEDULING this list is step 1, NOT the end of the turn: continue in the same reply with \`crm_find_free_slots\` for the requested day and \`crm_reschedule_appointment\`, and ONLY THEN reply to the customer — stopping here with a message ("I have a slot, want to confirm?") leaves the calendar on the old day with the conversation looking resolved.`,
  inputSchema: listarShape,
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
  handler: async (input, ctx) => {
    // ── A AGENDA, DURANTE UM TURNO, É A DO CONTATO DESTA CONVERSA ───────────
    //
    // Com `ctx.contatoDoTurno` (contexto de confiança do runtime), o contato é
    // forçado na consulta — `dia`, `owner_user_id` e `de+ate` seguem valendo,
    // mas só dentro dele. `contact_id` de outro e `lead_id` cujo dono não é o
    // do turno (inexistente e sem contato inclusive) caem na MESMA recusa.
    // `lead_id` igual ao contato do turno é a confusão contato × negócio que o
    // runtime não conseguiu traduzir: o contato já cobre a pergunta. Sem
    // contato do turno (integrador, pessoa), nada muda.
    const doTurno = ctx.contatoDoTurno;
    const leadId = doTurno && input.lead_id === doTurno ? undefined : input.lead_id;
    if (doTurno) {
      const foraDoTurno =
        (input.contact_id !== undefined && input.contact_id !== doTurno) ||
        (leadId !== undefined &&
          (await contatoDoNegocio(
            { supabase: ctx.supabase, organizationId: ctx.organizationId, actor: ctx.actor, requestId: ctx.requestId },
            leadId,
          )) !== doTurno);
      if (foraDoTurno) {
        return {
          permitido: false,
          motivo: "fora_da_conversa",
          mensagem:
            "this conversation is with another person — the appointments of someone who isn't this customer aren't yours to see; carry on the conversation with whoever is talking.",
        };
      }
    }
    const r = await listaAgendamentos(ctx.supabase, ctx.organizationId, {
      contactId: doTurno ?? input.contact_id ?? null,
      leadId: leadId ?? null,
      dia: input.dia ?? null,
      ownerUserId: input.owner_user_id ?? null,
      situacao: input.situacao ?? null,
      // O PERÍODO e o CURSOR passam inteiros — quem define teto, fuso e
      // continuidade é a regra, não a porta (issue #1744).
      de: input.de ?? null,
      ate: input.ate ?? null,
      depoisDe: input.depois_de ?? null,
      // O vínculo com o negócio É parte do que um calendário mostra, então esta
      // porta paga a consulta extra que a grade da tela não paga.
      comLeadIds: true,
      limite: input.limite ?? 20,
    });

    // Recusa de negócio é RESPOSTA, e a face que sai é a do CLIENTE (DECISÃO 20).
    if (!r.ok) {
      return { compromissos: [], motivo: r.codigo, mensagem: r.motivoParaCliente };
    }

    // O NOME DO RESPONSÁVEL segue a mesma regra de exposição de #1528: sai pelo
    // helper (`lib/users/nome-do-atendente.ts`), que devolve SÓ o `full_name` — nunca
    // e-mail, telefone ou o `user_metadata` inteiro — e é não-crítico: falha de
    // lookup devolve `null`, não derruba a leitura. Montar nome à mão aqui seria
    // uma segunda fonte de verdade sobre quem é uma pessoa.
    const nomes = await nomesDosAtendentesCom(
      ctx.supabase,
      ctx.organizationId,
      r.agendamentos.map((a) => a.donoId),
    );

    return {
      compromissos: r.agendamentos.map((a) => ({
        id: a.id,
        titulo: a.titulo,
        inicio: a.iniciaEm,
        fim: a.terminaEm,
        fuso: a.fuso,
        quando: rotuloLocal(new Date(a.iniciaEm), a.fuso),
        fim_quando: rotuloLocal(new Date(a.terminaEm), a.fuso),
        situacao: a.situacao,
        meet_state: a.meetingState,
        meeting_url: a.meetingState === "ready" ? a.meetingUrl : null,
        // O RÓTULO DO CONTATO nunca é montado aqui: vem de `nomeDoContato` por
        // `contatoDoEmbed` (`lib/contacts/rotulo-do-contato.ts`), a mesma decisão
        // de nome que a tela do produto usa.
        // `contato_id`/`atendente_id` ficam AO LADO dos objetos: são a forma que
        // esta ferramenta devolvia antes da #1744, e um integrador que já as lê
        // não pode passar a receber `undefined` em silêncio.
        contato_id: a.contatoId,
        atendente_id: a.donoId,
        contato: { id: a.contatoId, nome: a.contatoNome },
        atendente: {
          id: a.donoId,
          nome: a.donoId ? (nomes.get(a.donoId) ?? null) : null,
        },
        tipo: a.tipo ?? null,
        local: a.local ?? { tipo: null, descricao: null },
        lead_ids: a.leadIds ?? [],
      })),
      proximo: r.proximo ?? null,
    };
  },
};


// ─────────────────────────────────────────────────────────────────────────────
// AS ESCRITAS
//
// ⚠️ OS HANDLERS LANÇAM `ApiError`, E EXCEÇÃO MATA O TURNO. Numa rota HTTP isso é
// certo — o wrapper traduz em status. Numa ferramenta MCP não: exceção sobe pela
// ponte e o assistente EMUDECE na frente do cliente, no meio de uma conversa sobre
// marcar consulta. Por isso toda escrita aqui captura e devolve `{ motivo, mensagem }`,
// que é a regra do repo para limite de negócio (`pesquisa/repo-mcp.md` §7.5).
//
// A tradução é por CÓDIGO, e o texto é a face do CLIENTE: o `message` do ApiError é
// escrito para o operador e pode nomear campo e pessoa (DECISÃO 20).
// ─────────────────────────────────────────────────────────────────────────────

/** O que o modelo ouve em cada recusa — e cada uma diz o que FAZER, não só o que não deu. */
const ENSINO_POR_CODIGO: Record<string, string> = {
  agenda_horario_indisponivel:
    "that time just became unavailable. Call `crm_find_free_slots` again and offer one of the times that come back.",
  agenda_fora_da_jornada:
    "that time is outside the agent's working hours. Call `crm_find_free_slots` and offer one of the ones it returns — don't insist on the requested time.",
  agenda_tipo_desativado:
    "that service type isn't being booked right now. Ask which other service works, or say someone from the team will confirm.",
  agenda_sem_responsavel:
    "that service doesn't have anyone responsible set yet. Don't make up times: say someone from the team will confirm.",
  agenda_disponibilidade_invalida:
    "I can't read that agent's calendar right now. Don't offer times and don't say there are no openings — say someone from the team will confirm.",
  agenda_ja_cancelado:
    "that appointment was already canceled. It's not an error: carry on without canceling again.",
  agenda_ainda_nao_aconteceu:
    "that appointment hasn't started yet, so there's no outcome to record. If the person said they're not coming, use `crm_cancel_appointment`; if they want another day, `crm_reschedule_appointment`.",
  not_found: "I couldn't find that appointment. Confirm with `crm_list_appointments` before trying again.",
  internal_error: "I couldn't complete it right now. Say someone from the team will confirm, and don't repeat the attempt.",
};

/** Captura o `ApiError` do handler e devolve recusa de NEGÓCIO, nunca exceção. */
async function semDerrubarOTurno<T>(
  chave: string,
  fn: () => Promise<T>,
): Promise<T | { [k: string]: unknown; motivo: string; mensagem: string }> {
  try {
    return await fn();
  } catch (e) {
    if (!(e instanceof ApiError)) throw e; // infra sobe: não é limite de negócio.
    return {
      [chave]: false,
      motivo: e.code,
      mensagem:
        ENSINO_POR_CODIGO[e.code] ??
        "I couldn't complete it right now. Say someone from the team will confirm the time.",
    };
  }
}

/**
 * Quem pode entrar no convite do Google pela mão do agente: só quem é USUÁRIO
 * ATIVO desta organização (decisão do mantenedor no #2077, issue #2062).
 *
 * O agente escreve o que o cliente dita. Um e-mail de cliente ou de terceiro no
 * convite faria o Google mandar, em nome do negócio, um convite a quem o
 * negócio nunca escolheu. O caso que a issue pede — o consultor que conduz a
 * reunião — é sempre alguém da equipe. (Convidado externo com confirmação
 * humana ficou como pedido futuro.)
 *
 * A conferência é contra os membros da organização do TURNO
 * (`ctx.organizationId`), nunca do input, e nunca olha outras organizações: a
 * recusa é a mesma para e-mail desconhecido e para membro de outra empresa.
 */
const DESCRICAO_DO_CONVIDADO =
  "email of someone FROM THE TEAM (a user of this company) who also takes part in the appointment — for example, the consultant running the meeting. A customer's or third party's email is REFUSED: the contact being served already goes into the invite via the profile's email, when there is one.";

async function convidadoEhDaEquipe(ctx: McpContext, email: string): Promise<boolean> {
  const { data, error } = await ctx.supabase
    .from("user_organizations")
    .select("user_id")
    .eq("organization_id", ctx.organizationId)
    .is("revoked_at", null);
  if (error) throw new ApiError(500, "internal_error", undefined, ctx.requestId, error.message);
  const alvo = email.trim().toLowerCase();
  // ponytail: uma leitura de auth por membro; equipe de self-host é pequena. Se
  // crescer, troque por uma função que cruze `auth.users` no banco.
  const emails = await Promise.all(
    ((data ?? []) as Array<{ user_id: string }>).map(async (m) => {
      const r = await ctx.supabase.auth.admin.getUserById(m.user_id);
      if (r.error) throw new ApiError(500, "internal_error", undefined, ctx.requestId, r.error.message);
      return r.data.user?.email?.trim().toLowerCase();
    }),
  );
  return emails.includes(alvo);
}

/** A escrita conserva seus instantes; a IA recebe também a hora de parede. */
function compromissoComHorarioLocal(r: Record<string, unknown>): Record<string, unknown> {
  if (typeof r.starts_at !== "string" || typeof r.time_zone !== "string") return r;
  return {
    ...r,
    quando: rotuloLocal(new Date(r.starts_at), r.time_zone),
    ...(typeof r.ends_at === "string"
      ? { fim_quando: rotuloLocal(new Date(r.ends_at), r.time_zone) }
      : {}),
  };
}

const marcarShape = {
  event_type_slug: z.string().min(1).describe("the readable identifier of the service type"),
  starts_at: z.string().datetime({ offset: true }).describe("the exact start instant, coming from `crm_find_free_slots`"),
  contact_id: z.string().uuid().describe("quem vai ser atendido"),
  owner_user_id: z.string().uuid().optional(),
  participant_name: z.string().trim().min(1).max(120).optional().describe("Name of the person being served, when it's different from the responsible contact. Don't make it up."),
  participants: z.array(z.string().trim().min(1).max(120)).min(1).max(20).optional().describe("People explicitly requested for the same service and time. Reserves the whole group or refuses without creating part of it."),
  expected_service_revision: z.number().int().positive().optional().describe("Revision that came back from the service lookup."),
  title: z.string().min(1).max(200).optional(),
  notes: z
    .string()
    .max(2000)
    .optional()
    .describe("INTERNAL team note. It doesn't appear on the customer's calendar."),
  description: z
    .string()
    .max(2000)
    .optional()
    .describe("note visible on the calendar (appointment description)"),
  location_details: z
    .string()
    .max(300)
    .optional()
    .describe("address or location of THIS appointment. Empty erases what the type suggested."),
  guest_email: z
    .string()
    .email()
    .max(320)
    .optional()
    .describe(DESCRICAO_DO_CONVIDADO),
};

export const crmBookAppointment: McpToolDefinition<typeof marcarShape> = {
  name: "crm_book_appointment",
  description:
    "Books an appointment at a TIME AGREED between the customer and an agent — consultation, session, visit, meeting. Use it when the customer CHOSE a time and will show up: this reserves a team member's time, and the customer counts on it. In the current conversation, booking Google Meet also schedules delivering the link in this conversation when it's ready. DON'T use it to 'talk to the customer again later' — that's a follow-up, and the tool is the follow-up scheduler. The difference: here BOTH sides agreed and someone will wait; there it's our internal decision and the customer knows nothing about it. ⚠️ It's NOT for RESCHEDULING: if the customer ALREADY has an appointment booked and asks for another day or time, that's `crm_reschedule_appointment` — here a SECOND appointment is created and the old one stays in place, with two contradictory notifications. Find the appointment's id with `crm_list_appointments` (without `dia`) before moving it. Call `crm_find_free_slots` FIRST and use a `starts_at` that came from there — booking a time that isn't free is refused, and the refusal tells you to look it up again. ⚠️ Some services require a team member to approve: for those, the time is RESERVED and the result brings `aguarda_confirmacao: true`. When it comes like that, DON'T say it's confirmed — say you set the time aside and the team will confirm.",
  inputSchema: marcarShape,
  category: "write",
  requiresRole: "ai_operator",
  requiresScope: "mcp:write",
  handler: async (input, ctx) =>
    semDerrubarOTurno("marcado", async () => {
      const tipo = await idDoTipoPorSlug(ctx.supabase, ctx.organizationId, input.event_type_slug);
      if (!tipo) {
        return {
          marcado: false,
          motivo: "tipo_desconhecido",
          mensagem: `there's no service called "${input.event_type_slug}". Ask what type of service the person wants.`,
        };
      }
      if (input.guest_email !== undefined && !(await convidadoEhDaEquipe(ctx, input.guest_email))) {
        return {
          marcado: false,
          motivo: "convidado_fora_da_equipe",
          mensagem:
            "NOTHING was booked: the invite can only include the email of someone from this company's team. Book again WITHOUT `guest_email` and, if the person wants another participant, say the team will add them to the invite.",
        };
      }
      const r = await marcarAgendamentoHandler(
        ctx.supabase,
        {
          organization_id: ctx.organizationId,
          actor: ctx.actor,
          requestId: ctx.requestId,
          meetingBooking: ctx.meetingBooking,
          ...(ctx.idempotencyKey !== undefined ? { idempotencyKey: ctx.idempotencyKey } : {}),
          ...(ctx.sourceJobId !== undefined ? { sourceJobId: ctx.sourceJobId } : {}),
        },
        {
          event_type_id: tipo.id,
          starts_at: input.starts_at,
          contact_id: input.contact_id,
          ...(input.owner_user_id ? { owner_user_id: input.owner_user_id } : {}),
          ...(input.title ? { title: input.title } : {}),
          ...(input.notes ? { notes: input.notes } : {}),
          ...(input.description ? { description: input.description } : {}),
          ...(input.location_details !== undefined
            ? { location_details: input.location_details }
            : {}),
          ...(input.guest_email !== undefined ? { guest_email: input.guest_email } : {}),
          ...(input.participant_name !== undefined ? { participant_name: input.participant_name } : {}),
          ...(input.participants !== undefined ? { participants: input.participants } : {}),
          ...(input.expected_service_revision !== undefined ? { expected_service_revision: input.expected_service_revision } : {}),
        },
      );
      /**
       * ⚠️ MARCADO NÃO É CONFIRMADO, e o modelo precisa ouvir isso em voz alta.
       *
       * Um tipo com `requires_confirmation` nasce `pending`: o horário fica
       * RESERVADO (some da lista de livres, e outra marcação no mesmo horário é
       * recusada), mas alguém da equipe ainda precisa dizer sim. É o arranjo de
       * quem quer que uma pessoa aprove cada atendimento.
       *
       * Até aqui, a única pista disso era `status: "pending"` enterrado dentro
       * de `compromisso` — enquanto a descrição desta tool diz "o cliente conta
       * com ele" e o bloco de sistema da agenda manda o modelo dizer que está
       * confirmado depois de marcar. O produto ENSINAVA o modelo a afirmar
       * "está marcado!" num compromisso que ainda podia ser recusado, e o
       * cliente ouviria uma confirmação que ninguém deu.
       *
       * Os dois "pending" deste retorno são coisas diferentes e coincidem no
       * nome: `status` é o do compromisso, `meeting_state` é o do link do Meet.
       * Por isso as mensagens são separadas e nomeadas.
       */
      const aguardaConfirmacao = r.status === "pending";
      const avisos = [
        aguardaConfirmacao
          ? `${(r.service_booking_mode && r.service_booking_mode !== "individual" ? "A pessoa ficou RESERVADA neste serviço — mas " : "O horário ficou RESERVADO para esta pessoa, e ninguém mais consegue pegá-lo — mas ")}is NOT confirmed yet: someone from the team needs to approve it. Don't say it's confirmed, booked or guaranteed. Say the time was set aside and the team will confirm.`
          : null,
        r.meeting_state === "pending"
          ? "The link is still being created. Don't make up a link or claim it was already sent."
          : null,
      ].filter(Boolean);
      if (r.service_occurrence_id) avisos.push("The CRM booking and the Google publication are separate states. Use the receipt's google_publication state; don't claim a publication or communication that hasn't been proven yet.");

      return {
        marcado: r.service_occurrence_id ? r.status === "pending" || r.status === "confirmed" : true,
        compromisso: compromissoComHorarioLocal(r),
        // Campo próprio, além da mensagem: um booleano no topo é o que o modelo
        // enxerga sem precisar interpretar prosa.
        aguarda_confirmacao: aguardaConfirmacao,
        ...(avisos.length > 0 ? { mensagem: avisos.join(" ") } : {}),
      };
    }),
};

/**
 * O caminho de MARCAÇÃO de quem já TEM a hora na mão — usado pela ferramenta que
 * só marca (`crm_book_appointment`) e pela que consulta E marca numa chamada só
 * (`crm_find_and_book_appointment`, issue #831).
 *
 * ⚠️ Delega para o handler REGISTRADO de `crm_book_appointment` em vez de repetir
 * as chamadas: é a MESMA marcação, com a mesma reserva de horário, o mesmo
 * `aguarda_confirmacao` e a mesma recusa de negócio. Uma segunda implementação
 * aqui divergiria da primeira na primeira mudança, e o sintoma seria o mesmo
 * horário marcar de um jeito numa ferramenta e de outro na outra.
 */
async function marcarHorario(
  ctx: McpContext,
  args: {
    eventTypeSlug: string;
    startsAt: string;
    contactId: string;
    ownerUserId?: string;
    title?: string;
    notes?: string;
    guestEmail?: string;
    participants?: string[];
    participantName?: string;
    serviceRevision?: number;
  },
): Promise<unknown> {
  return crmBookAppointment.handler(
    {
      event_type_slug: args.eventTypeSlug,
      starts_at: args.startsAt,
      contact_id: args.contactId,
      ...(args.ownerUserId !== undefined ? { owner_user_id: args.ownerUserId } : {}),
      ...(args.title !== undefined ? { title: args.title } : {}),
      ...(args.notes !== undefined ? { notes: args.notes } : {}),
      ...(args.guestEmail !== undefined ? { guest_email: args.guestEmail } : {}),
      ...(args.participants !== undefined ? { participants: args.participants } : {}),
      ...(args.participantName !== undefined ? { participant_name: args.participantName } : {}),
      ...(args.serviceRevision !== undefined ? { expected_service_revision: args.serviceRevision } : {}),
    },
    ctx,
  );
}

const consultarEMarcarShape = {
  event_type_slug: z.string().min(1).describe("the readable identifier of the service type"),
  participant_name: marcarShape.participant_name,
  participants: marcarShape.participants,
  dia: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "dia deve estar em YYYY-MM-DD")
    .describe(
      "the CALENDAR day the customer asked for, in YYYY-MM-DD. The server applies the calendar's time zone: never add or subtract hours to \"fix\" the time zone.",
    ),
  horario: z
    .string()
    .regex(/^\d{1,2}:\d{2}$/, "horario deve estar em HH:mm")
    .describe(
      "the LOCAL TIME the customer asked for on the same day as the `dia` field, in HH:mm (e.g.: \"14:00\"). It's the time that appears in `quando` in the lookup — the same as the agent's clock.",
    ),
  contact_id: z.string().uuid().describe("quem vai ser atendido"),
  owner_user_id: z.string().uuid().optional(),
  title: z.string().min(1).max(200).optional(),
  notes: z.string().max(2000).optional(),
  guest_email: z
    .string()
    .email()
    .max(320)
    .optional()
    .describe(DESCRICAO_DO_CONVIDADO),
};

/**
 * CONSULTA E MARCAÇÃO NUMA CHAMADA SÓ (issue #831).
 *
 * O sintoma que esta ferramenta existe para matar: o cliente diz "quinta às 14h",
 * o modelo chama `crm_find_free_slots`, recebe a lista e encerra o turno achando
 * que combinou — ninguém marcou nada. Consultar e marcar são a MESMA decisão
 * quando o cliente já disse dia E hora: separá-las em duas idas ao modelo cria a
 * chance (e a prática) de parar no meio.
 *
 * Duas promessas do contrato:
 *  1. NADA é marcado sem estar livre — a lista de livres decide, não a palavra do
 *     modelo. O horário que a ferramenta marca é `inicio` do slot encontrado, não
 *     o que o modelo digitou.
 *  2. Recusa NUNCA volta como exceção (e nada fica pela metade): se o horário não
 *     está livre, a resposta traz `marcado: false` MAIS os horários daquele dia,
 *     para o modelo oferecer as alternativas reais no mesmo turno em vez de pedir
 *     outro dia no escuro.
 */
export const crmFindAndBookAppointment: McpToolDefinition<typeof consultarEMarcarShape> = {
  name: "crm_find_and_book_appointment",
  description:
    "Checks ONE time and, if it's free, BOOKS it in the SAME call. Use it when the customer HAS ALREADY said the day AND the time (\"Thursday at 2pm\", \"tomorrow morning at 9\") and that pair hasn't been checked yet: here lookup and booking are a single decision, and it's the preferred path — ending the turn with the time only looked up leaves the customer without a booking. ⚠️ It's NOT for RESCHEDULING: if the customer ALREADY has an appointment booked and asks for another day or time, that's `crm_reschedule_appointment` — here a SECOND appointment is created and the old one stays in place, with two contradictory notifications. Find the appointment's id with `crm_list_appointments` (without `dia`) before moving it. Don't use it when the customer hasn't chosen a time yet (then it's `crm_find_free_slots`) or to talk to them again later (that's a follow-up, another tool). If the time is NOT free, NOTHING is booked: the response brings `marcado: false` and the `horarios` list for that day — offer one of those options to the customer, don't ask for another day without showing what exists. The booked time is the one the calendar confirmed as free, so use `inicio`/`quando` from the result when talking to the person. ⚠️ Some services require team approval: for those the result brings `aguarda_confirmacao: true` — say you set the time aside and the team will confirm, never that it's confirmed.",
  inputSchema: consultarEMarcarShape,
  category: "write",
  requiresRole: "ai_operator",
  requiresScope: "mcp:write",
  handler: async (input, ctx) => {
    const agora = new Date();
    const { de, ate } = faixaAmplaDoDia(input.dia);

    const consulta = await horariosLivresDaOrg(ctx.supabase, ctx.organizationId, {
      eventTypeSlug: input.event_type_slug,
      ownerUserId: input.owner_user_id ?? null,
      de,
      ate,
      agora,
    });

    // A recusa de NEGÓCIO da própria consulta (tipo desconhecido, atendente sem
    // jornada, agenda ilegível) volta como RESPOSTA: exceção mataria o turno e o
    // cliente ficaria sem ninguém (`repo-mcp.md` §7.5).
    if (!consulta.ok) {
      return {
        marcado: false,
        horarios: [],
        motivo: consulta.codigo,
        // A face do CLIENTE, nunca a do operador (DECISÃO 20).
        mensagem: consulta.motivoParaCliente,
      };
    }

    const slotsDoDia = consulta.slots.filter(
      (s) => diaLocalISO(s.inicio, consulta.fusoDaRegra) === input.dia,
    );
    const pedido = normalizarHorario(input.horario);
    // A comparação é entre o RÓTULO que a consulta publica e a hora que o cliente
    // falou — a mesma régua, o mesmo fuso. Comparar `Date` contra texto, ou usar
    // o fuso do processo, é o defeito que faria a ferramenta recusar 14:00 numa
    // agenda que tem 14:00.
    const achado = slotsDoDia.find(
      (s) => horaLocalDoRotulo(rotuloLocal(s.inicio, consulta.fusoDaRegra)) === pedido,
    );

    if (achado === undefined) {
      return {
        ...payloadDeHorarios(consulta, slotsDoDia, HORARIOS_PADRAO),
        marcado: false,
        motivo: "horario_indisponivel",
        // O tom importa: o cliente não fez nada errado, e "não está livre" NÃO é
        // "não existe". A instrução é oferecer o que a agenda tem.
        mensagem:
          `${pedido} isn't free on ${input.dia}, and NOTHING was booked. Offer the customer one of the options in \`horarios\` (it's what the calendar really has that day); if the list comes empty, offer to look up another day with \`crm_find_free_slots\`.`,
      };
    }

    const resultado = await marcarHorario(ctx, {
      eventTypeSlug: input.event_type_slug,
      // O instante vem do SLOT, não do que o modelo escreveu: é o horário que a
      // agenda confirmou como livre.
      startsAt: achado.inicio.toISOString(),
      contactId: input.contact_id,
      ...(input.owner_user_id !== undefined ? { ownerUserId: input.owner_user_id } : {}),
      ...(input.participants !== undefined ? { participants: input.participants } : {}),
      ...(input.participant_name !== undefined ? { participantName: input.participant_name } : {}),
      ...(consulta.servico ? { serviceRevision: consulta.servico.revision } : {}),
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.notes !== undefined ? { notes: input.notes } : {}),
      ...(input.guest_email !== undefined ? { guestEmail: input.guest_email } : {}),
    });

    const recusado =
      typeof resultado === "object" &&
      resultado !== null &&
      (resultado as { marcado?: unknown }).marcado === false;

    if (recusado) {
      // A marcação foi recusada depois de o horário estar livre (aprovação
      // interna, conflito de última hora, erro de negócio). O turno continua, e
      // a resposta junta a recusa ao que estava livre no dia: é o material que o
      // modelo precisa para não encerrar a conversa com o cliente na mão.
      //
      // ⚠️ A lista vai SEM o horário recusado: ele acabou de ser recusado, e
      // oferecê-lo de volta ao cliente é o começo de um laço. Exceção: a recusa
      // do CONVIDADO (#2077) não é do horário — ele segue livre, e a instrução é
      // marcar de novo sem `guest_email`; tirá-lo da lista empurraria o agente a
      // oferecer outro horário ao cliente.
      const motivoDaRecusa = (resultado as { motivo?: unknown }).motivo;
      const payload = payloadDeHorarios(
        consulta,
        motivoDaRecusa === "convidado_fora_da_equipe"
          ? slotsDoDia
          : slotsDoDia.filter((s) => s !== achado),
        HORARIOS_PADRAO,
      );
      // ⚠️ E o ensino só é REESCRITO quando a recusa é o horário que ficou
      // indisponível e SOBROU opção no dia. O texto de `ENSINO_POR_CODIGO` para
      // esse código é o da marcação avulsa — "chame `crm_find_free_slots` de
      // novo" —, que aqui é um laço: a lista do dia já está nesta resposta.
      //
      // Reescrever SEMPRE, como uma versão anterior fazia, apagava o ensino
      // certo das outras recusas: `agenda_disponibilidade_invalida` diz "não
      // ofereça horários", `agenda_tipo_desativado` diz "pergunte que outro
      // atendimento serve" — e as duas passavam a mandar oferecer um horário da
      // lista. E sem opção no dia, consultar outro dia é mesmo o próximo passo.
      const ofereceDaLista =
        motivoDaRecusa === "agenda_horario_indisponivel" && payload.horarios.length > 0;
      return {
        ...payload,
        ...(resultado as Record<string, unknown>),
        ...(ofereceDaLista
          ? {
              mensagem:
                "that time just became unavailable and NOTHING was booked. Offer the customer one of the options in `horarios` from this same response — don't call the lookup again.",
            }
          : {}),
      };
    }

    return {
      ...(resultado as Record<string, unknown>),
      // O horário que ESTA chamada usou, explícito: o modelo não precisa deduzir
      // de dentro de `compromisso` o que ele mesmo pediu.
      inicio: achado.inicio.toISOString(),
      quando: rotuloLocal(achado.inicio, consulta.fusoDaRegra),
      agenda_externa_nunca_lida: consulta.agendaExternaNuncaLida,
      // ⚠️ A ressalva vai JUNTO da confirmação, e concatenada — não por cima. O
      // texto que `resultado` traz é o da marcação ("marquei tal dia"), e é ele
      // que o modelo repete ao cliente; sobrescrever perderia o que foi marcado.
      // Recusar a marcação nesse estado é decisão do dono do produto, não um
      // ajuste de consistência: hoje a ferramenta marca.
      ...(consulta.agendaExternaNuncaLida
        ? { mensagem: comRessalvaDeAgendaNuncaLida(resultado) }
        : {}),
    };
  },
};

const remarcarShape = {
  appointment_id: z
    .string()
    .uuid()
    .describe(
      "the appointment, coming from `crm_list_appointments` without `dia` for this conversation — a guessed `dia` returns an empty list and the appointment doesn't show up.",
    ),
  new_starts_at: z.string().datetime({ offset: true }).describe("the new start, coming from `crm_find_free_slots`"),
  notes: z.string().max(2000).optional(),
};

export const crmRescheduleAppointment: McpToolDefinition<typeof remarcarShape> = {
  name: "crm_reschedule_appointment",
  description:
    "Moves an appointment already booked to another time, keeping the same customer and the same type. Use it when the customer asked to change the day or time. RESCHEDULING ISN'T CANCELING AND BOOKING AGAIN: it's the SAME appointment changing time, the history stays as one and the reminder is redone on its own. If you cancel and book, the customer gets two contradictory notifications and their timeline starts saying they gave up and came back — which didn't happen. The `appointment_id` comes from `crm_list_appointments` — call it without `dia` to find this conversation's appointment before moving it. Confirm the new time with `crm_find_free_slots` first: an unavailable time is refused.",
  inputSchema: remarcarShape,
  category: "write",
  requiresRole: "ai_operator",
  requiresScope: "mcp:write",
  handler: async (input, ctx) =>
    semDerrubarOTurno("remarcado", async () => {
      const r = await alterarAgendamentoHandler(
        ctx.supabase,
        { organization_id: ctx.organizationId, actor: ctx.actor, requestId: ctx.requestId },
        {
          id: input.appointment_id,
          starts_at: input.new_starts_at,
          ...(input.notes ? { notes: input.notes } : {}),
        },
      );
      return { remarcado: true, compromisso: compromissoComHorarioLocal(r) };
    }),
};

const cancelarShape = {
  appointment_id: z.string().uuid(),
  /**
   * OBRIGATÓRIO, e não é burocracia: é o que a equipe lê ao ver o horário vago.
   * Se você não tiver de onde tirar, escreva o que o cliente disse — melhor uma
   * frase sua que um campo vazio.
   */
  reason: z.string().min(3).max(500),
};

export const crmCancelAppointment: McpToolDefinition<typeof cancelarShape> = {
  name: "crm_cancel_appointment",
  description:
    "Cancels an appointment that hasn't happened yet and FREES the time for someone else. Use it when the customer said they're not coming, or asked to cancel. DON'T use it for 'I don't need to talk to this customer anymore' — that's `crm_cancel_followup`. DON'T use it to reschedule: if the customer wants another day, use `crm_reschedule_appointment`; canceling releases the time and it can be taken by another customer in seconds, and that can't be undone. Provide `reason` — it's what the team will read when they see the free slot.",
  inputSchema: cancelarShape,
  category: "write",
  requiresRole: "ai_operator",
  requiresScope: "mcp:write",
  handler: async (input, ctx) =>
    semDerrubarOTurno("cancelado", async () => {
      const r = await cancelarAgendamentoHandler(
        ctx.supabase,
        { organization_id: ctx.organizationId, actor: ctx.actor, requestId: ctx.requestId },
        { id: input.appointment_id, reason: input.reason },
      );
      return { cancelado: true, compromisso: compromissoComHorarioLocal(r) };
    }),
};

const confirmarShape = {
  appointment_id: z.string().uuid().describe("o compromisso, vindo de `crm_list_appointments`"),
  notes: z.string().max(2000).optional(),
};

export const crmConfirmAppointment: McpToolDefinition<typeof confirmarShape> = {
  name: "crm_confirm_appointment",
  description:
    "Confirms that the customer WILL SHOW UP to an appointment that was waiting for their reply. Use it when they say they're coming — 'confirmed', 'go ahead and book', 'I'll be there'. For a service that requires team approval, the customer's reply doesn't replace that approval: the booking keeps waiting for the team. It only works for an appointment in the `pending` status: call `crm_list_appointments` first and check the status. Confirming what was already confirmed returns `ja_estava: true` — it's not an error, and not a reason to tell the person again. DON'T use it to say the appointment HAPPENED: that's `crm_set_appointment_outcome`, and it's after the time.",
  inputSchema: confirmarShape,
  category: "write",
  requiresRole: "ai_operator",
  requiresScope: "mcp:write",
  handler: async (input, ctx) =>
    semDerrubarOTurno("confirmado", async () => {
      const r = await alterarAgendamentoHandler(
        ctx.supabase,
        { organization_id: ctx.organizationId, actor: ctx.actor, requestId: ctx.requestId },
        {
          id: input.appointment_id,
          status: "confirmed",
          ...(input.notes ? { notes: input.notes } : {}),
        },
      );
      return { confirmado: true, compromisso: compromissoComHorarioLocal(r) };
    }),
};

const desfechoShape = {
  appointment_id: z.string().uuid().describe("o compromisso, vindo de `crm_list_appointments`"),
  outcome: z
    .enum(["completed", "no_show"])
    .describe("`completed` = the person was served; `no_show` = they didn't show up and didn't let us know"),
  notes: z.string().max(2000).optional(),
};

export const crmSetAppointmentOutcome: McpToolDefinition<typeof desfechoShape> = {
  name: "crm_set_appointment_outcome",
  description:
    "Proposes to the team to record attendance or a no-show after the appointment starts. Attendance requires human confirmation in the Calendar; text interpreted by the assistant isn't authorization. If the person said they're not coming, use crm_cancel_appointment for the operational cancellation.",
  inputSchema: desfechoShape,
  category: "write",
  requiresRole: "ai_operator",
  requiresScope: "mcp:write",
  handler: async (input, ctx) =>
    semDerrubarOTurno("registrado", async () => {
      if (ctx.actor.type !== "user") return { registrado: false, requer_confirmacao_humana: true,
        orientacao: "Ask the team to open the appointment in the Calendar and confirm attendance.",
        href: `/app/agenda?compromisso=${input.appointment_id}` };
      const r = await alterarAgendamentoHandler(
        ctx.supabase,
        { organization_id: ctx.organizationId, actor: ctx.actor, requestId: ctx.requestId },
        {
          id: input.appointment_id,
          status: input.outcome,
          ...(input.notes ? { notes: input.notes } : {}),
        },
      );
      return { registrado: true, compromisso: compromissoComHorarioLocal(r) };
    }),
};
