/**
 * INSTÂNCIA DE RECEITA: receita escolhida + parâmetros preenchidos na tela,
 * gravada na coluna `receitas` de `external_db_connections` (jsonb).
 */
import { z } from "zod";

import { IDS_DAS_RECEITAS, receitaDe } from "./registro";
import type { InstanciaDeReceita } from "./tipos";

const MAX_INSTANCIAS = 20;

/** Schema de uma instância de receita. O `fixos` é `unknown` aqui: */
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

/** Erro de "fixos" inválidos. */
export class ErroDeFixosInvalidos extends Error {
  /** Os motivos pelo caminho do campo (o mesmo formato que a rota devolve no 422). */
  readonly fieldErrors: Record<string, string[]>;

  constructor(receitaId: string, fieldErrors: Record<string, string[]>) {
    const motivo = Object.entries(fieldErrors)
      .map(([campo, mensagens]) => `${campo}: ${mensagens.join("; ")}`)
      .join("; ");
    super(`fixos_invalidos:${receitaId}: ${motivo}`);
    this.name = "ErroDeFixosInvalidos";
    this.fieldErrors = fieldErrors;
  }
}

/**
 * Valida `fixos` contra o `parametrosFixos` da receita. Lança se não bater.
 * Chamado pela rota de gravação antes de gravar no banco.
 */
export function validarFixosDaReceita(receitaId: string, fixos: unknown): void {
  const receita = receitaDe(receitaId);
  if (!receita) throw new Error(`receita_inexistente:${receitaId}`);
  const parseado = receita.parametrosFixos.safeParse(fixos);
  if (!parseado.success) {
    // Motivo legível (as mensagens do Zod da receita já são em português), não o JSON cru do Zod.
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of parseado.error.issues) {
      // O CAMINHO inteiro, com ponto: "categorias.0.taxonomia" diz ONDE
      // falhou; "taxonomia" não diz nada.
      const chave = issue.path.map((p) => String(p)).join(".");
      (fieldErrors[chave || "fixos"] ??= []).push(issue.message);
    }
    throw new ErroDeFixosInvalidos(receitaId, fieldErrors);
  }
}

const instanciasSchema = z.array(instanciaDeReceitaSchemaItem).max(MAX_INSTANCIAS);

/** Interpreta o que veio do banco. Falha FECHADA: lixo é `{ ok: false }`. */
export function lerReceitasDoBanco(bruto: unknown): { ok: true; instancias: InstanciaDeReceita[] } | { ok: false } {
  const lido = instanciasSchema.safeParse(bruto);
  return lido.success ? { ok: true, instancias: lido.data } : { ok: false };
}

/** Schema do corpo da rota PUT: a lista inteira de instâncias da conexão. */
export const atualizarReceitasSchema = z.object({
  receitas: instanciasSchema,
});
