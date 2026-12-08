import { type Context, requireValue, assertNoError } from "../semear-demonstracao";

const dealId = (n: number) => `a7e30000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const WON: Array<{ titulo: string; reais: number; dono: "helena" | "ana" | "carlos"; dias: number }> = [
  { titulo: "Pacote de 10 sessões de fisioterapia — Rogério Lima", reais: 1500, dono: "helena", dias: 2 },
  { titulo: "Consulta nutricional — Beatriz Nogueira", reais: 280, dono: "ana", dias: 3 },
  { titulo: "Limpeza e avaliação odontológica — Paulo Freitas", reais: 220, dono: "carlos", dias: 5 },
  { titulo: "Acompanhamento nutricional trimestral — Júlia Castro", reais: 840, dono: "ana", dias: 6 },
  { titulo: "Clareamento dental — Mônica Tavares", reais: 1200, dono: "carlos", dias: 8 },
  { titulo: "Pilates duas vezes por semana — Sérgio Andrade", reais: 960, dono: "helena", dias: 10 },
  { titulo: "Avaliação postural — Carolina Dias", reais: 180, dono: "ana", dias: 12 },
  { titulo: "Retorno nutricional — Fábio Martins", reais: 200, dono: "helena", dias: 14 },
  { titulo: "Restauração dentária — Elaine Rocha", reais: 450, dono: "carlos", dias: 17 },
];

export async function seed(c: Context) {
  const { db, org, pessoa: person, funil: pipeline } = c;

  assertNoError(await db.from("crm_metas").delete().eq("organization_id", org), "limpar metas");
  assertNoError(await db.from("crm_leads").delete().eq("organization_id", org).in("id", WON.map((_, i) => dealId(i + 1))), "limpar negócios");

  const won = requireValue(
    await db.from("crm_stages").select("id").eq("pipeline_id", pipeline.id).eq("is_won", true).limit(1).single(),
    "etapa de ganho",
  ) as { id: string };

  const sp = new Date(Date.now() - 3 * 3_600_000);
  const todayInMonth = sp.getUTCDate();
  for (const [i, x] of WON.entries()) {
    const days = Math.min(x.dias, todayInMonth - 1);
    const when = days > 0
      ? new Date(Date.UTC(sp.getUTCFullYear(), sp.getUTCMonth(), sp.getUTCDate() - days, 14 + 3, 10 + i)).toISOString()
      : new Date(Date.now() - (i + 1) * 60_000).toISOString();
    assertNoError(await db.from("crm_leads").insert({
      id: dealId(i + 1), organization_id: org, pipeline_id: pipeline.id, stage_id: won.id,
      title: x.titulo, value_cents: x.reais * 100, currency: "BRL", status: "won", closed_at: when,
      owner_user_id: person[x.dono], owner_kind: "user", assigned_at: when,
      position_in_stage: 9000 + i * 1000, created_at: when,
    }), `negócio ${x.titulo}`);
  }
}
