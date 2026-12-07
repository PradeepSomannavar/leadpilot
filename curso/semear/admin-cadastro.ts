import { type Context, requireValue, timeAgo, assertNoError } from "../semear-demonstracao";

const TIME = 60;
const DAY = 24 * TIME;

const REQUESTS = [
  { email: "camila.reis@nutrirclinica.com.br", nome: "Camila Reis", empresa: "Nutrir Nutrição Clínica", ha: 2 * DAY + 3 * TIME },
  { email: "leonardo.alves@espacomovimento.com.br", nome: "Leonardo Alves", empresa: "Espaço Movimento Fisioterapia", ha: 20 * TIME },
  { email: "contato@odontovitasorrisos.com.br", nome: "Beatriz Fontes", empresa: "OdontoVita Sorrisos", ha: 2 * TIME },
];

export async function seed(c: Context) {
  const { db } = c;
  const r = await db.auth.admin.listUsers({ perPage: 1000 });
  if (r.error) throw new Error(`listUsers: ${r.error.message}`);

  for (const p of REQUESTS) {
    let id = r.data.users.find((u) => u.email === p.email)?.id;
    if (!id) {
      const newValue = await db.auth.admin.createUser({ email: p.email, password: crypto.randomUUID(), email_confirm: true, user_metadata: { full_name: p.nome } });
      if (newValue.error || !newValue.data.user) throw new Error(`createUser ${p.email}: ${newValue.error?.message ?? "sem usuário"}`);
      id = newValue.data.user.id;
    }
    const request = { requested_organization_name: p.empresa, status: "pending", decided_by: null, decided_at: null, created_at: timeAgo(p.ha) };
    const existing = requireValue(
      await db.from("registration_requests").select("id").eq("user_id", id).order("created_at", { ascending: false }),
      `pedidos de ${p.email}`,
    ) as Array<{ id: string }>;
    for (const old of existing.slice(1)) {
      assertNoError(await db.from("registration_requests").update({ status: "rejected", decided_at: timeAgo(30 * DAY) }).eq("id", old.id), `arquivar pedido de ${p.email}`);
    }
    if (existing[0]) assertNoError(await db.from("registration_requests").update(request).eq("id", existing[0].id), `pedido de ${p.email}`);
    else assertNoError(await db.from("registration_requests").insert({ user_id: id, ...request }), `pedido de ${p.email}`);
  }
}
