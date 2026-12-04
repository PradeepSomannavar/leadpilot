
import type { z } from "zod";
import type { PrioridadeDaTarefa } from "@/lib/tarefas/tipos";

import type { TriggerConfig } from "./api-schemas";
import { conditionLabel } from "./edge-condition-options";
import {
  CONDITION_FALSE_BRANCH_ID,
  CONDITION_TRUE_BRANCH_ID,
  FALLBACK_BRANCH_ID,
  NO_REPLY_BRANCH_ID,
  REPEAT_BODY_BRANCH_ID,
  REPEAT_DONE_BRANCH_ID,
  type RESERVED_BRANCH_IDS,
  type actionConfigSchema,
  type aiClassifyConfigSchema,
  type conditionConfigSchema,
  type contactFlowFieldTypeSchema,
  type DestinoDaResposta,
  type endConfigSchema,
  type waitConfigSchema,
} from "./graph-schema";
import type { EnrollmentOutcome, EnrollmentStatus } from "./node-handlers";
import type { BaseDaPausa } from "./pausa-de-reentrada";

type ConditionConfig = z.infer<typeof conditionConfigSchema>;
type Check = ConditionConfig["checks"][number];

export type CampoDaCondicao = Check["field"];
export type OperadorDaCondicao = Check["op"];
export type Combinador = ConditionConfig["combinator"];
export type ModoDeRamificacao = NonNullable<ConditionConfig["branching"]>;
export type RamoReservado = (typeof RESERVED_BRANCH_IDS)[number];
export type AlvoDaClassificacao = z.infer<typeof aiClassifyConfigSchema>["target"];
export type ResultadoDoFim = z.infer<typeof endConfigSchema>["outcome"];
export type ModoDeEspera = z.infer<typeof waitConfigSchema>["mode"];
export type ModoDaAcao = z.infer<typeof actionConfigSchema>["mode"];
export type TipoDeCampo = z.infer<typeof contactFlowFieldTypeSchema>;
export type TipoDeGatilho = TriggerConfig["kind"];


export function opcoes<K extends string>(mapLocal: Record<K, string>): ReadonlyArray<{ valor: K; rotulo: string }> {
  return (Object.keys(mapLocal) as K[]).map((valor) => ({ valor, rotulo: mapLocal[valor] }));
}




export type TipoDeValor = "etapa" | "etiqueta" | "numero" | "texto" | "dias";

export interface CampoDeCondicao {
  rotulo: string;
  tipoDeValor: TipoDeValor;
}

export const CAMPOS_DA_CONDICAO: Record<CampoDaCondicao, CampoDeCondicao> = {
  lead_stage: { rotulo: "Pipeline stage", tipoDeValor: "etapa" },
  tag: { rotulo: "Contact tag", tipoDeValor: "etiqueta" },
  steps_taken: { rotulo: "Steps already taken in the flow", tipoDeValor: "numero" },
  last_outcome: { rotulo: "Outcome of the previous step", tipoDeValor: "texto" },


  lead_date: { rotulo: "Date from a deal field", tipoDeValor: "dias" },
};



export interface Comparador {

  rotulo: string;

  frase: (valor: string | number) => string;

  oferecido: boolean;

  aviso?: string;
}

const NOTICE_ONLY_NUMBER =
  "Comparing greater/less than only works with numbers. As it stands, this condition is never true.";
const NOTICE_ONLY_TEXT = "“Contains” only works with text. With a number, this condition is never true.";


export const VALOR_A_PREENCHER = "(to be filled in)";


export const ETAPA_NAO_ENCONTRADA = "(not found)";

const withoutValue = (valor: string | number): boolean => String(valor).trim() === "";


const quotes = (valor: string | number): string =>
  withoutValue(valor) ? VALOR_A_PREENCHER : valor === ETAPA_NAO_ENCONTRADA ? valor : `“${valor}”`;

const FORM_OF_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;


export function temFormaDeId(valor: string | number): boolean {
  return FORM_OF_ID.test(String(valor).trim());
}

