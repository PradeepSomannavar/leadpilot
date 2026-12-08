import { type Context } from "../semear-demonstracao";

export async function seed(c: Context) {
  const r = await c.db.auth.admin.updateUserById(c.pessoa.helena, { user_metadata: { lembretes_de_tarefa: null } });
  if (r.error) throw new Error(`lembretes da Helena: ${r.error.message}`);
}
