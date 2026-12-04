import { z } from "zod";

import type { FatosDoContato } from "@/lib/automation/fatos-do-contato";
import type { UpdateLeadInput } from "@/lib/schemas/leads";


export type ConditionOp =
  | "eq"
  | "neq"
  | "contains"
  | "not_contains"
  | "is_empty"
  | "is_not_empty"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "campo_alterado";


export const OPERADORES_SEM_VALOR: ReadonlySet<ConditionOp> = new Set<ConditionOp>([
  "is_empty",
  "is_not_empty",
]);


export const CAMPO_DOS_CAMPOS_ALTERADOS = "event.fields";


export const CAMPOS_ALTERAVEIS_DO_NEGOCIO: Record<keyof UpdateLeadInput, string> = {
  title: "Title",
  description: "Description",
  contact_id: "Contact",
  value_cents: "Value",
  recurring_value_cents: "Recurring value",
  recurring_period: "Frequency",
  recurring_months: "Duration (months)",
  currency: "Currency",
  owner_user_id: "Owner",
  owner_agent_id: "Responsible agent",
  expected_close_date: "Expected close date",
  tags: "Tags",
  custom_fields: "Custom fields",
};

function isEditableDealField(name: string): boolean {
  return Object.hasOwn(CAMPOS_ALTERAVEIS_DO_NEGOCIO, name);
}


export function rotuloDoCampoAlterado(name: string): string {
  return isEditableDealField(name) ? CAMPOS_ALTERAVEIS_DO_NEGOCIO[name as keyof UpdateLeadInput] : name;
}


export function operadorCabeNoCampo(op: ConditionOp, fieldLocal: string): boolean {
  return (op === "campo_alterado") === (fieldLocal === CAMPO_DOS_CAMPOS_ALTERADOS);
}


export const RECUSAS_DA_CONDICAO_DO_CAMPO_ALTERADO = {
  campo:
    `The “was changed” condition reads the event's list of fields (\`${CAMPO_DOS_CAMPOS_ALTERADOS}\`): use that field.`,
  semCampo: "Choose which deal field must have changed.",
  campoDesconhecido: "This field doesn't exist on the deal: choose a field from the list.",
} as const;


export function validarCondicaoDoCampoAlterado(cond: {
  field: string;
  op: string;
  value: string;
}): string | null {
  if (cond.op !== "campo_alterado") return null;
  if (cond.field !== CAMPO_DOS_CAMPOS_ALTERADOS) {
    return RECUSAS_DA_CONDICAO_DO_CAMPO_ALTERADO.campo;
  }
  if (cond.value.trim() === "") return RECUSAS_DA_CONDICAO_DO_CAMPO_ALTERADO.semCampo;
  if (!isEditableDealField(cond.value.trim())) return RECUSAS_DA_CONDICAO_DO_CAMPO_ALTERADO.campoDesconhecido;
  return null;
}


export function condicoesDeCampo(conditions: Conditions): RuleCondition[] {
  const found: RuleCondition[] = [];
  const visit = (nodes: readonly ConditionNode[]): void => {
    for (const inValue of nodes) {
      if (isGroup(inValue)) visit(inValue.all ?? inValue.any ?? []);
      else found.push(inValue);
    }
  };
  if (Array.isArray(conditions)) visit(conditions);
  else visit((conditions as ConditionGroup | null | undefined)?.all ?? (conditions as ConditionGroup | null | undefined)?.any ?? []);
  return found;
}


export const MAXIMO_DE_CONDICOES = 10;


export const OPS_DE_CONDICAO = [
  "eq",
  "neq",
  "contains",
  "not_contains",
  "is_empty",
  "is_not_empty",
  "gt",
  "gte",
  "lt",
  "lte",
  "campo_alterado",
] as const satisfies readonly ConditionOp[];

export interface RuleCondition {
  field: string;
  op: ConditionOp;
  value: string;
}


export interface ConditionGroup {
  all?: ConditionNode[];
  any?: ConditionNode[];
}


