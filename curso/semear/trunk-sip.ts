/**
 * Semente do módulo "Trunk SIP": a tela começa como numa instalação fresca,
 * sem provedor cadastrado.
 */
import { type Contexto, semErro } from "../semear-demonstracao";

export async function semear(c: Contexto) {
  semErro(await c.db.from("voip_trunk_settings").delete().eq("organization_id", c.org), "limpar trunk SIP");
}
