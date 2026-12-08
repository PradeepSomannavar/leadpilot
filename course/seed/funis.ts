import { type Context, contactId, requireValue, assertNoError } from "../semear-demonstracao";
import { demoText as demo } from "../espanhol-demonstracao";

const dealId = (n: number) => `f1000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const newContactId = (n: number) => `f2000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const LESSON_PIPELINES = ["Pilates em grupo", "Pilates"];

const TIME = 3_600_000;
const hoursAgo = (h: number) => new Date(Date.now() - h * TIME).toISOString();
function day(days: number) {
  const sp = new Date(Date.now() - 3 * TIME + days * 24 * TIME);
  return sp.toISOString().slice(0, 10);
}

const NEW_CONTACTS = [
  { n: 1, name: "Sérgio Tavares", phone_number: "+5511987650031", email: "sergio.tavares@email.com" },
  { n: 2, name: "Patrícia Lemos", phone_number: "+5511987650032" },
  { n: 3, name: "Ricardo Nunes", phone_number: "+5511987650033" },
];

type Owner = "helena" | "ana" | "carlos" | "bia" | null;
type Deal = {
  n: number;
  titulo: string;
  etapa: string;
  contato: string;
  reais: number;
  dono: Owner;
  horasNaEtapa: number;
  tags?: string[];
  descricao?: string;
  fechamento?: string;
  motivoDaPerda?: string;
};