export type ConditionNode = RuleCondition | ConditionGroup;


export type Conditions = ConditionNode[] | ConditionGroup;

function isGroup(inValue: ConditionNode): inValue is ConditionGroup {
  return typeof inValue === "object" && inValue !== null && !("field" in inValue);
}


export function ehCondicaoDeCampo(inValue: ConditionNode): inValue is RuleCondition {
  return typeof inValue === "object" && inValue !== null && "field" in inValue;
}


export function contarCondicoes(conditions: Conditions): number {
  const sum = (nodes: readonly ConditionNode[]): number =>
    nodes.reduce((total, inValue) => total + (isGroup(inValue) ? sum(inValue.all ?? inValue.any ?? []) : 1), 0);
  if (Array.isArray(conditions)) return sum(conditions);


  const group = conditions as ConditionGroup | null | undefined;
  return sum(group?.all ?? group?.any ?? []);
}


function isEmpty(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === "string") return value.trim() === "";
  if (Array.isArray(value)) return value.length === 0;
  return false;
}


export function normalizarParaContains(value: unknown): string {
  return String(value)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\p{P}+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}


function shapeOfRule(ruleValue: string): (value: unknown) => string {
  return normalizarParaContains(ruleValue) === ""
    ? (value) => String(value).toLowerCase()
    : normalizarParaContains;
}


export const COLUNAS_DE_CPF_DO_CONTATO: ReadonlySet<string> = new Set([
  "contact.cpf_hash",
  "contact.cpf_encrypted",
]);

export function resolveField(context: Record<string, unknown>, path: string): unknown {
  let cur: unknown = context;
  for (const part of path.split(".")) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}


function contains(raw: unknown, target: string): boolean {
  const shape = shapeOfRule(target);
  const needle = shape(target);
  if (Array.isArray(raw)) return raw.some((item) => shape(item) === needle);
  return shape(raw).includes(needle);
}


function compare(raw: unknown, target: string, op: "gt" | "gte" | "lt" | "lte"): boolean {
  const a = Number(raw);
  const b = Number(target);
  const bothNumbers =
    String(raw).trim() !== "" && target.trim() !== "" && Number.isFinite(a) && Number.isFinite(b);
  const cmp = bothNumbers
    ? a === b
      ? 0
      : a < b
        ? -1
        : 1
    : String(raw) === target
      ? 0
      : String(raw) < target
        ? -1
        : 1;
  switch (op) {
    case "gt":
      return cmp > 0;
    case "gte":
      return cmp >= 0;
    case "lt":
      return cmp < 0;
    case "lte":
      return cmp <= 0;
  }
}




export const CAMPOS_DO_CONTATO = {

  followUpVivo: "contato.followup_vivo",

  horarioMarcado: "contato.horario_marcado",
} as const;

export type CampoDoContato = (typeof CAMPOS_DO_CONTATO)[keyof typeof CAMPOS_DO_CONTATO];

const VALID_CONTACT_FIELDS: ReadonlySet<string> = new Set(Object.values(CAMPOS_DO_CONTATO));


export const RESPOSTAS_DE_SIM_NAO = ["sim", "nao"] as const;

export type RespostaDeSimNao = (typeof RESPOSTAS_DE_SIM_NAO)[number];


export const DIAS_MAXIMOS_DA_AGENDA = 365;


export type RegraDeHorario = {
  resposta: RespostaDeSimNao;
  dias: number | null;
  tipo: string | null;
};


export function ehCampoDoContato(field: string): field is CampoDoContato {
  return VALID_CONTACT_FIELDS.has(field);
}


export function lerValorDeHorario(value: string): RegraDeHorario | null {
  if (typeof value !== "string") return null;
  const [first = "", second, ...ofType] = value.split("|");
  const response = first.trim();
  const days = second?.trim();
  const type = ofType.length > 0 ? ofType.join("|").trim() : undefined;
  if (!RESPOSTAS_DE_SIM_NAO.includes(response as RespostaDeSimNao)) return null;
  const window = days === undefined || days === "" ? null : Number(days);
  if (window !== null && (!Number.isInteger(window) || window < 1 || window > DIAS_MAXIMOS_DA_AGENDA)) {
    return null;
  }
  const nameOfType = type === undefined || type === "" ? null : type.slice(0, 120);
  return { resposta: response as RespostaDeSimNao, dias: window, tipo: nameOfType };
}


