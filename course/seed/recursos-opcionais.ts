import { type Context, assertNoError } from "../semear-demonstracao";

export async function seed(c: Context) {
  const { db, pessoa: person } = c;
  assertNoError(
    await db.from("platform_config").upsert(
      { chave: "MODULO_PROPOSTAS", valor: "ligado", eh_segredo: false, semeado_do_env: false, updated_by: person.helena },
      { onConflict: "chave" },
    ),
    "ligar o módulo Propostas",
  );
}
