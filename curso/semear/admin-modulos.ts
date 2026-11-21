/** Semente do módulo Módulos (Admin) (/admin/modulos). */
import { type Contexto, ha, semErro } from "../semear-demonstracao";

export async function semear(c: Contexto) {
  semErro(
    await c.db.from("modulos_instalados").upsert(
      {
        modulo: "financeiro",
        estado: "ativo",
        instalado_em: ha(3 * 24 * 60),
        instalado_por: c.pessoa.helena,
        reaplicado_em: ha(3 * 24 * 60),
        motivo_suspensao: null,
      },
      { onConflict: "modulo" },
    ),
    "módulo Comandas instalado",
  );
}
