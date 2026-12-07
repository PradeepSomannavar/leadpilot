import { type Context, timeAgo, assertNoError } from "../semear-demonstracao";

export async function seed(c: Context) {
  assertNoError(
    await c.db.from("modulos_instalados").upsert(
      {
        modulo: "financeiro",
        estado: "ativo",
        instalado_em: timeAgo(3 * 24 * 60),
        instalado_por: c.pessoa.helena,
        reaplicado_em: timeAgo(3 * 24 * 60),
        motivo_suspensao: null,
      },
      { onConflict: "modulo" },
    ),
    "módulo Comandas instalado",
  );
}