export async function seed(c: Context) {
  const { db, org, pessoa: person, agenteId: agentId, funil: pipeline } = c;

  const ids = Array.from({ length: 12 }, (_, i) => dealId(i + 1));
  assertNoError(await db.from("crm_leads").delete().eq("organization_id", org).in("id", ids), "limpar negócios");
  assertNoError(
    await db.from("contacts").delete().eq("organization_id", org).in("id", NEW_CONTACTS.map((x) => newContactId(x.n))),
    "limpar contatos",
  );
  const leftovers = requireValue(
    await db.from("crm_pipelines").select("id").eq("organization_id", org).in("name", LESSON_PIPELINES),
    "funis das lições",
  ) as Array<{ id: string }>;
  for (const f of leftovers) {
    assertNoError(await db.from("crm_leads").delete().eq("organization_id", org).eq("pipeline_id", f.id), "negócios do funil da lição");
    assertNoError(await db.from("crm_stages").delete().eq("organization_id", org).eq("pipeline_id", f.id), "etapas do funil da lição");
    assertNoError(await db.from("crm_pipelines").delete().eq("organization_id", org).eq("id", f.id), "funil da lição");
  }

  assertNoError(await db.from("crm_pipelines").update({ slug: "pacientes" }).eq("organization_id", org).eq("id", pipeline.id), "endereço do funil");
  const all = requireValue(
    await db.from("crm_stages").select("id, is_lost").eq("pipeline_id", pipeline.id).order("position"),
    "etapas por posição",
  ) as Array<{ id: string; is_lost: boolean }>;
  for (const [i, name] of ["Reavaliação", "High", "Pós-tratamento"].entries()) {
    const e = all[4 + i];
    if (e && !e.is_lost) assertNoError(await db.from("crm_stages").update({ name: name }).eq("id", e.id), `etapa ${name}`);
  }

  const stages = requireValue(
    await db.from("crm_stages").select("id, name").eq("pipeline_id", pipeline.id).eq("is_archived", false),
    "etapas",
  ) as Array<{ id: string; name: string }>;
  const stage = (name: string) => {
    const e = stages.find((x) => x.name === demo(name));
    if (!e) throw new Error(`etapa "${name}" não existe no funil Pacientes`);
    return e.id;
  };
  const lost = requireValue(
    await db.from("crm_stages").select("id").eq("pipeline_id", pipeline.id).eq("is_lost", true).eq("is_archived", false).order("position").limit(1).single(),
    "etapa de perda",
  ) as { id: string };

  assertNoError(
    await db.from("contacts").insert(NEW_CONTACTS.map(({ n, ...x }) => ({ id: newContactId(n), organization_id: org, ...x }))),
    "new contacts",
  );

  const DEALS: Deal[] = [
    {
      n: 1, titulo: "Avaliação de fisioterapia — Roberto Almeida", etapa: "First contact", contato: contactId(2),
      reais: 180, dono: "ana", horasNaEtapa: 3, tags: ["fisioterapia"],
      descricao: "Dor no joelho direito depois da corrida. Prefere horário cedo.",
    },
    {
      n: 2, titulo: "Pacote de pilates — Camila Rocha", etapa: "First contact", contato: contactId(7),
      reais: 960, dono: "bia", horasNaEtapa: 5, tags: ["pilates"],
    },
    {
      n: 3, titulo: "Consulta nutricional — Pedro Henrique Lima", etapa: "First contact", contato: contactId(4),
      reais: 280, dono: null, horasNaEtapa: 2,
    },
    {
      n: 4, titulo: "Avaliação odontológica — Sérgio Tavares", etapa: "Consulta agendada", contato: newContactId(1),
      reais: 150, dono: "helena", horasNaEtapa: 4 * 24, tags: ["odontologia"], fechamento: day(-3),
      descricao: "Ficou de confirmar a data da avaliação e não voltou mais.",
    },
    {
      n: 5, titulo: "Clareamento dental — Juliana Castro", etapa: "Consulta agendada", contato: contactId(3),
      reais: 1200, dono: "carlos", horasNaEtapa: 8, tags: ["odontologia"], fechamento: day(10),
    },
    {
      n: 6, titulo: "Pacote de 10 sessões de fisioterapia — Lucas Martins", etapa: "Em tratamento", contato: contactId(6),
      reais: 1500, dono: "ana", horasNaEtapa: 3 * 24, tags: ["fisioterapia"],
    },
    {
      n: 7, titulo: "Acompanhamento nutricional — Tereza Gomes", etapa: "Em tratamento", contato: contactId(12),
      reais: 840, dono: "helena", horasNaEtapa: 6 * 24,
    },
    {
      n: 8, titulo: "Retorno de nutrição — Patrícia Lemos", etapa: "Follow-up", contato: newContactId(2),
      reais: 200, dono: "ana", horasNaEtapa: 2 * 24,
    },
    {
      n: 9, titulo: "Implante dentário — Ricardo Nunes", etapa: "", contato: newContactId(3),
      reais: 4500, dono: "carlos", horasNaEtapa: 5 * 24, tags: ["odontologia"], motivoDaPerda: "price",
    },
  ];

  for (const [i, x] of DEALS.entries()) {
    const lostLocal = Boolean(x.motivoDaPerda);
    const stageId = lostLocal ? lost.id : stage(x.etapa);
    const won = x.etapa === "Em tratamento";
    const humanOwner = x.dono && x.dono !== "bia" ? person[x.dono] : null;
    const entered = hoursAgo(x.horasNaEtapa);
    assertNoError(await db.from("crm_leads").insert({
      id: dealId(x.n), organization_id: org, pipeline_id: pipeline.id, stage_id: stageId,
      title: x.titulo, description: x.descricao ?? null, contact_id: x.contato,
      value_cents: x.reais * 100, currency: "BRL",
      status: lostLocal ? "lost" : won ? "won" : "open",
      closed_at: lostLocal || won ? entered : null,
      lost_reason: x.motivoDaPerda ?? null,
      owner_user_id: humanOwner,
      owner_agent_id: x.dono === "bia" ? agentId : null,
      owner_kind: x.dono === "bia" ? "ai" : humanOwner ? "user" : null,
      assigned_at: x.dono ? entered : null,
      tags: x.tags ?? [],
      expected_close_date: x.fechamento ?? null,
      position_in_stage: 2000 + i * 1000,
      stage_changed_at: entered, last_activity_at: entered, created_at: hoursAgo(x.horasNaEtapa + 24),
    }), `negócio ${x.titulo}`);
  }
}
