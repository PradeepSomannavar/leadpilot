import { type Context, requireValue, timeAgo, assertNoError } from "../semear-demonstracao";

const ORG = {
  sorriso: "ad000000-0000-4000-8000-000000000001",
  fisio: "ad000000-0000-4000-8000-000000000002",
  nutri: "ad000000-0000-4000-8000-000000000003",
};
const DAY = 86_400_000;
const deadlineDay = (offset: number) => {
  const d = new Date(Date.now() + offset * DAY);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())).toISOString();
};

const NAMES = ["Ana", "Bruno", "Carla", "Diego", "Elisa", "Fábio", "Gisele", "Hugo", "Isabela"];
const SURNAMES = ["Moraes", "Teixeira", "Barros", "Cardoso", "Pacheco", "Vieira"];
const QUESTIONS = [
  "Oi, queria marcar uma limpeza.",
  "Vocês fazem clareamento? Qual o valor?",
  "Preciso remarcar minha consulta de amanhã.",
  "Estou com dor de dente, tem encaixe hoje?",
  "Aceitam o convênio OdontoPrev?",
  "Qual o horário de atendimento no sábado?",
];

export async function seed(c: Context) {
  assertNoError(await c.db.from("organizations").delete().in("id", Object.values(ORG)), "apagar empresas de exemplo");
  assertNoError(
    await c.db.from("organizations").insert([
      { id: ORG.sorriso, slug: "rede-sorriso-pleno", legal_name: "Rede Sorriso Pleno Odontologia Ltda", display_name: "Rede Sorriso Pleno" },
      { id: ORG.fisio, slug: "fisiomove-reabilitacao", legal_name: "FisioMove Reabilitação Física Ltda", display_name: "FisioMove Reabilitação" },
      { id: ORG.nutri, slug: "nutrivida-consultorio", legal_name: "NutriVida Consultório de Nutrição Ltda", display_name: "NutriVida Consultório" },
    ].map((o) => ({ ...o, status: "active", onboarded_at: timeAgo(60 * 24 * 40) }))),
    "empresas de exemplo",
  );

  const session = requireValue(
    await c.db.from("channel_sessions").insert({
      organization_id: ORG.sorriso, provider: "waha", waha_session_name: "sorrisopleno-central", webhook_secret_encrypted: "\\x00",
      status: "WORKING", phone_number: "+551130457700", display_name: "Central Sorriso Pleno",
    }).select("id").single(),
    "número da Sorriso Pleno",
  ) as { id: string };
  const queue = Array.from({ length: 54 }, (_, i) => ({
    i,
    contato: `ad200000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
    nome: `${NAMES[i % NAMES.length]} ${SURNAMES[i % SURNAMES.length]}`,
    telefone: `+5511988800${String(i + 1).padStart(3, "0")}`,
    em: timeAgo(14 + i * 2),
    pergunta: QUESTIONS[i % QUESTIONS.length]!,
  }));
  assertNoError(
    await c.db.from("contacts").insert(queue.map((f) => ({ id: f.contato, organization_id: ORG.sorriso, name: f.nome, phone_number: f.telefone }))),
    "contatos da Sorriso Pleno",
  );
  assertNoError(
    await c.db.from("conversations").insert(queue.map((f) => ({
      organization_id: ORG.sorriso, contact_id: f.contato, channel_session_id: session.id, status: "pending",
      last_inbound_at: f.em, last_message_at: f.em, last_message_preview: f.pergunta, unread_count_for_assignee: 1,
    }))),
    "fila da Sorriso Pleno",
  );

  assertNoError(
    await c.db.from("lgpd_requests").insert([
      { organization_id: ORG.sorriso, request_type: "data_request", source: "manual", status: "received", received_at: timeAgo(60 * 24 * 10), due_at: deadlineDay(-3), created_at: timeAgo(60 * 24 * 10) },
      { organization_id: ORG.fisio, request_type: "redact", source: "manual", status: "received", received_at: timeAgo(60 * 24 * 12), due_at: deadlineDay(3), created_at: timeAgo(60 * 24 * 12) },
    ]),
    "pedidos de LGPD",
  );

  assertNoError(
    await c.db.from("ai_budgets").upsert([
      { organization_id: ORG.fisio, monthly_limit_cents: 10_000, current_month_consumed_cents: 9_200, enforcement_mode: "avisar" },
      { organization_id: ORG.nutri, monthly_limit_cents: 20_000, current_month_consumed_cents: 17_400, enforcement_mode: "bloquear" },
    ], { onConflict: "organization_id" }),
    "orçamentos de IA",
  );
}