function steps(valor: string | number): string {
  if (withoutValue(valor)) return `${VALOR_A_PREENCHER} steps`;
  const n = Number(valor);
  return Number.isFinite(n) && Math.abs(n) === 1 ? `${valor} step` : `${valor} steps`;
}


const NOTICE_DATA_REQUESTS_DEADLINE =
  "The date rule compares a DEADLINE IN DAYS, not a value: use «passed at least» or «is due in».";


function daysInWords(valor: string | number): string {
  const n = Number(valor);
  return Number.isFinite(n) && Math.abs(n) === 1 ? `${valor} day` : `${valor} days`;
}

const NOTICE_ONLY_DATA =
  "«passed at least» and «is due in» only exist for the date rule on a deal field.";

const COMPARATORS: Record<CampoDaCondicao, Record<OperadorDaCondicao, Comparador>> = {
  lead_stage: {
    eq: {
      rotulo: "is in the stage",
      frase: (v) => `The lead is in stage ${quotes(v)}`,
      oferecido: true,
    },
    neq: {
      rotulo: "is not in the stage",
      frase: (v) => `The lead isn't in stage ${quotes(v)}`,
      oferecido: true,
    },
    contains: {
      rotulo: "contains",
      frase: (v) => `The lead's stage identifier contains ${quotes(v)}`,
      oferecido: false,
      aviso:
        "The stage is compared by its internal identifier, not by its name — choose the stage instead of typing part of it.",
    },
    gte: {
      rotulo: "is at least",
      frase: (v) => `The lead's stage is at least ${quotes(v)}`,
      oferecido: false,
      aviso: NOTICE_ONLY_NUMBER,
    },
    lte: {
      rotulo: "is at most",
      frase: (v) => `The lead's stage is at most ${quotes(v)}`,
      oferecido: false,
      aviso: NOTICE_ONLY_NUMBER,
    },
    passou_ha: {
      rotulo: "passed",
      frase: () => "The lead's stage — date rule applied to a field that isn't a date",
      oferecido: false,
      aviso: NOTICE_ONLY_DATA,
    },
    falta_para: {
      rotulo: "falta",
      frase: () => "The lead's stage — date rule applied to a field that isn't a date",
      oferecido: false,
      aviso: NOTICE_ONLY_DATA,
    },
  },
  tag: {

    eq: {
      rotulo: "has the tag",
      frase: (v) => `The contact has the tag ${quotes(v)}`,
      oferecido: true,
    },
    neq: {
      rotulo: "doesn't have the tag",
      frase: (v) => `The contact doesn't have the tag ${quotes(v)}`,
      oferecido: true,
    },
    contains: {


      rotulo: "has the tag",
      frase: (v) => `The contact has the tag ${quotes(v)}`,
      oferecido: false,
    },
    gte: {
      rotulo: "is at least",
      frase: (v) => `The contact's tag is at least ${quotes(v)}`,
      oferecido: false,
      aviso: NOTICE_ONLY_NUMBER,
    },
    lte: {
      rotulo: "is at most",
      frase: (v) => `The contact's tag is at most ${quotes(v)}`,
      oferecido: false,
      aviso: NOTICE_ONLY_NUMBER,
    },
    passou_ha: {
      rotulo: "passed",
      frase: () => "The contact's tag — date rule applied to a field that isn't a date",
      oferecido: false,
      aviso: NOTICE_ONLY_DATA,
    },
    falta_para: {
      rotulo: "falta",
      frase: () => "The contact's tag — date rule applied to a field that isn't a date",
      oferecido: false,
      aviso: NOTICE_ONLY_DATA,
    },
  },
  steps_taken: {
    gte: {
      rotulo: "is at least",
      frase: (v) => `The flow has taken at least ${steps(v)}`,
      oferecido: true,
    },
    lte: {
      rotulo: "is at most",
      frase: (v) => `The flow has taken at most ${steps(v)}`,
      oferecido: true,
    },
    eq: {
      rotulo: "is exactly",
      frase: (v) => `The flow has taken exactly ${steps(v)}`,
      oferecido: true,
    },
    neq: {
      rotulo: "is not",
      frase: (v) => `The flow hasn't taken exactly ${steps(v)}`,
      oferecido: true,
    },
    contains: {
      rotulo: "contains",
      frase: (v) => `The number of steps contains ${quotes(v)}`,
      oferecido: false,
      aviso: NOTICE_ONLY_TEXT,
    },
    passou_ha: {
      rotulo: "passed",
      frase: () => "The steps taken — date rule applied to a field that isn't a date",
      oferecido: false,
      aviso: NOTICE_ONLY_DATA,
    },
    falta_para: {
      rotulo: "falta",
      frase: () => "The steps taken — date rule applied to a field that isn't a date",
      oferecido: false,
      aviso: NOTICE_ONLY_DATA,
    },
  },
  last_outcome: {
    eq: {
      rotulo: "foi",
      frase: (v) => `The previous step's outcome was ${quotes(v)}`,
      oferecido: true,
    },
    neq: {
      rotulo: "was not",
      frase: (v) => `The previous step's outcome wasn't ${quotes(v)}`,
      oferecido: true,
    },
    contains: {
      rotulo: "contains",
      frase: (v) => `The previous step's outcome contains ${quotes(v)}`,
      oferecido: true,
    },
    gte: {
      rotulo: "is at least",
      frase: (v) => `The previous step's outcome is at least ${quotes(v)}`,
      oferecido: false,
      aviso: NOTICE_ONLY_NUMBER,
    },
    lte: {
      rotulo: "is at most",
      frase: (v) => `The previous step's outcome is at most ${quotes(v)}`,
      oferecido: false,
      aviso: NOTICE_ONLY_NUMBER,
    },
    passou_ha: {
      rotulo: "passed",
      frase: () => "The previous step's outcome — date rule applied to a field that isn't a date",
      oferecido: false,
      aviso: NOTICE_ONLY_DATA,
    },
    falta_para: {
      rotulo: "falta",
      frase: () => "The previous step's outcome — date rule applied to a field that isn't a date",
      oferecido: false,
      aviso: NOTICE_ONLY_DATA,
    },
  },
  lead_date: {
    passou_ha: {
      rotulo: "passed",
      frase: (v) =>
        Number(v) === 0
          ? "The field's date is today or has already passed"
          : `The field's date passed ${daysInWords(v)} or more ago`,
      oferecido: true,
    },
    falta_para: {
      rotulo: "falta",
      frase: (v) =>
        Number(v) === 0
          ? "The field's date is today or still to come"
          : `${daysInWords(v)} or more until the field's date`,
      oferecido: true,
    },
    eq: {
      rotulo: "is equal to",
      frase: (v) => `The field's date equals ${quotes(v)}`,
      oferecido: false,
      aviso: NOTICE_DATA_REQUESTS_DEADLINE,
    },
    neq: {
      rotulo: "is different from",
      frase: (v) => `The field's date is different from ${quotes(v)}`,
      oferecido: false,
      aviso: NOTICE_DATA_REQUESTS_DEADLINE,
    },
    contains: {
      rotulo: "contains",
      frase: (v) => `The field's date contains ${quotes(v)}`,
      oferecido: false,
      aviso: NOTICE_DATA_REQUESTS_DEADLINE,
    },
    gte: {
      rotulo: "is at least",
      frase: (v) => `The field's date is at least ${quotes(v)}`,
      oferecido: false,
      aviso: NOTICE_DATA_REQUESTS_DEADLINE,
    },
    lte: {
      rotulo: "is at most",
      frase: (v) => `The field's date is at most ${quotes(v)}`,
      oferecido: false,
      aviso: NOTICE_DATA_REQUESTS_DEADLINE,
    },
  },
};


