import { z } from "zod";

import type { ContactFacts } from "@/lib/automation/fatos-do-contato";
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


export const VALUELESS_OPERATORS: ReadonlySet<ConditionOp> = new Set<ConditionOp>([
  "is_empty",
  "is_not_empty",
]);


export const CAMPO_DOS_CAMPOS_ALTERADOS = "event.fields";


export const CHANGEABLE_DEAL_FIELDS: Record<keyof UpdateLeadInput, string> = {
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
  return Object.hasOwn(CHANGEABLE_DEAL_FIELDS, name);
}


export function changedFieldLabel(name: string): string {
  return isEditableDealField(name) ? CHANGEABLE_DEAL_FIELDS[name as keyof UpdateLeadInput] : name;
}


export function isOperatorValidForField(op: ConditionOp, fieldLocal: string): boolean {
  return (op === "campo_alterado") === (fieldLocal === CAMPO_DOS_CAMPOS_ALTERADOS);
}


export const CHANGED_FIELD_CONDITION_REJECTIONS = {
  campo:
    `The “was changed” condition reads the event's list of fields (\`${CAMPO_DOS_CAMPOS_ALTERADOS}\`): use that field.`,
  semCampo: "Choose which deal field must have changed.",
  campoDesconhecido: "This field doesn't exist on the deal: choose a field from the list.",
} as const;


export function validateChangedFieldCondition(cond: {
  field: string;
  op: string;
  value: string;
}): string | null {
  if (cond.op !== "campo_alterado") return null;
  if (cond.field !== CAMPO_DOS_CAMPOS_ALTERADOS) {
    return CHANGED_FIELD_CONDITION_REJECTIONS.campo;
  }
  if (cond.value.trim() === "") return CHANGED_FIELD_CONDITION_REJECTIONS.semCampo;
  if (!isEditableDealField(cond.value.trim())) return CHANGED_FIELD_CONDITION_REJECTIONS.campoDesconhecido;
  return null;
}


