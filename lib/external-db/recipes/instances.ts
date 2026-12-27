
import { z } from "zod";
import type { Json } from "@/lib/database.types";

import { RECIPE_IDS, receitaDe } from "./record";
import type { InstanciaDeReceita } from "./types";

const MAX_INSTANCES = 20;


export const instanciaDeReceitaSchemaItem = z
  .object({
    id: z.string().uuid(),
    receita: z.enum(RECIPE_IDS as [string, ...string[]]),
    rotulo: z.string().trim().min(1, "can't be empty").max(80, "can have at most 80 characters"),
    descricao: z.string().trim().max(300, "can have at most 300 characters"),
    fixos: z.unknown(),
    ativa: z.boolean(),
  })
  .strict();


export class InvalidFixedParamsError extends Error {

  readonly fieldErrors: Record<string, string[]>;

  constructor(recipeId: string, fieldErrors: Record<string, string[]>) {
    const reason = Object.entries(fieldErrors)
      .map(([field, messages]) => `${field}: ${messages.join("; ")}`)
      .join("; ");
    super(`fixos_invalidos:${recipeId}: ${reason}`);
    this.name = "ErroDeFixosInvalidos";
    this.fieldErrors = fieldErrors;
  }
}


export function validateRecipeFixedParams(recipeIdLocal: string, fixed: unknown): void {
  const recipe = receitaDe(recipeIdLocal);
  if (!recipe) throw new Error(`receita_inexistente:${recipeIdLocal}`);
  const parsed = recipe.parametrosFixos.safeParse(fixed);
  if (!parsed.success) {

    const fieldErrors: Record<string, string[]> = {};
    for (const issue of parsed.error.issues) {


      const key = issue.path.map((p) => String(p)).join(".");
      (fieldErrors[key || "fixos"] ??= []).push(issue.message);
    }
    throw new InvalidFixedParamsError(recipeIdLocal, fieldErrors);
  }
}

const instancesSchema = z.array(instanciaDeReceitaSchemaItem).max(MAX_INSTANCES);

// W2-DB-02: only schema keys and enum values are translated. User content,
// including external identifiers, field keys and comparison values, is opaque.
const recipeKeys = new Map([
  ["ativa", "active"], ["campos", "fields"], ["categorias", "categories"],
  ["chave", "key"], ["coluna", "column"], ["coluna_id", "id_column"],
  ["coluna_titulo", "title_column"], ["descricao", "description"], ["esconder", "hide"],
  ["esconder_quando", "hide_when"], ["filtro", "filter"], ["fixos", "fixed_parameters"],
  ["nivel", "level"], ["prefixo", "prefix"], ["receita", "recipe"], ["rotulo", "label"],
  ["so_mostrar_quando", "show_only_when"], ["tabela", "table"], ["taxonomia", "taxonomy"],
  ["tipo", "type"], ["valor", "value"], ["valores", "values"],
]);
const recipeValues = new Map([
  ["contem", "contains"], ["filho", "child"], ["igual", "equals"],
  ["maximo", "maximum"], ["minimo", "minimum"], ["nenhum", "none"],
  ["numero", "number"], ["preco", "price"], ["qualquer", "any"], ["raiz", "root"],
  ["tabela-direta", "direct_table"], ["texto", "text"],
  ["woocommerce-produtos", "woocommerce_products"], ["wordpress-conteudo", "wordpress_content"],
]);
const internalKeys = new Map([...recipeKeys].map(([key, value]) => [value, key]));
const internalValues = new Map([...recipeValues].map(([key, value]) => [value, key]));
const enumFields = new Set(["receita", "tipo", "filtro", "nivel", "recipe", "type", "filter", "level"]);

function translateRecipeJson(
  json: Json,
  keys: ReadonlyMap<string, string>,
  values: ReadonlyMap<string, string>,
): Json {
  if (Array.isArray(json)) return json.map((item) => translateRecipeJson(item, keys, values));
  if (json === null || typeof json !== "object") return json;
  return Object.fromEntries(Object.entries(json).map(([key, value]) => [
    keys.get(key) ?? key,
    typeof value === "string" && enumFields.has(key)
      ? values.get(value) ?? value
      : value === undefined ? undefined : translateRecipeJson(value, keys, values),
  ]));
}

export function recipesToDatabase(instances: InstanciaDeReceita[]): Json {
  return translateRecipeJson(z.json().parse(instances), recipeKeys, recipeValues);
}

export function readRecipesFromDatabase(raw: unknown): { ok: true; instancias: InstanciaDeReceita[] } | { ok: false } {
  const json = z.json().safeParse(raw);
  if (!json.success) return { ok: false };
  const read = instancesSchema.safeParse(translateRecipeJson(json.data, internalKeys, internalValues));
  return read.success ? { ok: true, instancias: read.data } : { ok: false };
}


export const updateRecipesSchema = z.object({
  receitas: instancesSchema,
});
