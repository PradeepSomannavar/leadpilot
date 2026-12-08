import { type Context, requireValue, assertNoError } from "../semear-demonstracao";
import { demoText as demo } from "../espanhol-demonstracao";

const id = (block: string, n: number) => `d111${block}-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const PILATES_PIPELINE = id("0000", 1);
const stageId = (n: number) => id("0100", n);
const dealId = (n: number) => id("0200", n);
const contactId = (n: number) => id("0300", n);

const TIME = 3_600_000;
const hoursAgo = (h: number) => new Date(Date.now() - h * TIME).toISOString();

const STAGES = [
  { n: 1, nome: "New", slug: "novo", passo: "new" },
  { n: 2, nome: "Waitlist", slug: "lista-de-espera" },
  { n: 3, nome: "Aula experimental marcada", slug: "aula-experimental-marcada", passo: "negotiating" },
  {
    n: 4,
    nome: "Aula experimental feita",
    slug: "aula-experimental-feita",
    janelaHoras: 48,
    avisar: true,
  },
  { n: 5, nome: "Matrícula feita", slug: "matricula-feita", passo: "won", ganho: true },
  { n: 6, nome: "Não seguiu", slug: "nao-seguiu", passo: "lost", perda: true },
] as const;

const CONTACTS = [
  { n: 1, name: "Marina Duarte", phone_number: "+5511987651101", email: "marina.duarte@exemplo.com.br" },
  { n: 2, name: "Gustavo Prado", phone_number: "+5511987651102" },
  { n: 3, name: "Larissa Moura", phone_number: "+5511987651103" },
  { n: 4, name: "Otávio Ribeiro", phone_number: "+5511987651104" },
  { n: 5, name: "Beatriz Nogueira", phone_number: "+5511987651105", email: "beatriz.nogueira@exemplo.com.br" },
  { n: 6, name: "Bruno Lacerda", phone_number: "+5511987651106" },
];

type Owner = "ana" | "helena" | null;
const OPEN: Array<{ n: number; titulo: string; nome: string; etapa: number; reais: number; horas: number; dono: Owner }> = [
  { n: 1, titulo: "Pacote de 10 aulas", nome: "Marina Duarte", etapa: 1, reais: 640, horas: 5, dono: "ana" },
  { n: 2, titulo: "Aula experimental", nome: "Gustavo Prado", etapa: 1, reais: 0, horas: 30, dono: null },
  { n: 3, titulo: "Pilates para gestante", nome: "Larissa Moura", etapa: 2, reais: 320, horas: 3 * 24, dono: "ana" },
  { n: 4, titulo: "Pilates para dor nas costas", nome: "Otávio Ribeiro", etapa: 2, reais: 320, horas: 6 * 24, dono: null },
  { n: 5, titulo: "Plano trimestral", nome: "Beatriz Nogueira", etapa: 3, reais: 870, horas: 20, dono: "helena" },
  { n: 6, titulo: "Plano mensal", nome: "Bruno Lacerda", etapa: 4, reais: 320, horas: 10, dono: "ana" },
];

const CLOSED: Array<{ n: number; nome: string; caminho: number[]; motivo?: string; diasAtras: number }> = [
  { n: 21, nome: "Sílvia Rangel", caminho: [1, 3, 4, 5], diasAtras: 95 },
  { n: 22, nome: "Daniel Moreira", caminho: [1, 3, 4, 5], diasAtras: 88 },
  { n: 23, nome: "Paula Teixeira", caminho: [1, 3, 4, 5], diasAtras: 74 },
  { n: 24, nome: "Rafael Antunes", caminho: [1, 3, 4, 5], diasAtras: 61 },
  { n: 25, nome: "Jéssica Barros", caminho: [1, 3, 4, 5], diasAtras: 47 },
  { n: 26, nome: "Marcos Pires", caminho: [1, 3, 4, 5], diasAtras: 33 },
  { n: 27, nome: "Vanessa Lopes", caminho: [3, 4, 5], diasAtras: 26 },
  { n: 28, nome: "Igor Freitas", caminho: [3, 4, 5], diasAtras: 15 },
  { n: 29, nome: "Caio Mendes", caminho: [1, 3, 6], motivo: "price", diasAtras: 80 },
  { n: 30, nome: "Letícia Araújo", caminho: [1, 3, 6], motivo: "no_response", diasAtras: 52 },
  { n: 31, nome: "Simone Prates", caminho: [3, 6], motivo: "no_response", diasAtras: 40 },
  { n: 32, nome: "André Faria", caminho: [3, 6], motivo: "price", diasAtras: 21 },
  { n: 33, nome: "Natália Cunha", caminho: [3, 4, 6], motivo: "no_response", diasAtras: 12 },
];

export async function clear(c: Context) {
  const { db, org } = c;
  const pipelines = requireValue(
    await db.from("crm_pipelines").select("id").eq("organization_id", org).or(`id.eq.${PILATES_PIPELINE},name.eq.Pilates,slug.eq.pilates`),
    "funis a limpar",
  ) as Array<{ id: string }>;
  for (const f of pipelines) {
    assertNoError(await db.from("crm_leads").delete().eq("organization_id", org).eq("pipeline_id", f.id), "negócios do funil Pilates");
    assertNoError(await db.from("crm_stages").delete().eq("organization_id", org).eq("pipeline_id", f.id), "etapas do funil Pilates");
    assertNoError(await db.from("crm_pipelines").delete().eq("organization_id", org).eq("id", f.id), "funil Pilates");
  }
  assertNoError(
    await db.from("contacts").delete().eq("organization_id", org).in("id", CONTACTS.map((x) => contactId(x.n))),
    "contatos do funil Pilates",
  );
}

export async function seed(c: Context) {
  const { db, org, pessoa: person } = c;
  await clear(c);

  assertNoError(
    await db.from("crm_pipelines").insert({
      id: PILATES_PIPELINE,
      organization_id: org,
      name: demo("Pilates"),
      slug: "pilates",
      is_default: false,
      is_archived: false,
      is_client_pipeline: false,
      position: 2000,
      vocabulary: { lead: demo("Aluno"), deal: demo("Plan"), won: demo("Matriculado"), lost: demo("Desistiu") },
      settings: { fields: [], lost_reasons: [] },
    }),
    "funil Pilates",
  );

  for (const e of STAGES) {
    assertNoError(
      await db.from("crm_stages").insert({
        id: stageId(e.n),
        organization_id: org,
        pipeline_id: PILATES_PIPELINE,
        name: demo(e.nome),
        slug: e.slug,
        position: e.n * 1000,
        is_won: "ganho" in e,
        is_lost: "perda" in e,
        is_archived: false,
        agent_stage_hint: "passo" in e ? e.passo : null,
        expected_duration_hours: "janelaHoras" in e ? e.janelaHoras : null,
        avisar_na_central: "avisar" in e,
        win_probability: e.n === 1 ? 10 : null,
      }),
      `etapa ${e.nome}`,
    );
  }

  assertNoError(
    await db.from("contacts").insert(CONTACTS.map(({ n, ...x }) => ({ id: contactId(n), organization_id: org, ...x }))),
    "contatos do funil Pilates",
  );
  for (const [i, x] of OPEN.entries()) {
    const entered = hoursAgo(x.horas);
    const owner = x.dono ? person[x.dono] : null;
    assertNoError(
      await db.from("crm_leads").insert({
        id: dealId(x.n),
        organization_id: org,
        pipeline_id: PILATES_PIPELINE,
        stage_id: stageId(x.etapa),
        title: `${demo(x.titulo)} — ${x.nome}`,
        contact_id: contactId(x.n),
        value_cents: x.reais ? x.reais * 100 : null,
        currency: "BRL",
        status: "open",
        owner_user_id: owner,
        owner_kind: owner ? "user" : null,
        assigned_at: owner ? entered : null,
        tags: [],
        position_in_stage: 1000 + i * 1000,
        stage_changed_at: entered,
        last_activity_at: entered,
        created_at: hoursAgo(x.horas + 24),
      }),
      `negócio ${x.titulo}`,
    );
  }

  for (const [i, x] of CLOSED.entries()) {
    const won = !x.motivo;
    const last = x.caminho[x.caminho.length - 1]!;
    const when = (step: number) => hoursAgo((x.diasAtras + 2 * (x.caminho.length - 1 - step)) * 24);
    const closed = when(x.caminho.length - 1);
    assertNoError(
      await db.from("crm_leads").insert({
        id: dealId(x.n),
        organization_id: org,
        pipeline_id: PILATES_PIPELINE,
        stage_id: stageId(last),
        title: `${demo("Plano mensal")} — ${x.nome}`,
        contact_id: null,
        value_cents: 32000,
        currency: "BRL",
        status: won ? "won" : "lost",
        closed_at: closed,
        lost_reason: x.motivo ?? null,
        owner_user_id: person.ana,
        owner_kind: "user",
        assigned_at: when(0),
        tags: [],
        position_in_stage: 1000 + i * 1000,
        stage_changed_at: closed,
        last_activity_at: closed,
        created_at: when(0),
      }),
      `negócio encerrado ${x.nome}`,
    );
    const changes = x.caminho.slice(1).map((to, k) => ({
      organization_id: org,
      lead_id: dealId(x.n),
      source_module: "crm",
      type: "stage_changed",
      payload: { from_stage_id: stageId(x.caminho[k]!), to_stage_id: stageId(to), pipeline_id: PILATES_PIPELINE },
      performed_at: when(k + 1),
      performed_by_user_id: person.ana,
      actor_kind: "user",
    }));
    assertNoError(await db.from("crm_lead_activities").insert(changes), `histórico de ${x.nome}`);
  }
}
