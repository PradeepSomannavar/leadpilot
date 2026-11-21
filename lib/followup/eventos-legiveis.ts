/** O que aconteceu no follow-up, em português. */
import {
  CONDITION_FALSE_BRANCH_ID,
  CONDITION_TRUE_BRANCH_ID,
  FALLBACK_BRANCH_ID,
  NO_REPLY_BRANCH_ID,
  nodeBranches,
  type FlowEdge,
  type FlowNode,
} from "./graph-schema";
import {
  FRASE_DE_OUTROS_CASOS,
  RAMOS_RESERVADOS_EM_FRASE,
  fraseDaClasse,
  fraseDaRegraNomeada,
  fraseDaRegraSemNome,
  fraseDoRamo,
  type NomesDeValor,
} from "./vocabulario";

// Duração

/** "45 minutos", "4 horas", "2 dias" — arredondado para a maior unidade inteira. */
export function duracaoLegivel(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "undefined time";
  const minutos = Math.round(ms / 60_000);
  if (minutos < 1) return "less than a minute";
  if (minutos < 60) return `${minutos} ${minutos === 1 ? "minute" : "minutes"}`;
  const horas = minutos / 60;
  if (horas < 24) {
    const h = Number.isInteger(horas) ? horas : Math.round(horas * 10) / 10;
    return `${h} ${h === 1 ? "hour" : "hours"}`;
  }
  const dias = horas / 24;
  const d = Number.isInteger(dias) ? dias : Math.round(dias * 10) / 10;
  return `${d} ${d === 1 ? "day" : "days"}`;
}

// O estado do follow-up

/** O tom do marcador de estado — os mesmos nomes que `<Badge variant>` aceita. */
export type TomDoStatus = "neutral" | "success" | "warning" | "error" | "info";

/** Como cada estado se chama e se pinta na tela — em um lugar só. */
const STATUS: Record<string, { rotulo: string; tom: TomDoStatus }> = {
  active: { rotulo: "Active", tom: "success" },
  waiting_reply: { rotulo: "Waiting for reply", tom: "info" },
  dormente: { rotulo: "Waiting for the follow-up date", tom: "info" },
  paused_handoff: { rotulo: "Paused (human support)", tom: "warning" },
  paused_manual: { rotulo: "Paused by a person", tom: "warning" },
  coletando: { rotulo: "Collecting script responses", tom: "info" },
  completed: { rotulo: "Completed", tom: "neutral" },
  cancelled: { rotulo: "Canceled", tom: "neutral" },
  dead: { rotulo: "Stopped trying", tom: "error" },
  // Os três da PROMESSA (`cron_jobs`), que a fila mostra lado a lado com os
  // enrollments — o vocabulário da tela é um só, mesmo vindo de duas tabelas.
  agendada: { rotulo: "Scheduled", tom: "info" },
  "concluída": { rotulo: "Completed", tom: "neutral" },
  cancelada: { rotulo: "Canceled", tom: "neutral" },
  // Desligada porque a empresa estava parada (scheduler: last_error=org_nao_operante).
  "não disparada": { rotulo: "Not triggered", tom: "warning" },
};

export function rotuloDoStatus(status: string, t: (texto: string) => string = (texto) => texto): string {
  return t(STATUS[status]?.rotulo ?? status);
}

export function tomDoStatus(status: string): TomDoStatus {
  return STATUS[status]?.tom ?? "neutral";
}

// Os nós do fluxo pinado

/** Um nó como o dossiê o mostra. */
export interface NoDoDossie {
  id: string;
  tipo: FlowNode["type"];
  /** O nome que a pessoa deu ao nó no construtor. */
  rotulo: string;
  /** O que o nó faz, em uma linha, sem instrução de prompt. */
  resumo: string;
}

const TIPO_DO_NO: Record<FlowNode["type"], string> = {
  trigger: "Start",
  wait: "Wait",
  condition: "Condition",
  ai_classify: "Interpretation of the response",
  match_reply: "Response (text)",
  repeat: "Repeat",
  collect: "Question",
  skill: "Skill",
  action: "Message",
  // #1540 — não é "Mensagem": é o passo que NÃO fala com o cliente.
  internal_task: "Internal reminder",
  // #2065 — as duas ações que também não falam com o cliente.
  move_lead: "Move in the pipeline",
  edit_lead_tag: "Edit tag",
  end: "End",
};

const DESFECHO: Record<string, string> = {
  converted: "converted",
  replied: "replied",
  exhausted: "ran out of attempts",
  opted_out: "asked to stop",
  handoff: "passed to a person",
  custom: "own outcome",
};