export function comparador(field: CampoDaCondicao, op: OperadorDaCondicao): Comparador {
  return COMPARATORS[field][op];
}


export function comparadoresDoCampo(
  fieldLocal: CampoDaCondicao,
): ReadonlyArray<{ op: OperadorDaCondicao; rotulo: string }> {
  return (Object.keys(COMPARATORS[fieldLocal]) as OperadorDaCondicao[])
    .filter((op) => COMPARATORS[fieldLocal][op].oferecido)
    .map((op) => ({ op, rotulo: COMPARATORS[fieldLocal][op].rotulo }));
}


export interface NomesDeValor {

  etapa?: (id: string) => string | null;
}


export function fraseDaCondicao(
  fieldLocal2: CampoDaCondicao,
  op: OperadorDaCondicao,
  valor: string | number,
  names: NomesDeValor = {},
): string {
  return comparador(fieldLocal2, op).frase(valueDisplayed(fieldLocal2, valor, names));
}

function valueDisplayed(fieldLocal3: CampoDaCondicao, valor: string | number, namesLocal: NomesDeValor): string | number {
  if (fieldLocal3 !== "lead_stage" || withoutValue(valor)) return valor;
  const textLocal = String(valor).trim();
  const name = namesLocal.etapa?.(textLocal);
  if (name) return name;


  return temFormaDeId(textLocal) ? ETAPA_NAO_ENCONTRADA : valor;
}


