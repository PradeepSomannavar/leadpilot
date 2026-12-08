import { type Context, contactId, requireValue, assertNoError } from "../semear-demonstracao";
import { demoText as demo } from "../espanhol-demonstracao";

const taskId = (n: number) => `7a5c0000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const CREATED_IN_LESSONS = [
  "Ligar para a Camila e confirmar a avaliação postural",
  "Mandar lembrete de jejum para os exames de sábado",
  "Lembrar os pacientes do jejum para o exame de sangue",
];

const LEAD_MARIANA = "Primeira consulta nutricional — Mariana";
const LEAD_FERNANDA = "Retorno pós-cirúrgico — Fernanda Oliveira";

function dayAt(days: number, h: number, m = 0) {
  const sp = new Date(Date.now() - 3 * 3_600_000);
  return new Date(Date.UTC(sp.getUTCFullYear(), sp.getUTCMonth(), sp.getUTCDate() + days, h + 3, m)).toISOString();
}

function stillToday() {
  const sp = new Date(Date.now() - 3 * 3_600_000);
  const minutes = Math.max(17 * 60, Math.ceil((sp.getUTCHours() * 60 + sp.getUTCMinutes() + 60) / 30) * 30);
  const limit = Math.min(minutes, 23 * 60 + 59);
  return dayAt(0, Math.floor(limit / 60), limit % 60);
}

export async function seed(c: Context) {
  const { db, org, pessoa: person } = c;

  const leads = requireValue(
    await db.from("crm_leads").select("id, title").eq("organization_id", org).in("title", [demo(LEAD_MARIANA), demo(LEAD_FERNANDA)]),
    "negócios da base",
  ) as Array<{ id: string; title: string }>;
  const lead = (title: string) => {
    const l = leads.find((x) => x.title === demo(title));
    if (!l) throw new Error(`negócio da base sumiu: ${title}`);
    return l.id;
  };

  const TASKS = [
    {
      n: 1, title: "Ligar para o Roberto e remarcar a fisioterapia",
      description: "Ele pediu para trocar a sessão de amanhã por causa do trabalho. Oferecer quarta ou sexta de manhã.",
      due_date: dayAt(-1, 10), priority: "high", status: "pending", assigned_to: person.helena, contact_id: contactId(2),
    },
    {
      n: 2, title: "Enviar o plano alimentar revisado da Mariana",
      description: "A nutricionista ajustou o café da manhã. Mandar o PDF e marcar o retorno.",
      due_date: dayAt(-2, 18), priority: "urgent", status: "pending", assigned_to: person.ana, contact_id: contactId(1), lead_id: lead(LEAD_MARIANA),
    },
    {
      n: 3, title: "Confirmar o retorno da Fernanda com o Dr. Paulo",
      description: "Retorno pós-cirúrgico de quinta às 9h30. Ver se precisa trocar o curativo.",
      due_date: stillToday(), priority: "high", status: "pending", assigned_to: person.helena, contact_id: contactId(5), lead_id: lead(LEAD_FERNANDA),
    },
    {
      n: 4, title: "Conferir as guias do convênio Unimed da Juliana",
      description: null,
      due_date: dayAt(2, 14), priority: "medium", status: "pending", assigned_to: person.carlos, contact_id: contactId(3),
    },
    {
      n: 5, title: "Repor luvas e máscaras do consultório odontológico",
      description: "Pedir ao fornecedor de sempre: 10 caixas de luvas M e 5 de máscaras.",
      due_date: dayAt(4, 9), priority: "low", status: "pending", assigned_to: person.ana,
    },
    {
      n: 6, title: "Montar a escala de férias da recepção",
      description: null,
      due_date: dayAt(5, 12), priority: "medium", status: "in_progress", assigned_to: person.helena,
    },
    {
      n: 7, title: "Revisar a tabela de preços das consultas particulares",
      description: "Comparar com as clínicas do bairro antes do reajuste de janeiro.",
      due_date: dayAt(12, 10), priority: "medium", status: "pending", assigned_to: person.carlos,
    },
    {
      n: 8, title: "Atualizar as fotos da clínica no perfil do WhatsApp",
      description: null,
      due_date: null, priority: "low", status: "pending", assigned_to: null,
    },
    {
      n: 9, title: "Enviar o endereço da clínica para a Fernanda",
      description: null,
      due_date: dayAt(-1, 15), priority: "medium", status: "done", assigned_to: person.helena, contact_id: contactId(5),
    },
    {
      n: 10, title: "Ligar para o Antônio sobre o pacote de pilates",
      description: "Ele disse que ia conversar com a esposa. Ele mesmo vai retornar.",
      due_date: dayAt(-3, 11), priority: "low", status: "cancelled", assigned_to: person.ana, contact_id: contactId(9),
    },
  ];

  assertNoError(await db.from("crm_tasks").delete().eq("organization_id", org).in("id", TASKS.map((t) => taskId(t.n))), "limpar tarefas");
  assertNoError(await db.from("crm_tasks").delete().eq("organization_id", org).in("title", CREATED_IN_LESSONS), "limpar tarefas das lições");

  const rows = TASKS.map(({ n, ...t }, i) => ({
    lead_id: null as string | null, contact_id: null as string | null, ...t,
    id: taskId(n), organization_id: org, created_by: person.helena,
    created_at: new Date(Date.now() - (i + 1) * 3_600_000).toISOString(),
  }));
  assertNoError(await db.from("crm_tasks").insert(rows), "tarefas");

  const ids = rows.map((t) => t.id);
  assertNoError(
    await db.from("crm_lead_activities").delete().eq("organization_id", org).eq("source_module", "tarefas").in("source_id", ids),
    "limpar linha do tempo das tarefas",
  );
  assertNoError(
    await db.from("crm_lead_activities").insert(
      rows.filter((t) => t.lead_id).map((t) => ({
        organization_id: org, lead_id: t.lead_id, contact_id: t.contact_id,
        type: "task_created", source_module: "tarefas", source_id: t.id,
        actor_kind: "user", actor_agent_id: null, performed_by_user_id: person.helena,
        reason: t.title.slice(0, 200), evidence: null,
        payload: { due_date: t.due_date, priority: t.priority },
        performed_at: t.created_at, created_at: t.created_at,
      })),
    ),
    "linha do tempo das tarefas",
  );
}