/** O rótulo do tipo, para o cabeçalho do passo. */
export function tipoDoNo(tipo: FlowNode["type"]): string {
  return TIPO_DO_NO[tipo] ?? "Step";
}

export function resumoDoNo(node: FlowNode): NoDoDossie {
  const base = { id: node.id, tipo: node.type, rotulo: node.label };
  switch (node.type) {
    case "trigger":
      return { ...base, resumo: "where the follow-up begins" };
    case "wait":
      return {
        ...base,
        resumo:
          node.config.mode === "fixed"
            ? `waits ${duracaoLegivel(node.config.duration_ms)}${node.config.ate_o_horario ? " and only finishes during business hours" : ""}`
            : `adaptive wait, between ${duracaoLegivel(node.config.min_ms)} and ${duracaoLegivel(node.config.max_ms)}`,
      };
    case "condition":
      return {
        ...base,
        resumo: `checks ${node.config.checks.length} ${node.config.checks.length === 1 ? "condition" : "conditions"} of the deal`,
      };
    case "ai_classify":
      return { ...base, resumo: `classifies the reply as: ${node.config.classes.join(", ")}` };
    case "match_reply":
      return {
        ...base,
        resumo: `matches the reply against: ${node.config.branches.map((b) => b.label).join(", ")}`,
      };
    case "repeat":
      return {
        ...base,
        resumo: `repeats up to ${node.config.max_count} rounds depending on the reply`,
      };
    case "collect":
      return {
        ...base,
        resumo: `asks "${node.config.label}" (field ${node.config.key})`,
      };
    case "skill":
      return { ...base, resumo: `loads the skill ${node.config.skill_name}` };
    case "action":
      return {
        ...base,
        resumo:
          node.config.mode === "ai_message"
            ? "the agent writes and sends the message"
            : node.config.mode === "text"
              ? "sends a fixed text"
              : "sends a ready-made template message",
      };
    case "internal_task": {
      const prazo = node.config.vence_em_dias === 0 ? "today" : `in ${node.config.vence_em_dias} day(s)`;
      return { ...base, resumo: `creates the task "${node.config.titulo}" for ${prazo} — with no message to the customer` };
    }
    case "move_lead":
      return { ...base, resumo: "moves the card to another pipeline stage — with no message to the customer" };
    case "edit_lead_tag":
      return {
        ...base,
        resumo: node.config.tags.length
          ? `saves the tag(s) ${node.config.tags.join(", ")} on the lead — with no message to the customer`
          : "saves a tag on the lead, with no destination chosen yet — with no message to the customer",
      };
    case "end":
      return { ...base, resumo: `ends — ${DESFECHO[node.config.outcome] ?? node.config.outcome}` };
  }
}

/** Quando este caminho é seguido — o que a pessoa lê ao escolher um ramo para pular. */
export function rotuloDaAresta(edge: FlowEdge, origem?: FlowNode, nomes: NomesDeValor = {}): string {
  const c = edge.condition;
  if (c.type === "always") {
    // Num nó com saídas específicas, o escape não é o "caminho normal": é o que
    // sobra quando nenhuma das outras serve.
    return origem !== undefined && nodeBranches(origem).length > 1
      ? FRASE_DE_OUTROS_CASOS
      : RAMOS_RESERVADOS_EM_FRASE[FALLBACK_BRANCH_ID];
  }
  if (c.type === "cond_result") {
    return RAMOS_RESERVADOS_EM_FRASE[c.value ? CONDITION_TRUE_BRANCH_ID : CONDITION_FALSE_BRANCH_ID];
  }
  // v1: a classe é o próprio identificador do ramo.
  if (c.type === "class_match") {
    return c.value === NO_REPLY_BRANCH_ID
      ? RAMOS_RESERVADOS_EM_FRASE[NO_REPLY_BRANCH_ID]
      : fraseDaClasse(c.value);
  }

  // v2: reservado tem frase própria; declarado precisa do NÓ, porque é lá que a
  // identidade do ramo mora — e o molde depende do tipo do nó (classe da IA e …
  return fraseDoRamo(c.branch_id) ?? fraseDoRamoDeclarado(origem, c.branch_id, nomes);
}

const RAMO_SEM_NOME = "through an unnamed path";

