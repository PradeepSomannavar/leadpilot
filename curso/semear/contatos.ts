import { type Context, contactId, requireValue, timeAgo, yesterdayAt, assertNoError } from "../semear-demonstracao";

const id = (n: number) => `be2c0000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const DAY = 24 * 60;

const CONTACTS = [
  {
    n: 1, name: "Gabriela Duarte", phone_number: "+5511987650021", email: "gabriela.duarte@email.com",
    tags: ["primeira-consulta"], source: "site", criado: 25, atividade: 25 as number | null,
  },
  {
    n: 2, name: "Ricardo Teixeira", phone_number: "+5511987650022", email: "ricardo.teixeira@email.com",
    tags: ["odontologia", "particular"], source: "import_csv", birthdate: "1978-11-02", criado: 40 * DAY, atividade: 9 * DAY,
  },
  {
    n: 3, name: "Sandra Lopes", phone_number: null, email: "sandra.lopes@email.com",
    tags: ["nutricao"], source: "manual", criado: 60 * DAY, atividade: 15 * DAY,
  },
  {
    n: 4, name: "Marcos Prado", phone_number: "+5511987650023", email: null,
    tags: [], source: "manual", is_personal: true, criado: 90 * DAY, atividade: 2 * DAY,
  },
  {
    n: 5, name: "Juliana Castro Silva", phone_number: "+551187650003", email: "juliana.castro@email.com",
    tags: ["convenio"], source: "import_csv", criado: 120 * DAY, atividade: null,
  },
];

const activityId = (n: number) => `be2d0000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export async function seed({ db, org, pessoa: person }: Context) {
  const ids = CONTACTS.map((c) => id(c.n));
  assertNoError(await db.from("contacts").delete().eq("organization_id", org).in("id", ids), "limpar contatos do módulo");
  assertNoError(
    await db.from("contacts").insert(
      CONTACTS.map(({ n, criado: created, atividade: activity, ...c }) => ({
        birthdate: null,
        is_personal: false,
        ...c,
        id: id(n),
        organization_id: org,
        created_at: timeAgo(created),
        last_activity_at: activity === null ? null : timeAgo(activity),
      })),
    ),
    "contatos do módulo",
  );

  const deal = requireValue(
    await db.from("crm_leads").select("id").eq("organization_id", org).eq("contact_id", contactId(5)).limit(1).single(),
    "negócio da Fernanda",
  ) as { id: string };
  const empty = { performed_by_user_id: null as string | null, reason: null as string | null, payload: {} };
  const ACTIVITIES = [
    { ...empty, n: 1, type: "lead_created", source_module: "whatsapp", actor_kind: "system", reason: "Chegou pela primeira mensagem no WhatsApp.", performed_at: yesterdayAt(16, 4) },
    { ...empty, n: 2, type: "stage_changed", source_module: "crm", actor_kind: "user", performed_by_user_id: person.helena, reason: "Retorno confirmado para quinta às 9h30 com o Dr. Paulo.", performed_at: timeAgo(124) },
    { ...empty, n: 3, type: "note", source_module: "crm", actor_kind: "user", performed_by_user_id: person.carlos, payload: { body: "Confirmar com o Dr. Paulo se precisa trocar o curativo no retorno." }, performed_at: timeAgo(110) },
  ];
  assertNoError(await db.from("crm_lead_activities").delete().eq("organization_id", org).in("id", ACTIVITIES.map((a) => activityId(a.n))), "limpar atividades do módulo");
  assertNoError(
    await db.from("crm_lead_activities").insert(
      ACTIVITIES.map(({ n, ...a }) => ({ ...a, id: activityId(n), organization_id: org, lead_id: deal.id, contact_id: contactId(5) })),
    ),
    "atividades da Fernanda",
  );
}