export function fieldConditions(conditions: Conditions): RuleCondition[] {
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


export const MAX_CONDITIONS = 10;


export const CONDITION_OPERATORS = [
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


export function isFieldCondition(inValue: ConditionNode): inValue is RuleCondition {
  return typeof inValue === "object" && inValue !== null && "field" in inValue;
}


export function countConditions(conditions: Conditions): number {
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


export function normalizeToContains(value: unknown): string {
  return String(value)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\p{P}+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}


function shapeOfRule(ruleValue: string): (value: unknown) => string {
  return normalizeToContains(ruleValue) === ""
    ? (value) => String(value).toLowerCase()
    : normalizeToContains;
}


export const CONTACT_CPF_COLUMNS: ReadonlySet<string> = new Set([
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




export const CONTACT_FIELDS = {

  followUpVivo: "contato.followup_vivo",

  horarioMarcado: "contato.horario_marcado",
} as const;

export type ContactField = (typeof CONTACT_FIELDS)[keyof typeof CONTACT_FIELDS];

const VALID_CONTACT_FIELDS: ReadonlySet<string> = new Set(Object.values(CONTACT_FIELDS));


export const YES_NO_ANSWERS = ["sim", "nao"] as const;

export type YesNoAnswer = (typeof YES_NO_ANSWERS)[number];


export const MAX_CALENDAR_DAYS = 365;


export type TimeRule = {
  resposta: YesNoAnswer;
  dias: number | null;
  tipo: string | null;
};


export function isContactField(field: string): field is ContactField {
  return VALID_CONTACT_FIELDS.has(field);
}


export function readTimeValue(value: string): TimeRule | null {
  if (typeof value !== "string") return null;
  const [first = "", second, ...ofType] = value.split("|");
  const response = first.trim();
  const days = second?.trim();
  const type = ofType.length > 0 ? ofType.join("|").trim() : undefined;
  if (!YES_NO_ANSWERS.includes(response as YesNoAnswer)) return null;
  const window = days === undefined || days === "" ? null : Number(days);
  if (window !== null && (!Number.isInteger(window) || window < 1 || window > MAX_CALENDAR_DAYS)) {
    return null;
  }
  const nameOfType = type === undefined || type === "" ? null : type.slice(0, 120);
  return { resposta: response as YesNoAnswer, dias: window, tipo: nameOfType };
}


export function buildTimeValue(rule: TimeRule): string {
  const parts: string[] = [rule.resposta];
  if (rule.dias !== null) parts.push(String(rule.dias));
  if (rule.tipo !== null && rule.tipo.trim() !== "") {

    if (rule.dias === null) parts.push("");
    parts.push(rule.tipo.trim());
  }
  return parts.join("|");
}


export const CONTACT_CONDITION_REJECTIONS = {
  semResposta: "Choose “yes” or “no” in this condition.",
  diasForaDaFaixa: `The calendar deadline goes from 1 to ${MAX_CALENDAR_DAYS} days.`,
  operador: "This condition only accepts “equals” — yes or no.",
} as const;


export function validateContactCondition(cond: {
  field: string;
  op: string;
  value: string;
}): string | null {
  if (!isContactField(cond.field)) return null;
  if (cond.op !== "eq") return CONTACT_CONDITION_REJECTIONS.operador;
  if (cond.field === CONTACT_FIELDS.followUpVivo) {
    const value = cond.value.trim();
    return YES_NO_ANSWERS.includes(value as YesNoAnswer)
      ? null
      : CONTACT_CONDITION_REJECTIONS.semResposta;
  }
  const rule = readTimeValue(cond.value);
  if (rule) return null;


  const [, days] = cond.value.split("|").map((partLocal) => partLocal.trim());
  const window = days === undefined || days === "" ? null : Number(days);
  return window !== null && Number.isFinite(window)
    ? CONTACT_CONDITION_REJECTIONS.diasForaDaFaixa
    : CONTACT_CONDITION_REJECTIONS.semResposta;
}


export function fieldDefaultValue(fieldLocal: string, currentValue: string): string | null {


  if (fieldLocal === CAMPO_DOS_CAMPOS_ALTERADOS) return isEditableDealField(currentValue) ? currentValue : "";
  if (!isContactField(fieldLocal)) return null;
  return validateContactCondition({ field: fieldLocal, op: "eq", value: currentValue }) === null
    ? currentValue
    : "sim";
}


export function usesContactFacts(conditions: Conditions): boolean {
  const look = (nodes: readonly ConditionNode[]): boolean =>
    nodes.some((inValue) => (isGroup(inValue) ? look(inValue.all ?? inValue.any ?? []) : isContactField(inValue.field)));
  if (Array.isArray(conditions)) return look(conditions);
  const group = conditions as ConditionGroup | null | undefined;
  return look(group?.all ?? group?.any ?? []);
}


export const CONTACT_CONDITIONS = [
  { value: CONTACT_FIELDS.followUpVivo, label: "Contact has a live follow-up", op: "eq", kind: "sim_nao" },
  {
    value: CONTACT_FIELDS.horarioMarcado,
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
  facts: ContactFacts | null | undefined,
): boolean {
  if (!facts || cond.op !== "eq") return false;

  if (cond.field === CONTACT_FIELDS.followUpVivo) {
    const wantsLive = cond.value.trim() === "sim";
    return facts.inscricao_viva === null ? false : facts.inscricao_viva === wantsLive;
  }

  const rule = readTimeValue(cond.value);
  if (!rule || facts.horarios === null) return false;

  const start = instant(facts.agora);
  const limit = rule.dias === null ? null : start + rule.dias * 24 * 60 * 60 * 1000;
  const requestedType = rule.tipo === null ? null : normalizeToContains(rule.tipo);

  const matchesLocal = facts.horarios.some((time) => {
    const when = instant(time.starts_at);
    if (!Number.isFinite(when)) return false;
    if (limit !== null && when > limit) return false;
    if (requestedType !== null && requestedType !== "") {
      const ofTime = time.tipo === null ? "" : normalizeToContains(time.tipo);
      if (!ofTime.includes(requestedType)) return false;
    }
    return true;
  });

  return matchesLocal === (rule.resposta === "sim");
}

function matches(
  cond: RuleCondition,
  context: Record<string, unknown>,
  facts?: ContactFacts | null,
): boolean {


  if (isContactField(cond.field)) return evaluateConditionOfContact(cond, facts);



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

  if (CONTACT_CPF_COLUMNS.has(cond.field)) return false;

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
  facts?: ContactFacts | null,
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
  facts?: ContactFacts | null,
): boolean {
  if (Array.isArray(conditions)) return conditions.every((inValue) => evaluateIn(inValue, context, facts));
  return evaluateIn(conditions, context, facts);
}



export const conditionSchema = z
  .object({
    field: z.string().min(1).max(200),
    op: z.enum(CONDITION_OPERATORS),
    value: z.string().max(500),
  })

  .superRefine((cond, ctx) => {
    const refusal = validateContactCondition(cond);
    if (refusal) ctx.addIssue({ code: z.ZodIssueCode.custom, message: refusal, path: [] });


    const refusalOfField = validateChangedFieldCondition(cond);
    if (refusalOfField) ctx.addIssue({ code: z.ZodIssueCode.custom, message: refusalOfField, path: [] });
  });


const conditionGroupSchema: z.ZodType<ConditionGroup> = z.union([
  z.object({
    all: z.array(conditionSchema).max(MAX_CONDITIONS),
    any: z.undefined().optional(),
  }),
  z.object({
    any: z.array(conditionSchema).max(MAX_CONDITIONS),
    all: z.undefined().optional(),
  }),
]);


export const conditionsSchema: z.ZodType<Conditions> = z.union([
  z.array(conditionSchema).max(MAX_CONDITIONS),
  conditionGroupSchema,
]);
