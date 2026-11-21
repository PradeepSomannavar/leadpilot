/**
 * Semente do módulo "Notificações": a tela não precisa de dado novo, só de
 * partir do padrão.
 */
import { type Contexto } from "../semear-demonstracao";

export async function semear(c: Contexto) {
  // o GoTrue mescla user_metadata por chave; null apaga só esta chave
  const r = await c.db.auth.admin.updateUserById(c.pessoa.helena, { user_metadata: { lembretes_de_tarefa: null } });
  if (r.error) throw new Error(`lembretes da Helena: ${r.error.message}`);
}