/** O molde certo para o ramo que o usuário declarou, escolhido pelo tipo do nó. */
function fraseDoRamoDeclarado(origem: FlowNode | undefined, branchId: string, nomes: NomesDeValor): string {
  if (!origem) return RAMO_SEM_NOME;

  if (origem.type === "ai_classify") {
    const label = origem.config.branches?.find((b) => b.id === branchId)?.label;
    return label ? fraseDaClasse(label) : RAMO_SEM_NOME;
  }

  if (origem.type === "match_reply") {
    const label = origem.config.branches.find((b) => b.id === branchId)?.label;
    return label ? `when the reply matches “${label}”` : RAMO_SEM_NOME;
  }

  if (origem.type === "condition") {
    const check = origem.config.checks.find((c) => c.id === branchId);
    if (!check) return RAMO_SEM_NOME;
    // Regra batizada usa o nome que a pessoa deu; sem nome, a condição por
    // extenso — `regra-2` na tela do operador é o que o vocabulário proíbe.
    return check.label
      ? fraseDaRegraNomeada(check.label)
      : fraseDaRegraSemNome(check.field, check.op, check.value, nomes);
  }

  return RAMO_SEM_NOME;
}

/** O nó como aparece numa frase; id cru quando ele não está mais no grafo pinado. */
export function refDoNo(nodeId: string | null, nos: Record<string, NoDoDossie>): string {
  if (!nodeId) return "no associated step";
  const no = nos[nodeId];
  // ⚠️ AQUI o id CRU aparece de propósito, e não contradiz a regra do ramo.
  return no ? no.rotulo : `step ${nodeId} (no longer exists in this flow)`;
}

// Os eventos

export interface EventoDeEnrollment {
  id: string;
  node_id: string | null;
  event_type: string;
  payload: Record<string, unknown>;
  created_at: string;
}

export interface EventoLegivel {
  /** O QUE aconteceu. */
  titulo: string;
  /** O detalhe — destino, classe, prazo, erro. `null` quando não há o que dizer. */
  detalhe: string | null;
  /** ONDE aconteceu (o nó), sempre presente. */
  onde: string;
  /** Quem provocou: o motor, uma pessoa, o cliente. Decide a forma do marcador. */
  autor: "motor" | "pessoa" | "cliente";
}

function texto(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v.trim() : null;
}

