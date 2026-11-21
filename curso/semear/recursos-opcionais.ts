/** Semente do módulo "Recursos opcionais" (Configurações › Recursos opcionais). */
import { type Contexto, semErro } from "../semear-demonstracao";

export async function semear(c: Contexto) {
  const { db, pessoa } = c;
  semErro(
    await db.from("platform_config").upsert(
      { chave: "MODULO_PROPOSTAS", valor: "ligado", eh_segredo: false, semeado_do_env: false, updated_by: pessoa.helena },
      { onConflict: "chave" },
    ),
    "ligar o módulo Propostas",
  );
}
