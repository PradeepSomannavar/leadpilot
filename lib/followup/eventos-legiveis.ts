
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




export function duracaoLegivel(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "undefined time";
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return "less than a minute";
  if (minutes < 60) return `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
  const hours = minutes / 60;
  if (hours < 24) {
    const h = Number.isInteger(hours) ? hours : Math.round(hours * 10) / 10;
    return `${h} ${h === 1 ? "hour" : "hours"}`;
  }
  const days = hours / 24;
  const d = Number.isInteger(days) ? days : Math.round(days * 10) / 10;
  return `${d} ${d === 1 ? "day" : "days"}`;
}




export type TomDoStatus = "neutral" | "success" | "warning" | "error" | "info";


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


  agendada: { rotulo: "Scheduled", tom: "info" },
  "concluída": { rotulo: "Completed", tom: "neutral" },
  cancelada: { rotulo: "Canceled", tom: "neutral" },

  "não disparada": { rotulo: "Not triggered", tom: "warning" },
};

export function rotuloDoStatus(status: string, t: (text: string) => string = (textLocal) => textLocal): string {
  return t(STATUS[status]?.rotulo ?? status);
}

export function tomDoStatus(status: string): TomDoStatus {
  return STATUS[status]?.tom ?? "neutral";
}




export interface NoDoDossie {
  id: string;
  tipo: FlowNode["type"];

  rotulo: string;

  resumo: string;
}

const TYPE_OF_IN: Record<FlowNode["type"], string> = {
  trigger: "Start",
  wait: "Wait",
  condition: "Condition",
  ai_classify: "Interpretation of the response",
  match_reply: "Response (text)",
  repeat: "Repeat",
  collect: "Question",
  skill: "Skill",
  action: "Message",

  internal_task: "Internal reminder",

  move_lead: "Move in the pipeline",
  edit_lead_tag: "Edit tag",
  end: "End",
};

const OUTCOME: Record<string, string> = {
  converted: "converted",
  replied: "replied",
  exhausted: "ran out of attempts",
  opted_out: "asked to stop",
  handoff: "passed to a person",
  custom: "own outcome",
};


export function tipoDoNo(typeLocal: FlowNode["type"]): string {
  return TYPE_OF_IN[typeLocal] ?? "Step";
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
      const deadline = node.config.vence_em_dias === 0 ? "today" : `in ${node.config.vence_em_dias} day(s)`;
      return { ...base, resumo: `creates the task "${node.config.titulo}" for ${deadline} — with no message to the customer` };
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
      return { ...base, resumo: `ends — ${OUTCOME[node.config.outcome] ?? node.config.outcome}` };
  }
}


export function rotuloDaAresta(edge: FlowEdge, origin?: FlowNode, names: NomesDeValor = {}): string {
  const c = edge.condition;
  if (c.type === "always") {


    return origin !== undefined && nodeBranches(origin).length > 1
      ? FRASE_DE_OUTROS_CASOS
      : RAMOS_RESERVADOS_EM_FRASE[FALLBACK_BRANCH_ID];
  }
  if (c.type === "cond_result") {
    return RAMOS_RESERVADOS_EM_FRASE[c.value ? CONDITION_TRUE_BRANCH_ID : CONDITION_FALSE_BRANCH_ID];
  }

  if (c.type === "class_match") {
    return c.value === NO_REPLY_BRANCH_ID
      ? RAMOS_RESERVADOS_EM_FRASE[NO_REPLY_BRANCH_ID]
      : fraseDaClasse(c.value);
  }



  return fraseDoRamo(c.branch_id) ?? phraseOfBranchDeclared(origin, c.branch_id, names);
}

const BRANCH_WITHOUT_NAME = "through an unnamed path";


function phraseOfBranchDeclared(originLocal: FlowNode | undefined, branchId: string, namesLocal: NomesDeValor): string {
  if (!originLocal) return BRANCH_WITHOUT_NAME;

  if (originLocal.type === "ai_classify") {
    const label = originLocal.config.branches?.find((b) => b.id === branchId)?.label;
    return label ? fraseDaClasse(label) : BRANCH_WITHOUT_NAME;
  }

  if (originLocal.type === "match_reply") {
    const label = originLocal.config.branches.find((b) => b.id === branchId)?.label;
    return label ? `when the reply matches “${label}”` : BRANCH_WITHOUT_NAME;
  }

  if (originLocal.type === "condition") {
    const check = originLocal.config.checks.find((c) => c.id === branchId);
    if (!check) return BRANCH_WITHOUT_NAME;


    return check.label
      ? fraseDaRegraNomeada(check.label)
      : fraseDaRegraSemNome(check.field, check.op, check.value, namesLocal);
  }

  return BRANCH_WITHOUT_NAME;
}


export function refDoNo(nodeId: string | null, nodes: Record<string, NoDoDossie>): string {
  if (!nodeId) return "no associated step";
  const no = nodes[nodeId];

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

  detalhe: string | null;

  onde: string;

  autor: "motor" | "pessoa" | "cliente";
}

function textLocal2(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v.trim() : null;
}

function whenReadable(iso: unknown, language: string): string | null {
  const s = textLocal2(iso);
  if (!s) return null;
  const t = Date.parse(s);
  if (Number.isNaN(t)) return null;
  return new Intl.DateTimeFormat(language, {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(t));
}


export function descreveEvento(
  event: EventoDeEnrollment,
  nodesLocal: Record<string, NoDoDossie>,
  languageLocal: string,
): EventoLegivel {


  const where = refDoNo(event.node_id, nodesLocal);
  const p = event.payload ?? {};
  const engine = { onde: where, autor: "motor" as const };
  const person = { onde: where, autor: "pessoa" as const };
  const customer = { onde: where, autor: "cliente" as const };

  switch (event.event_type) {
    case "node_advanced":


      if (textLocal2(p.class) === NO_REPLY_BRANCH_ID) {
        return {
          titulo: "The client didn't reply within the time limit",
          detalhe: `went to ${refDoNo(textLocal2(p.next_node_id), nodesLocal)}`,
          ...engine,
        };
      }
      return { titulo: "Moved forward", detalhe: `went to ${refDoNo(textLocal2(p.next_node_id), nodesLocal)}`, ...engine };
    case "wait_started": {
      const untilLocal = whenReadable(p.next_eval_at, languageLocal);
      const modeLocal = textLocal2(p.mode) === "smart" ? " (time chosen by the agent)" : "";
      return { titulo: "Started waiting", detalhe: untilLocal ? `looks again at ${untilLocal}${modeLocal}` : null, ...engine };
    }
    case "turn_enqueued":


      return textLocal2(p.purpose) === "plan_timing"
        ? { titulo: "Asked the agent to plan the wait times", detalhe: null, ...engine }
        : { titulo: "Asked the agent to write the message", detalhe: null, ...engine };
    case "classify_enqueued":
      return { titulo: "Asked the agent to interpret the response", detalhe: null, ...engine };
    case "classify_waiting": {


      const untilLocal2 = whenReadable(p.until, languageLocal);
      return {
        titulo: "Waiting for the client's reply",
        detalhe: untilLocal2 ? `if they don't reply by ${untilLocal2}, the flow continues without the reply` : null,
        ...engine,
      };
    }
    case "action_recheck": {
      const untilLocal3 = whenReadable(p.next_eval_at, languageLocal);
      return {
        titulo: "Checked whether the message had already gone out",
        detalhe: untilLocal3 ? `checks again at ${untilLocal3}` : null,
        ...engine,
      };
    }
    case "action_deferred": {

      const untilLocal4 = whenReadable(p.until, languageLocal);
      return {
        titulo: "Held the sending until the allowed time",
        detalhe: untilLocal4 ? `the window was closed; sends at ${untilLocal4}` : "the window was closed",
        ...engine,
      };
    }
    case "condition_revalidated": {


      return {
        titulo: "Didn't send: the condition no longer held at sending time",
        detalhe:
          p.esperado === true
            ? "the path had been «Yes» and the rule now answers «No»"
            : "the path had been «No» and the rule now answers «Yes»",
        ...engine,
      };
    }
    case "turn_discarded": {


      if (textLocal2(p.motivo) === "inscricao_pausada") {
        return {
          titulo: "This step's send was discarded because the enrollment is paused",
          detalhe: "goes out in a new send when the enrollment is resumed",
          ...engine,
        };
      }


      return {
        titulo: "This step's send was discarded because the account was suspended",
        detalhe: "goes out in a new send when the account is reactivated",
        ...engine,
      };
    }
    case "held_by_return": {


      const untilLocal5 = whenReadable(p.next_eval_at, languageLocal);
      return {
        titulo: "Held the flow due to a scheduled follow-up",
        detalhe: untilLocal5 ? `moves again at ${untilLocal5}, after the follow-up` : null,
        ...engine,
      };
    }
    case "action_sent":
      return { titulo: "Message sent", detalhe: null, ...engine };
    case "ai_classified":
      return {
        titulo: "The agent interpreted the response",
        detalhe: textLocal2(p.class) ? `classified as “${textLocal2(p.class)}”` : null,
        ...engine,
      };
    case "flow_completed": {
      const outcomeLocal = textLocal2(p.outcome);
      const note = textLocal2(p.cancel_reason);
      return {
        titulo: "Flow completed",
        detalhe: outcomeLocal ? (OUTCOME[outcomeLocal] ?? outcomeLocal) : note,
        ...engine,
      };
    }
    case "flow_dead":
      return { titulo: "The flow stopped trying", detalhe: textLocal2(p.reason), ...engine };
    case "node_failed":
      return { titulo: "Failed at this step", detalhe: textLocal2(p.error), ...engine };
    case "move_lead_failed":


      return {
        titulo: "Couldn't move the card to the chosen stage",
        detalhe: textLocal2(p.error) ?? textLocal2(p.codigo),
        ...engine,
      };
    case "waiting_for_taken_slot":


      return {
        titulo: "Waiting for the other follow-up on this contact to finish",
        detalhe: "tries again every hour, for up to 7 days",
        ...engine,
      };
    case "gave_up_taken_slot":


      return {
        titulo: "Cancelled: another follow-up held the contact for 7 days",
        detalhe: "waited 7 days for the other follow-up on this contact to finish",
        ...engine,
      };
    case "inbound_woke":
      return { titulo: "The client responded — the flow woke up right away", detalhe: null, ...customer };
    case "reactivity_replied":
      return { titulo: "Ended because the client responded", detalhe: null, ...customer };
    case "reactivity_opted_out":
      return { titulo: "Ended because the client asked to stop", detalhe: null, ...customer };
    case "cancelled_sem_interesse":


      return { titulo: "Ended because the client said they are not interested", detalhe: null, ...customer };
    case "reactivity_handoff_cancel":
      return { titulo: "Ended because a person took over the conversation", detalhe: null, ...person };
    case "handoff_paused":
      return { titulo: "Paused because a person took over the conversation", detalhe: null, ...person };
    case "handoff_resumed":
      return { titulo: "Resumed: support went back to the agent", detalhe: null, ...engine };
    case "timing_plan_decidido": {
      const howMany = Object.keys((p.esperas as Record<string, unknown> | undefined) ?? {}).length;
      return {
        titulo: "The agent decided how long to wait at each step",
        detalhe: howMany > 0 ? `${howMany} ${howMany === 1 ? "planned wait" : "planned waits"}` : null,
        ...engine,
      };
    }
    case "timing_plan_desistido":


      return {
        titulo: "Continued without the timing plan",
        detalhe: "the agent didn't respond in time; each wait uses the configured maximum",
        ...engine,
      };
    case "turn_skipped":
      return { titulo: "Follow-up ended with no new send", detalhe: textLocal2(p.reason), ...engine };
    case "cancelled_manual":
      return { titulo: "Canceled by a team member", detalhe: null, ...person };
    case "replaced_by_rule":


      return {
        titulo: "Ended because an automation put it in another flow",
        detalhe: textLocal2(p.rule_name),
        ...engine,
      };
    case "paused_manual":
      return { titulo: "Paused by a team member", detalhe: textLocal2(p.motivo), ...person };
    case "resumed_manual": {
      const returnValue = whenReadable(p.next_eval_at, languageLocal);
      return { titulo: "Resumed by a team member", detalhe: returnValue ? `moves again at ${returnValue}` : null, ...person };
    }
    case "snoozed_manual": {
      const forValue = whenReadable(p.next_eval_at, languageLocal);
      return { titulo: "Postponed by a team member", detalhe: forValue ? `postponed to ${forValue}` : null, ...person };
    }
    case "skipped_manual":
      return {
        titulo: "Step skipped by a team member",
        detalhe: `went on to ${refDoNo(textLocal2(p.next_node_id), nodesLocal)}`,
        ...person,
      };


    case "enrolled_by_stage_change":
      return {
        titulo: "Started because the deal entered a stage",
        detalhe: "the stage chosen in this flow's trigger",
        ...engine,
      };
    case "enrolled_by_case_opened":
      return {
        titulo: "Started because the agent asked a human for help",


        detalhe:
          textLocal2(p.source) === "guardrail_autofallback"
            ? "the case was opened by a safety guardrail, not by the agent's decision"
            : "the agent opened a support case",
        ...engine,
      };
    case "enrolled_by_lead_created":
      return {
        titulo: "Started because the deal was created",
        detalhe: "the card was just created",
        ...engine,
      };
    case "enrolled_by_inbound_after_silence":
      return {
        titulo: "Started because the customer wrote again",
        detalhe: "after the silence time chosen in this flow's trigger",
        ...engine,
      };
    case "cancelled_by_case_closed":
      return {
        titulo: "Canceled because the case was resolved",
        detalhe: "the follow-up existed for that case and stopped along with it",
        ...engine,
      };


    case "roteiro_negocio":
      return {
        titulo: "Script's deal set",
        detalhe: "this script's answers go to this deal until it finishes",
        ...engine,
      };
    case "cancelled_by_stage_change":
      return {
        titulo: "Canceled because the deal left the stage",


        detalhe: "the touch belonged to the stage that armed this flow, and the card left it",
        ...engine,
      };
    default:
      return { titulo: "Step logged by the engine", detalhe: `code: ${event.event_type}`, ...engine };
  }
}
