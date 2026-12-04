import { z } from "zod";

export const OPERADORES_DE_MOSTRA = ["igual", "contem", "maior_que"] as const;
export type OperadorDeMostra = (typeof OPERADORES_DE_MOSTRA)[number];

export const MODOS_DE_CONDICAO = ["qualquer", "todas"] as const;
export type ModoDeCondicao = (typeof MODOS_DE_CONDICAO)[number];

export const MAXIMO_DE_CONDICOES = 20;

export type ValorDaCondicao = string | number | boolean;

export interface CondicaoDeMostra {
  campo: string;
  operador?: OperadorDeMostra;
  valor?: ValorDaCondicao;
  igual?: ValorDaCondicao;
  contem?: ValorDaCondicao;
  maior_que?: ValorDaCondicao;
}

export interface ListaDeCondicoes {
  modo?: ModoDeCondicao;
  condicoes: CondicaoDeMostra[];
}

export type MostrarQuando = CondicaoDeMostra | ListaDeCondicoes;

const valueOfCondition = z.union([
  z
    .string()
    .max(200)
    .refine((s) => s.trim().length > 0, { message: "The condition's value can't be empty" }),
  z.number().refine(Number.isFinite, { message: "Invalid number in the condition" }),
  z.boolean(),
]);

export const condicaoDeMostraSchema = z
  .object({
    campo: z.string().min(1).max(80),
    operador: z.enum(OPERADORES_DE_MOSTRA).optional(),
    valor: valueOfCondition.optional(),
    igual: valueOfCondition.optional(),
    contem: valueOfCondition.optional(),
    maior_que: valueOfCondition.optional(),
  })
  .superRefine((condition, ctx) => {
    const inKey = OPERADORES_DE_MOSTRA.filter((op) => condition[op] !== undefined);
    if (condition.operador !== undefined && condition.valor === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["valor"],
        message: "The condition needs a value next to the operator",
      });
      return;
    }
    if (inKey.length === 0 && condition.operador === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["operador"],
        message: "The condition needs an operator: igual, contem or maior_que",
      });
    }
  });

export const listaDeCondicoesSchema = z.object({
  modo: z.enum(MODOS_DE_CONDICAO).optional(),
  condicoes: z.array(condicaoDeMostraSchema).min(1).max(MAXIMO_DE_CONDICOES),
});

export const mostrarQuandoSchema: z.ZodType<MostrarQuando> = z.union([
  condicaoDeMostraSchema,
  listaDeCondicoesSchema,
]);

type Values = Record<string, unknown> | null | undefined;

interface ConditionRead {
  campo: string;
  operador: OperadorDeMostra;
  valor: unknown;
}

interface ListRead {
  modo: ModoDeCondicao;
  condicoes: ConditionRead[];
}

function present(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === "string") return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

