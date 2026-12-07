import { demoText as demo } from "../espanhol-demonstracao";
import { type Context, contactId, requireValue, timeAgo, assertNoError } from "../semear-demonstracao";

const dealId = (n: number) => `f1d00004-0000-4000-8000-${String(n).padStart(12, "0")}`;
const activityId = (n: number) => `f1d00005-0000-4000-8000-${String(n).padStart(12, "0")}`;

const LEAD_MARIANA = "Primeira consulta nutricional — Mariana";
const LEAD_FERNANDA = "Retorno pós-cirúrgico — Fernanda Oliveira";
const LEAD_JULIANA = "Fisioterapia pelo convênio — Juliana Castro";

const PROPOSALS = [
  [5, "Confirmar com a Fernanda o retorno de quinta às 9h30 com o Dr. Paulo", 120, 2],
  [3, "Pedir à Juliana a foto da carteirinha da Unimed para conferir a cobertura", 80, 1],
  [1, "Ligar para a Mariana e explicar como funciona o plano alimentar antes de marcar", 35, 1],
] as const;

export async function seed(c: Context) {
  const { db, org, pessoa: person, funil: pipeline } = c;

  assertNoError(await db.from("crm_leads").delete().eq("organization_id", org).eq("id", dealId(1)), "limpar negócio da Juliana");
  assertNoError(await db.from("crm_leads").insert({
    id: dealId(1), organization_id: org, pipeline_id: pipeline.id, stage_id: pipeline.etapas[0]!,
    title: demo(LEAD_JULIANA), contact_id: contactId(3), value_cents: 120_000, currency: "BRL", status: "open",
  }), "negócio da Juliana");

  const fromBase = requireValue(
    await db.from("crm_leads").select("id, title").eq("organization_id", org).in("title", [demo(LEAD_MARIANA), demo(LEAD_FERNANDA)]),
    "negócios da base",
  ) as Array<{ id: string; title: string }>;
  const leadOf = (title: string) => {
    const l = fromBase.find((x) => x.title === demo(title));
    if (!l) throw new Error(`negócio da base sumiu: ${title}`);
    return l.id;
  };

  assertNoError(
    await db.from("lead_state").delete().eq("organization_id", org).in("contact_id", PROPOSALS.map(([n]) => contactId(n))),
    "limpar estado do agente",
  );
  assertNoError(await db.from("lead_state").insert(PROPOSALS.map(([n, text, min, seq]) => ({
    organization_id: org, contact_id: contactId(n), stage: "qualifying",
    next_action: demo(text), next_action_seq: seq, updated_at: timeAgo(min),
  }))), "propostas da Bia");

  const DECISIONS = [
    { n: 1, lead: leadOf(LEAD_FERNANDA), contato: 5, tipo: "next_action_approved", quem: person.helena, min: 26 * 60, texto: "Marcar o retorno da Fernanda com o Dr. Paulo para esta semana" },
    { n: 2, lead: dealId(1), contato: 3, tipo: "next_action_dismissed", quem: person.ana, min: 2 * 24 * 60, texto: "Oferecer à Juliana o pacote de 10 sessões de fisioterapia" },
  ];
  assertNoError(await db.from("crm_lead_activities").delete().eq("organization_id", org).in("id", DECISIONS.map((d) => activityId(d.n))), "limpar decisões");
  assertNoError(await db.from("crm_lead_activities").insert(DECISIONS.map((d) => {
    const text = demo(d.texto);
    const approved = d.tipo === "next_action_approved";
    return {
      id: activityId(d.n), organization_id: org, lead_id: d.lead, contact_id: contactId(d.contato),
      type: d.tipo, source_module: "crm", source_id: d.lead, actor_kind: "user", performed_by_user_id: d.quem,
      reason: `${approved ? "Aprovou" : "Descartou"}: ${text}`,
      payload: { next_action: text, decision: approved ? "approve" : "dismiss" },
      performed_at: timeAgo(d.min), created_at: timeAgo(d.min),
    };
  })), "decisões passadas");
}