export function montarValorDeHorario(rule: RegraDeHorario): string {
  const parts: string[] = [rule.resposta];
  if (rule.dias !== null) parts.push(String(rule.dias));
  if (rule.tipo !== null && rule.tipo.trim() !== "") {

    if (rule.dias === null) parts.push("");
    parts.push(rule.tipo.trim());
  }
  return parts.join("|");
}


export const RECUSAS_DA_CONDICAO_DO_CONTATO = {
  semResposta: "Choose “yes” or “no” in this condition.",
  diasForaDaFaixa: `The calendar deadline goes from 1 to ${DIAS_MAXIMOS_DA_AGENDA} days.`,
  operador: "This condition only accepts “equals” — yes or no.",
} as const;


export function validarCondicaoDoContato(cond: {
  field: string;
  op: string;
  value: string;
}): string | null {
  if (!ehCampoDoContato(cond.field)) return null;
  if (cond.op !== "eq") return RECUSAS_DA_CONDICAO_DO_CONTATO.operador;
  if (cond.field === CAMPOS_DO_CONTATO.followUpVivo) {
    const value = cond.value.trim();
    return RESPOSTAS_DE_SIM_NAO.includes(value as RespostaDeSimNao)
      ? null
      : RECUSAS_DA_CONDICAO_DO_CONTATO.semResposta;
  }
  const rule = lerValorDeHorario(cond.value);
  if (rule) return null;


  const [, days] = cond.value.split("|").map((partLocal) => partLocal.trim());
  const window = days === undefined || days === "" ? null : Number(days);
  return window !== null && Number.isFinite(window)
    ? RECUSAS_DA_CONDICAO_DO_CONTATO.diasForaDaFaixa
    : RECUSAS_DA_CONDICAO_DO_CONTATO.semResposta;
}


export function valorPadraoDoCampo(fieldLocal: string, currentValue: string): string | null {


  if (fieldLocal === CAMPO_DOS_CAMPOS_ALTERADOS) return isEditableDealField(currentValue) ? currentValue : "";
  if (!ehCampoDoContato(fieldLocal)) return null;
  return validarCondicaoDoContato({ field: fieldLocal, op: "eq", value: currentValue }) === null
    ? currentValue
    : "sim";
}


export function usaFatosDoContato(conditions: Conditions): boolean {
  const look = (nodes: readonly ConditionNode[]): boolean =>
    nodes.some((inValue) => (isGroup(inValue) ? look(inValue.all ?? inValue.any ?? []) : ehCampoDoContato(inValue.field)));
  if (Array.isArray(conditions)) return look(conditions);
  const group = conditions as ConditionGroup | null | undefined;
  return look(group?.all ?? group?.any ?? []);
}


export const CONDICOES_DO_CONTATO = [
  { value: CAMPOS_DO_CONTATO.followUpVivo, label: "Contact has a live follow-up", op: "eq", kind: "sim_nao" },
  {
    value: CAMPOS_DO_CONTATO.horarioMarcado,
    label: "Contact has an appointment booked",
    op: "eq",
    kind: "sim_nao",
  },
] as const satisfies ReadonlyArray<{
  value: string;
  label: string;
  op: ConditionOp;
  kind: "sim_nao";
}>;


function instant(iso: string): number {
  return Date.parse(iso);
}