function normalizeLocal(valueLocal: unknown): string {
  if (valueLocal === null || valueLocal === undefined) return "";
  return String(valueLocal)
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function numberIfPossible(valueLocal2: unknown): number | null {
  if (typeof valueLocal2 === "number") return Number.isFinite(valueLocal2) ? valueLocal2 : null;
  if (typeof valueLocal2 === "string" && /^-?\d+([.,]\d+)?$/.test(valueLocal2.trim())) {
    const n = Number(valueLocal2.trim().replace(",", "."));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function conditionOf(raw: unknown): ConditionRead | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rawLocal = raw as Record<string, unknown>;
  const field = typeof rawLocal.campo === "string" ? rawLocal.campo.trim() : "";
  if (field.length === 0) return null;

  if (
    typeof rawLocal.operador === "string" &&
    (OPERADORES_DE_MOSTRA as readonly string[]).includes(rawLocal.operador) &&
    present(rawLocal.valor)
  ) {
    return { campo: field, operador: rawLocal.operador as OperadorDeMostra, valor: rawLocal.valor };
  }

  for (const operator of OPERADORES_DE_MOSTRA) {
    const valueLocal3 = rawLocal[operator];
    if (present(valueLocal3)) return { campo: field, operador: operator, valor: valueLocal3 };
  }
  return null;
}

function readOf(rawLocal2: unknown): ListRead | null {
  if (!rawLocal2 || typeof rawLocal2 !== "object" || Array.isArray(rawLocal2)) return null;
  const rawLocal3 = rawLocal2 as Record<string, unknown>;

  if (Array.isArray(rawLocal3.condicoes)) {
    const conditions: ConditionRead[] = [];
    for (const item of rawLocal3.condicoes) {
      const read = conditionOf(item);
      if (!read) return null;
      conditions.push(read);
    }
    if (conditions.length === 0) return null;
    return { modo: rawLocal3.modo === "todas" ? "todas" : "qualquer", condicoes: conditions };
  }

  const single = conditionOf(rawLocal2);
  if (!single) return null;
  return { modo: "qualquer", condicoes: [single] };
}

function checks(conditionLocal: ConditionRead, stored: unknown): boolean {
  const { operador: operatorLocal, valor: valueLocal4 } = conditionLocal;

  if (operatorLocal === "maior_que") {
    const a = numberIfPossible(stored);
    const b = numberIfPossible(valueLocal4);
    if (a !== null && b !== null) return a > b;
    if (typeof stored === "string" && typeof valueLocal4 === "string") return stored > valueLocal4;
    return false;
  }

  if (Array.isArray(stored)) {
    return stored.some((item) => normalizeLocal(item) === normalizeLocal(valueLocal4));
  }

  if (operatorLocal === "igual") {
    const a = numberIfPossible(stored);
    const b = numberIfPossible(valueLocal4);
    if (a !== null && b !== null) return a === b;
    return normalizeLocal(stored) === normalizeLocal(valueLocal4);
  }

  return normalizeLocal(stored).includes(normalizeLocal(valueLocal4));
}

function matches(conditionLocal2: ConditionRead, values: Values): boolean {
  const storedLocal = (values ?? {})[conditionLocal2.campo];
  if (!present(storedLocal)) return false;
  return checks(conditionLocal2, storedLocal);
}

export function condicaoCasa(rawLocal4: unknown, valuesLocal: Values): boolean {
  const readLocal = readOf(rawLocal4);
  if (!readLocal) return false;
  return readLocal.modo === "todas"
    ? readLocal.condicoes.every((conditionLocal3) => matches(conditionLocal3, valuesLocal))
    : readLocal.condicoes.some((conditionLocal4) => matches(conditionLocal4, valuesLocal));
}

export function campoVisivel(rawLocal5: unknown, valuesLocal2: Values): boolean {
  if (!readOf(rawLocal5)) return true;
  return condicaoCasa(rawLocal5, valuesLocal2);
}

export function condicoesDeclaradas(rawLocal6: unknown): CondicaoDeMostra[] {
  if (!rawLocal6 || typeof rawLocal6 !== "object" || Array.isArray(rawLocal6)) return [];
  const rawLocal7 = rawLocal6 as Record<string, unknown>;
  const items = Array.isArray(rawLocal7.condicoes) ? rawLocal7.condicoes : [rawLocal6];
  const ofList = Array.isArray(rawLocal7.condicoes);
  const rows: CondicaoDeMostra[] = [];

  for (const item of items) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const declared = item as Record<string, unknown>;
    const fieldLocal = typeof declared.campo === "string" ? declared.campo.trim() : "";
    const inKeyLocal = OPERADORES_DE_MOSTRA.find((op) => declared[op] !== undefined);
    if (!ofList && fieldLocal.length === 0 && !inKeyLocal && declared.operador === undefined) continue;
    const operatorLocal2: OperadorDeMostra = (OPERADORES_DE_MOSTRA as readonly string[]).includes(
      String(declared.operador),
    )
      ? (declared.operador as OperadorDeMostra)
      : (inKeyLocal ?? "igual");
    const rawLocal8 = declared.operador !== undefined ? declared.valor : declared[operatorLocal2];
    const valueLocal5 =
      typeof rawLocal8 === "string" || typeof rawLocal8 === "number" || typeof rawLocal8 === "boolean"
        ? rawLocal8
        : undefined;
    rows.push({ campo: fieldLocal, operador: operatorLocal2, ...(valueLocal5 !== undefined ? { valor: valueLocal5 } : {}) });
  }

  return rows;
}

export function modoDeclarado(rawLocal9: unknown): ModoDeCondicao {
  if (!rawLocal9 || typeof rawLocal9 !== "object" || Array.isArray(rawLocal9)) return "qualquer";
  return (rawLocal9 as Record<string, unknown>).modo === "todas" ? "todas" : "qualquer";
}

export function camposVisiveis<T extends { key: string; mostrar_quando?: unknown }>(
  fields: readonly T[],
  valuesLocal3: Values,
): T[] {
  const byKey = new Map(fields.map((fieldLocal2) => [fieldLocal2.key, fieldLocal2]));

  const inLoop = (fieldLocal3: T): boolean => {
    const seenItems = new Set<string>();
    const stack: T[] = [fieldLocal3];
    while (stack.length > 0) {
      const current = stack.pop();
      if (!current) break;
      const readLocal2 = readOf(current.mostrar_quando);
      if (!readLocal2) continue;
      for (const conditionLocal5 of readLocal2.condicoes) {
        if (conditionLocal5.campo === fieldLocal3.key) return true;
        if (seenItems.has(conditionLocal5.campo)) continue;
        seenItems.add(conditionLocal5.campo);
        const whoGoverns = byKey.get(conditionLocal5.campo);
        if (whoGoverns) stack.push(whoGoverns);
      }
    }
    return false;
  };

  const visible = (fieldLocal4: T): boolean => {
    const readLocal3 = readOf(fieldLocal4.mostrar_quando);
    if (!readLocal3) return true;
    if (inLoop(fieldLocal4)) return true;
    const responses = readLocal3.condicoes.map((conditionLocal6) => {
      const whoGovernsLocal = byKey.get(conditionLocal6.campo);
      if (!whoGovernsLocal) return true;
      return visible(whoGovernsLocal) && matches(conditionLocal6, valuesLocal3);
    });
    return readLocal3.modo === "todas" ? responses.every(Boolean) : responses.some(Boolean);
  };

  return fields.filter(visible);
}