function quandoLegivel(iso: unknown, idioma: string): string | null {
  const s = texto(iso);
  if (!s) return null;
  const t = Date.parse(s);
  if (Number.isNaN(t)) return null;
  return new Intl.DateTimeFormat(idioma, {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(t));
}

/** O passo do motor virado frase. */
export function descreveEvento(
  evento: EventoDeEnrollment,
  nos: Record<string, NoDoDossie>,
  idioma: string,
): EventoLegivel {
  // `idioma` por PARÂMETRO, não por hook: este módulo é puro e roda também
  // fora de componente.
  const onde = refDoNo(evento.node_id, nos);
  const p = evento.payload ?? {};
  const motor = { onde, autor: "motor" as const };
  const pessoa = { onde, autor: "pessoa" as const };
  const cliente = { onde, autor: "cliente" as const };

  switch (evento.event_type) {
    case "node_advanced":
      // Com `class`, o avanço É a classificação que o motor decidiu: a carência
      // do classificar venceu sem resposta. "Seguiu em frente" esconderia o porquê.
      if (texto(p.class) === NO_REPLY_BRANCH_ID) {
        return {
          titulo: "The client didn't reply within the time limit",
          detalhe: `went to ${refDoNo(texto(p.next_node_id), nos)}`,
          ...motor,
        };
      }
      return { titulo: "Moved forward", detalhe: `went to ${refDoNo(texto(p.next_node_id), nos)}`, ...motor };
    case "wait_started": {
      const ate = quandoLegivel(p.next_eval_at, idioma);
      const modo = texto(p.mode) === "smart" ? " (time chosen by the agent)" : "";
      return { titulo: "Started waiting", detalhe: ate ? `looks again at ${ate}${modo}` : null, ...motor };
    }
    case "turn_enqueued":
      // O MESMO event_type serve a dois pedidos diferentes, e o `purpose` no
      // payload é o que os separa.
      return texto(p.purpose) === "plan_timing"
        ? { titulo: "Asked the agent to plan the wait times", detalhe: null, ...motor }
        : { titulo: "Asked the agent to write the message", detalhe: null, ...motor };
    case "classify_enqueued":
      return { titulo: "Asked the agent to interpret the response", detalhe: null, ...motor };
    case "classify_waiting": {
      // Esperar NÃO é travar: o agente olhou, o cliente ainda não respondeu, e o
      // passo segue aberto até o prazo que a pessoa configurou no nó.
      const ate = quandoLegivel(p.until, idioma);
      return {
        titulo: "Waiting for the client's reply",
        detalhe: ate ? `if they don't reply by ${ate}, the flow continues without the reply` : null,
        ...motor,
      };
    }
    case "action_recheck": {
      const ate = quandoLegivel(p.next_eval_at, idioma);
      return {
        titulo: "Checked whether the message had already gone out",
        detalhe: ate ? `checks again at ${ate}` : null,
        ...motor,
      };
    }
    case "action_deferred": {
      // Adiar NÃO é falhar, e o dossiê tem de dizer isso com todas as letras:
      const ate = quandoLegivel(p.until, idioma);
      return {
        titulo: "Held the sending until the allowed time",
        detalhe: ate ? `the window was closed; sends at ${ate}` : "the window was closed",
        ...motor,
      };
    }
    case "condition_revalidated": {
      // O operador tem de ler ISTO e não "o fluxo parou": o envio não saiu
      // porque a condição que ele desenhou deixou de valer enquanto a espera …
      return {
        titulo: "Didn't send: the condition no longer held at sending time",
        detalhe:
          p.esperado === true
            ? "the path had been «Yes» and the rule now answers «No»"
            : "the path had been «No» and the rule now answers «Yes»",
        ...motor,
      };
    }
    case "turn_discarded": {
      // Duas origens, um event_type: a suspensão da CONTA (migration 0501) e o
      // descarte durante a PAUSA da INSCRIÇÃO (#2262).
      if (texto(p.motivo) === "inscricao_pausada") {
        return {
          titulo: "This step's send was discarded because the enrollment is paused",
          detalhe: "goes out in a new send when the enrollment is resumed",
          ...motor,
        };
      }
      // A suspensão da conta tirou o turno da fila antes de ele rodar
      // (migration 0501).
      return {
        titulo: "This step's send was discarded because the account was suspended",
        detalhe: "goes out in a new send when the account is reactivated",
        ...motor,
      };
    }
    case "held_by_return": {
      // Como o adiamento pela janela: segurar NÃO é falhar. Sem esta linha o
      // operador veria o fluxo parado por dias sem saber que ele está esperando …
      const ate = quandoLegivel(p.next_eval_at, idioma);
      return {
        titulo: "Held the flow due to a scheduled follow-up",
        detalhe: ate ? `moves again at ${ate}, after the follow-up` : null,
        ...motor,
      };
    }
    case "action_sent":
      return { titulo: "Message sent", detalhe: null, ...motor };
    case "ai_classified":
      return {
        titulo: "The agent interpreted the response",
        detalhe: texto(p.class) ? `classified as “${texto(p.class)}”` : null,
        ...motor,
      };
    case "flow_completed": {
      const desfecho = texto(p.outcome);
      const nota = texto(p.cancel_reason);
      return {
        titulo: "Flow completed",
        detalhe: desfecho ? (DESFECHO[desfecho] ?? desfecho) : nota,
        ...motor,
      };
    }
    case "flow_dead":
      return { titulo: "The flow stopped trying", detalhe: texto(p.reason), ...motor };
    case "node_failed":
      return { titulo: "Failed at this step", detalhe: texto(p.error), ...motor };
    case "move_lead_failed":
      // O card NÃO andou: o motor foi recusado ao mover (ex.: etapa de perda
      // sem motivo) e o fluxo seguiu.
      return {
        titulo: "Couldn't move the card to the chosen stage",
        detalhe: texto(p.error) ?? texto(p.codigo),
        ...motor,
      };
    case "waiting_for_taken_slot":
      // A espera "imune à resposta" libera a vaga do contato; outro fluxo entrou
      // nela enquanto esta dormia.
      return {
        titulo: "Waiting for the other follow-up on this contact to finish",
        detalhe: "tries again every hour, for up to 7 days",
        ...motor,
      };
    case "gave_up_taken_slot":
      // A espera pela vaga estourou o limite: o retorno foi cancelado, e o
      // cancelamento saiu na Central com aviso.
      return {
        titulo: "Cancelled: another follow-up held the contact for 7 days",
        detalhe: "waited 7 days for the other follow-up on this contact to finish",
        ...motor,
      };
    case "inbound_woke":
      return { titulo: "The client responded — the flow woke up right away", detalhe: null, ...cliente };
    case "reactivity_replied":
      return { titulo: "Ended because the client responded", detalhe: null, ...cliente };
    case "reactivity_opted_out":
      return { titulo: "Ended because the client asked to stop", detalhe: null, ...cliente };
    case "cancelled_sem_interesse":
      // `lib/followup/encerrar-pela-recusa.ts`: a retomada da prospecção não fala de
      // novo com quem disse que não tem interesse.
      return { titulo: "Ended because the client said they are not interested", detalhe: null, ...cliente };
    case "reactivity_handoff_cancel":
      return { titulo: "Ended because a person took over the conversation", detalhe: null, ...pessoa };
    case "handoff_paused":
      return { titulo: "Paused because a person took over the conversation", detalhe: null, ...pessoa };
    case "handoff_resumed":
      return { titulo: "Resumed: support went back to the agent", detalhe: null, ...motor };
    case "timing_plan_decidido": {
      const quantas = Object.keys((p.esperas as Record<string, unknown> | undefined) ?? {}).length;
      return {
        titulo: "The agent decided how long to wait at each step",
        detalhe: quantas > 0 ? `${quantas} ${quantas === 1 ? "planned wait" : "planned waits"}` : null,
        ...motor,
      };
    }
    case "timing_plan_desistido":
      // Seguir sem plano é um FATO, não a ausência de um: cada espera cai no
      // máximo, e quem lê o dossiê precisa saber por que o fluxo ficou lento.
      return {
        titulo: "Continued without the timing plan",
        detalhe: "the agent didn't respond in time; each wait uses the configured maximum",
        ...motor,
      };
    case "turn_skipped":
      return { titulo: "Follow-up ended with no new send", detalhe: texto(p.reason), ...motor };
    case "cancelled_manual":
      return { titulo: "Canceled by a team member", detalhe: null, ...pessoa };
    case "replaced_by_rule":
      // `start_message_flow` com `replace_live_flow`: outra regra pôs o contato
      // num fluxo diferente. O nome da regra é o que a pessoa procura na tela.
      return {
        titulo: "Ended because an automation put it in another flow",
        detalhe: texto(p.rule_name),
        ...motor,
      };
    case "paused_manual":
      return { titulo: "Paused by a team member", detalhe: texto(p.motivo), ...pessoa };
    case "resumed_manual": {
      const volta = quandoLegivel(p.next_eval_at, idioma);
      return { titulo: "Resumed by a team member", detalhe: volta ? `moves again at ${volta}` : null, ...pessoa };
    }
    case "snoozed_manual": {
      const para = quandoLegivel(p.next_eval_at, idioma);
      return { titulo: "Postponed by a team member", detalhe: para ? `postponed to ${para}` : null, ...pessoa };
    }
    case "skipped_manual":
      return {
        titulo: "Step skipped by a team member",
        detalhe: `went on to ${refDoNo(texto(p.next_node_id), nos)}`,
        ...pessoa,
      };
    // As linhas de PROVENIÊNCIA são a primeira coisa que o operador procura ao
    // abrir um dossiê, e as três abaixo caíam no `default` — apareciam como …
    case "enrolled_by_stage_change":
      return {
        titulo: "Started because the deal entered a stage",
        detalhe: "the stage chosen in this flow's trigger",
        ...motor,
      };
    case "enrolled_by_case_opened":
      return {
        titulo: "Started because the agent asked a human for help",
        // `source` separa o caso que o agente DECIDIU abrir daquele que uma
        // trava do sistema abriu sozinha.
        detalhe:
          texto(p.source) === "guardrail_autofallback"
            ? "the case was opened by a safety guardrail, not by the agent's decision"
            : "the agent opened a support case",
        ...motor,
      };
    case "enrolled_by_lead_created":
      return {
        titulo: "Started because the deal was created",
        detalhe: "the card was just created",
        ...motor,
      };
    case "enrolled_by_inbound_after_silence":
      return {
        titulo: "Started because the customer wrote again",
        detalhe: "after the silence time chosen in this flow's trigger",
        ...motor,
      };
    case "cancelled_by_case_closed":
      return {
        titulo: "Canceled because the case was resolved",
        detalhe: "the follow-up existed for that case and stopped along with it",
        ...motor,
      };
    // O vínculo do negócio (#3363): a execução do roteiro passou a ter um card
    // EXPLÍCITO, e o roteiro continua nele até terminar.
    case "roteiro_negocio":
      return {
        titulo: "Script's deal set",
        detalhe: "this script's answers go to this deal until it finishes",
        ...motor,
      };
    case "cancelled_by_stage_change":
      return {
        titulo: "Canceled because the deal left the stage",
        // Sem nome de etapa no detalhe de propósito: o payload guarda o
        // `to_stage_id`, e um uuid na tela é pior que a frase cobrindo o caso.
        detalhe: "the touch belonged to the stage that armed this flow, and the card left it",
        ...motor,
      };
    default:
      return { titulo: "Step logged by the engine", detalhe: `code: ${evento.event_type}`, ...motor };
  }
}