function evaluateConditionOfContact(
  cond: RuleCondition,
  facts: FatosDoContato | null | undefined,
): boolean {
  if (!facts || cond.op !== "eq") return false;

  if (cond.field === CAMPOS_DO_CONTATO.followUpVivo) {
    const wantsLive = cond.value.trim() === "sim";
    return facts.inscricao_viva === null ? false : facts.inscricao_viva === wantsLive;
  }

  const rule = lerValorDeHorario(cond.value);
  if (!rule || facts.horarios === null) return false;

  const start = instant(facts.agora);
  const limit = rule.dias === null ? null : start + rule.dias * 24 * 60 * 60 * 1000;
  const requestedType = rule.tipo === null ? null : normalizarParaContains(rule.tipo);

  const matchesLocal = facts.horarios.some((time) => {
    const when = instant(time.starts_at);
    if (!Number.isFinite(when)) return false;
    if (limit !== null && when > limit) return false;
    if (requestedType !== null && requestedType !== "") {
      const ofTime = time.tipo === null ? "" : normalizarParaContains(time.tipo);
      if (!ofTime.includes(requestedType)) return false;
    }
    return true;
  });

  return matchesLocal === (rule.resposta === "sim");
}

function matches(
  cond: RuleCondition,
  context: Record<string, unknown>,
  facts?: FatosDoContato | null,
): boolean {


  if (ehCampoDoContato(cond.field)) return evaluateConditionOfContact(cond, facts);



  if (cond.op === "campo_alterado") {
    if (cond.value.trim() === "") return false;
    const changed = resolveField(context, CAMPO_DOS_CAMPOS_ALTERADOS);
    return Array.isArray(changed) ? contains(changed, cond.value) : false;
  }

  const raw = resolveField(context, cond.field);
  const absent = raw === undefined || raw === null;


  if (cond.op === "is_empty") return isEmpty(raw);
  if (cond.op === "is_not_empty") return !isEmpty(raw);


  if (absent) return false;

  if (COLUNAS_DE_CPF_DO_CONTATO.has(cond.field)) return false;

  switch (cond.op) {
    case "eq":
      return String(raw) === cond.value;
    case "neq":
      return String(raw) !== cond.value;
    case "contains":
      return contains(raw, cond.value);
    case "not_contains":
      return !contains(raw, cond.value);
    case "gt":
    case "gte":
    case "lt":
    case "lte":
      return compare(raw, cond.value, cond.op);
  }
}

function evaluateIn(
  inValue: ConditionNode,
  context: Record<string, unknown>,
  facts?: FatosDoContato | null,
): boolean {
  if (isGroup(inValue)) {
    if (Array.isArray(inValue.all)) return inValue.all.every((child) => evaluateIn(child, context, facts));
    if (Array.isArray(inValue.any)) return inValue.any.some((child) => evaluateIn(child, context, facts));

    return true;
  }
  return matches(inValue, context, facts);
}


export function evaluateConditions(
  conditions: Conditions,
  context: Record<string, unknown>,
  facts?: FatosDoContato | null,
): boolean {
  if (Array.isArray(conditions)) return conditions.every((inValue) => evaluateIn(inValue, context, facts));
  return evaluateIn(conditions, context, facts);
}



export const conditionSchema = z
  .object({
    field: z.string().min(1).max(200),
    op: z.enum(OPS_DE_CONDICAO),
    value: z.string().max(500),
  })

  .superRefine((cond, ctx) => {
    const refusal = validarCondicaoDoContato(cond);
    if (refusal) ctx.addIssue({ code: z.ZodIssueCode.custom, message: refusal, path: [] });


    const refusalOfField = validarCondicaoDoCampoAlterado(cond);
    if (refusalOfField) ctx.addIssue({ code: z.ZodIssueCode.custom, message: refusalOfField, path: [] });
  });


const conditionGroupSchema: z.ZodType<ConditionGroup> = z.union([
  z.object({
    all: z.array(conditionSchema).max(MAXIMO_DE_CONDICOES),
    any: z.undefined().optional(),
  }),
  z.object({
    any: z.array(conditionSchema).max(MAXIMO_DE_CONDICOES),
    all: z.undefined().optional(),
  }),
]);


export const conditionsSchema: z.ZodType<Conditions> = z.union([
  z.array(conditionSchema).max(MAXIMO_DE_CONDICOES),
  conditionGroupSchema,
]);