export function regraValeSempre(fieldLocal4: CampoDaCondicao, op: OperadorDaCondicao, valor: string | number): boolean {
  if (fieldLocal4 !== "steps_taken" || op !== "gte") return false;
  const n = Number(String(valor).trim());
  return String(valor).trim() !== "" && Number.isFinite(n) && n <= 0;
}

export const COMBINADORES: Record<Combinador, string> = {
  and: "All conditions",
  or: "Any of the conditions",
};


export const MODOS_DE_RAMIFICACAO: Record<ModoDeRamificacao, string> = {
  combined: "One exit for all rules together",
  per_check: "One exit for each rule",
};




export const FRASE_DE_OUTROS_CASOS = "in the other cases";

export const RAMOS_RESERVADOS_EM_FRASE: Record<RamoReservado, string> = {
  [FALLBACK_BRANCH_ID]: "the normal path",
  [NO_REPLY_BRANCH_ID]: "when nobody replies",
  [CONDITION_TRUE_BRANCH_ID]: "when the condition is true",
  [CONDITION_FALSE_BRANCH_ID]: "when the condition is false",
  [REPEAT_BODY_BRANCH_ID]: "when there's still a round left",
  [REPEAT_DONE_BRANCH_ID]: "when the rounds are over",
};


export function fraseDoRamo(branchId: string): string | null {
  return RAMOS_RESERVADOS_EM_FRASE[branchId as RamoReservado] ?? null;
}


function fits(phrase: string): string {
  return phrase.charAt(0).toLocaleLowerCase("pt-BR") + phrase.slice(1);
}


export function fraseDaClasse(nameFromClass: string): string {
  return `when the AI classifies the reply as “${nameFromClass}”`;
}


export function fraseDaRegraNomeada(label: string): string {
  return `when the rule “${label}” holds`;
}


export function fraseDaRegraSemNome(
  fieldLocal5: CampoDaCondicao,
  op: OperadorDaCondicao,
  valor: string | number,
  namesLocal2: NomesDeValor = {},
): string {
  return `when ${fits(fraseDaCondicao(fieldLocal5, op, valor, namesLocal2))}`;
}

export const RAMOS_RESERVADOS: Record<RamoReservado, string> = {
  [FALLBACK_BRANCH_ID]: conditionLabel({ type: "always" }),
  [NO_REPLY_BRANCH_ID]: conditionLabel({ type: "class_match", value: NO_REPLY_BRANCH_ID }),
  [CONDITION_TRUE_BRANCH_ID]: conditionLabel({ type: "cond_result", value: true }),
  [CONDITION_FALSE_BRANCH_ID]: conditionLabel({ type: "cond_result", value: false }),
  [REPEAT_BODY_BRANCH_ID]: "Next round",
  [REPEAT_DONE_BRANCH_ID]: "Ended",
};



const MINIMUM_MINUTES_OF_WAIT = 15;


