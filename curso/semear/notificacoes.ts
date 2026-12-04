import { type Contexto } from "../semear-demonstracao";

export async function semear(c: Contexto) {
  const r = await c.db.auth.admin.updateUserById(c.pessoa.helena, { user_metadata: { lembretes_de_tarefa: null } });
  if (r.error) throw new Error(`lembretes da Helena: ${r.error.message}`);
}
