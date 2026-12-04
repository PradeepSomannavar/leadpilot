
import { z } from "zod";

import { IDS_DAS_RECEITAS, receitaDe } from "./registro";
import type { InstanciaDeReceita } from "./tipos";

const MAX_INSTANCES = 20;


export const instanciaDeReceitaSchemaItem = z
  .object({
    id: z.string().uuid(),
    receita: z.enum(IDS_DAS_RECEITAS as [string, ...string[]]),
    rotulo: z.string().trim().min(1, "can't be empty").max(80, "can have at most 80 characters"),
    descricao: z.string().trim().max(300, "can have at most 300 characters"),
    fixos: z.unknown(),
    ativa: z.boolean(),
  })
  .strict();


export class ErroDeFixosInvalidos extends Error {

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


export function validarFixosDaReceita(recipeIdLocal: string, fixed: unknown): void {
  const recipe = receitaDe(recipeIdLocal);
  if (!recipe) throw new Error(`receita_inexistente:${recipeIdLocal}`);
  const parsed = recipe.parametrosFixos.safeParse(fixed);
  if (!parsed.success) {

    const fieldErrors: Record<string, string[]> = {};
    for (const issue of parsed.error.issues) {


      const key = issue.path.map((p) => String(p)).join(".");
      (fieldErrors[key || "fixos"] ??= []).push(issue.message);
    }
    throw new ErroDeFixosInvalidos(recipeIdLocal, fieldErrors);
  }
}

const instancesSchema = z.array(instanciaDeReceitaSchemaItem).max(MAX_INSTANCES);


export function lerReceitasDoBanco(raw: unknown): { ok: true; instancias: InstanciaDeReceita[] } | { ok: false } {
  const read = instancesSchema.safeParse(raw);
  return read.success ? { ok: true, instancias: read.data } : { ok: false };
}


export const atualizarReceitasSchema = z.object({
  receitas: instancesSchema,
});