export const ESPERA_PELA_RESPOSTA = {
  rotulo: "Wait for a reply for (minutes)",

  ajuda: (t: (textLocal2: string) => string = (s) => s) =>
    `${t("If the contact doesn't reply within that time, the flow continues on its own along the path")} ` +
    `“${t(conditionLabel({ type: "class_match", value: "no_reply" }))}”. ` +
    `${t("Minimum of")} ${MINIMUM_MINUTES_OF_WAIT} ${t("minutes.")}`,
  minimoMinutos: MINIMUM_MINUTES_OF_WAIT,
} as const;

export const SE_INFORMACAO_JA_EXISTIR = {
  rotulo: "If the information already exists",
  ajuda: "The capture form or the record may already have the name (or the field). Choose whether the flow skips it, asks again, or requests confirmation.",
  skip: "Skip this step",
  overwrite: "Ask again and replace",
  confirm: "Confirm with the user",
} as const;

export function fraseDeConfirmacao(valor: string, destination: "contact_name" | "lead_custom"): string {
  const v = valor.trim();
  if (destination === "contact_name") {
    return `The name we have is ${v}. Reply YES to confirm or send the correct name.`;
  }
  return `We have "${v}" in this field. Reply YES to confirm or send the correct value.`;
}

export const ALVOS_DA_CLASSIFICACAO: Record<AlvoDaClassificacao, string> = {
  last_reply: "Last reply",
  summary: "Summary",
};



export const MODOS_DE_ESPERA: Record<ModoDeEspera, string> = {
  fixed: "Fixed time",
  smart: "The AI picks the time",
};

export const MODOS_DA_ACAO: Record<ModoDaAcao, string> = {
  text: "Fixed text",
  ai_message: "Message written by the AI",
  template: "Ready-made message template",
};




export const PRIORIDADES_DA_TAREFA: Record<PrioridadeDaTarefa, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  urgent: "Urgent",
};




export const TIPOS_DE_CAMPO: Record<TipoDeCampo, string> = {
  text: "Free text",
  number: "Number",
  date: "Date",
  boolean: "Yes or no",
  select: "Choose from a list",
  cpf: "Tax ID (CPF, checks the digit)",
};




export const RESULTADOS_DO_FIM: Record<ResultadoDoFim, string> = {
  converted: "Converted",
  exhausted: "Exhausted",
  custom: "Custom",
};




export const SITUACOES_DO_ACOMPANHAMENTO: Record<EnrollmentStatus, string> = {
  active: "In progress",
  waiting_reply: "Waiting for reply",


  dormente: "Waiting for the follow-up date",
  paused_handoff: "Paused — a human took over",


  paused_manual: "Paused by a person",
  coletando: "Collecting script responses",
  completed: "Completed",
  cancelled: "Canceled",
  dead: "Stopped due to a failure",
};


export const STATUS_CANCELAVEIS: readonly EnrollmentStatus[] = [
  "active",
  "waiting_reply",
  "paused_handoff",
  "paused_manual",
  "coletando",
  "dormente",
];


export function statusCancelavel(status: string): boolean {
  return (STATUS_CANCELAVEIS as readonly string[]).includes(status);
}


export const DESFECHOS: Record<EnrollmentOutcome, string> = {
  converted: "Converted",
  replied: "The contact replied",
  exhausted: "Ended without conversion",
  opted_out: "Asked to stop",
  handoff: "Handed off to a human",
};




export const GATILHOS: Record<TipoDeGatilho, string> = {
  appointment_no_show:"No-show confirmed by the team",
  manual: "Manual",
  webhook: "Triggered by an automation in Webhooks",
  lead_created: "Lead created",
  silence: "Silence",
  stage_change: "Pipeline stage change",


  case_opened: "When the agent asks a human for help",
  inbound_after_silence: "Client came back",
  conversation_end: "End of the conversation",
};


export const BASES_DA_PAUSA_DE_REENTRADA: Record<BaseDaPausa, string> = {
  ultima_mensagem: "From the client's last message",
  ultimo_envio: "From this flow's last send",
};





export const DESTINOS_DA_RESPOSTA: Record<DestinoDaResposta, string> = {
  contato: "Contact card",
  negocio: "Deal card",
};
