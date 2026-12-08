import { type Context, requireValue, timeAgo, assertNoError } from "../semear-demonstracao";

const uuid = (prefix: string) => (n: number) => `${prefix}-0000-4000-8000-${String(n).padStart(12, "0")}`;
const sourceId = uuid("0e0b0000");
const captureId = uuid("0e0c0000");
const ruleId = uuid("0e0d0000");
const executionId = uuid("0e0e0000");
const receiptId = uuid("0e0f0000");
const dealId = uuid("0e0a0000");
const contactId = uuid("0e090000");

export const LESSON_SOURCE = "Formulário de avaliação postural";
export const LESSON_AUTOMATION = "Avisar o laboratório de horário marcado";

const DAY = 24 * 60;
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36";

export async function seed(c: Context) {
  const { db, org, pessoa: person, sessao: session, funil: pipeline } = c;
  const [firstContact, scheduledAppointment] = pipeline.etapas;
  if (!firstContact || !scheduledAppointment) throw new Error("o funil Pacientes precisa de pelo menos 2 etapas");

  const fixedSources = [1, 2, 3].map(sourceId);
  const fromLesson = requireValue(
    await db.from("webhook_sources").select("id").eq("organization_id", org).eq("name", LESSON_SOURCE),
    "fontes da lição",
  ) as Array<{ id: string }>;
  const allSources = [...fixedSources, ...fromLesson.map((f) => f.id)];
  const tokens = requireValue(
    await db.from("webhook_sources").select("path_token").eq("organization_id", org).in("id", allSources),
    "tokens",
  ) as Array<{ path_token: string }>;
  if (tokens.length) {
    assertNoError(await db.from("webhook_events_log").delete().eq("organization_id", org).in("webhook_path_token", tokens.map((t) => t.path_token)), "limpar recebimentos");
  }
  assertNoError(await db.from("webhook_lead_captures").delete().eq("organization_id", org).in("webhook_source_id", allSources), "limpar captações das fontes");
  assertNoError(await db.from("webhook_lead_captures").delete().eq("organization_id", org).in("id", [1, 2, 3, 4, 5].map(captureId)), "limpar captações");
  assertNoError(await db.from("webhook_sources").delete().eq("organization_id", org).in("id", allSources), "limpar fontes");
  assertNoError(await db.from("automation_rules").delete().eq("organization_id", org).in("id", [1, 2, 3].map(ruleId)), "limpar automações");
  assertNoError(await db.from("automation_rules").delete().eq("organization_id", org).eq("name", LESSON_AUTOMATION), "limpar automação da lição");
  const tests = requireValue(
    await db.from("contacts").select("id").eq("organization_id", org).eq("name", "Lead de Teste"),
    "contatos de teste",
  ) as Array<{ id: string }>;
  if (tests.length) {
    const ids = tests.map((t) => t.id);
    assertNoError(await db.from("crm_leads").delete().eq("organization_id", org).in("contact_id", ids), "limpar leads de teste");
    assertNoError(await db.from("contacts").delete().eq("organization_id", org).in("id", ids), "limpar contatos de teste");
  }

  const TOKEN = ["bV7kQ2nR9xLp4tWz8cYh3mJd6sFa1gEuKo2R", "pL3sT8vB1nQ6wE9rY4uI7oZ2xC5mK0aHf6Dt", "dH5jN2kV8bM1qW4eR7tY0uP3sX6zC9lAg3Yh"];
  const authorship = (minutes: number) => ({ last_change_actor_kind: "user", last_change_at: timeAgo(minutes) });
  assertNoError(await db.from("webhook_sources").insert([
    {
      id: sourceId(1), name: "Formulário do site — Avaliação nutricional", path_token: TOKEN[0], is_active: true,
      default_stage_id: firstContact, last_received_at: timeAgo(25), created_at: timeAgo(3 * DAY), ...authorship(3 * DAY),
      form_fields: [{ key: "objetivo", label: "Qual é o seu objetivo?", type: "select", required: true, options: ["Emagrecer", "Ganhar massa muscular", "Reeducação alimentar"] }],
    },
    {
      id: sourceId(2), name: "Landing page — Pilates para iniciantes", path_token: TOKEN[1], is_active: false,
      default_stage_id: firstContact, last_received_at: timeAgo(9 * DAY), created_at: timeAgo(40 * DAY), ...authorship(8 * DAY), form_fields: [],
    },
    {
      id: sourceId(3), name: "Campanha de clareamento dental", path_token: TOKEN[2], is_active: true,
      default_stage_id: firstContact, last_received_at: timeAgo(3 * 60), created_at: timeAgo(10 * DAY), ...authorship(10 * DAY), form_fields: [],
    },
  ].map((f) => ({ ...f, organization_id: org, default_pipeline_id: pipeline.id, created_by_user_id: person.helena, field_map: {} }))), "fontes");

  const PEOPLE = [
    { n: 1, nome: "Larissa Mendes", telefone: "+5511987650041", email: "larissa.mendes@email.com", minutos: 25, fonte: 1, titulo: "Avaliação nutricional — Larissa Mendes" },
    { n: 3, nome: "Rodrigo Pacheco", telefone: "+5511987650043", email: null, minutos: 3 * 60, fonte: 3, titulo: "Clareamento dental — Rodrigo Pacheco" },
    { n: 5, nome: "Vanessa Couto", telefone: "+5511987650045", email: "vanessa.couto@email.com", minutos: 9 * DAY, fonte: 2, titulo: "Pilates para iniciantes — Vanessa Couto" },
  ];
  assertNoError(await db.from("contacts").insert(PEOPLE.map((p) => ({
    id: contactId(p.n), organization_id: org, name: p.nome, phone_number: p.telefone, email: p.email, tags: [],
  }))), "contatos dos formulários");
  assertNoError(await db.from("crm_leads").insert(PEOPLE.map((p) => ({
    id: dealId(p.n), organization_id: org, pipeline_id: pipeline.id, stage_id: firstContact, title: p.titulo,
    contact_id: contactId(p.n), status: "open", source: "webhook", webhook_source_id: sourceId(p.fonte), created_at: timeAgo(p.minutos),
  }))), "negócios dos formulários");

  const nameOf = (f: number) => ["", "Formulário do site — Avaliação nutricional", "Landing page — Pilates para iniciantes", "Campanha de clareamento dental"][f]!;
  const CAPTURES = [
    {
      n: 1, fonte: 1, minutos: 25, outcome: "criado", lead: 1, nome: "Larissa Mendes", telefone: "+5511987650041", email: "larissa.mendes@email.com",
      fields: { objetivo: "Reeducação alimentar" }, utm: { utm_source: "instagram", utm_campaign: "avaliacao-outubro" },
      origin: "https://www.clinicabemviver.com.br/avaliacao-nutricional", ip: "187.45.120.33", ua: IPHONE,
    },
    {
      n: 2, fonte: 1, minutos: 24, outcome: "duplicado", lead: 1, nome: "Larissa Mendes", telefone: "+5511987650041", email: "larissa.mendes@email.com",
      fields: { objetivo: "Reeducação alimentar" }, utm: { utm_source: "instagram", utm_campaign: "avaliacao-outubro" },
      origin: "https://www.clinicabemviver.com.br/avaliacao-nutricional", ip: "187.45.120.33", ua: IPHONE,
    },
    {
      n: 3, fonte: 3, minutos: 3 * 60, outcome: "criado", lead: 3, nome: "Rodrigo Pacheco", telefone: "+5511987650043", email: null,
      fields: {}, utm: { utm_source: "google", utm_campaign: "clareamento" },
      origin: "https://www.clinicabemviver.com.br/clareamento", ip: "200.150.33.12", ua: WINDOWS,
    },
    {
      n: 4, fonte: 1, minutos: 5 * 60, outcome: "recusado", lead: null, nome: null, telefone: null, email: null, motivo: "sem_campo_mapeavel",
      fields: { "your-subject": "Consultation", "your-message": "Quero marcar uma avaliação" }, utm: {},
      origin: "https://www.clinicabemviver.com.br/contato", ip: "177.92.10.4", ua: WINDOWS,
    },
    {
      n: 5, fonte: 2, minutos: 9 * DAY, outcome: "criado", lead: 5, nome: "Vanessa Couto", telefone: "+5511987650045", email: "vanessa.couto@email.com",
      fields: {}, utm: { utm_source: "facebook", utm_campaign: "pilates-iniciantes" },
      origin: "https://pilates.clinicabemviver.com.br/", ip: "189.6.44.71", ua: IPHONE,
    },
  ] as const;
  assertNoError(await db.from("webhook_lead_captures").insert(CAPTURES.map((x) => ({
    id: captureId(x.n), organization_id: org, webhook_source_id: sourceId(x.fonte), source_name: nameOf(x.fonte),
    lead_id: x.lead ? dealId(x.lead) : null, contact_id: x.lead ? contactId(x.lead) : null,
    outcome: x.outcome, reject_reason: "motivo" in x ? x.motivo : null,
    captured_name: x.nome, captured_phone: x.telefone, captured_email: x.email,
    fields: x.fields, utm: x.utm, remote_ip: x.ip, user_agent: x.ua, origin: x.origin, received_at: timeAgo(x.minutos),
  }))), "captações");

  assertNoError(await db.from("webhook_events_log").insert(CAPTURES.map((x) => {
    const body = { nome: x.nome ?? undefined, telefone: x.telefone ?? undefined, email: x.email ?? undefined, ...x.fields, ...x.utm };
    return {
      id: receiptId(x.n), organization_id: org, provider: "generic", webhook_path_token: TOKEN[x.fonte - 1],
      raw_body: JSON.stringify(body), payload_parsed: body, valid_signature: null, status: "processed",
      processed_at: timeAgo(x.minutos), received_at: timeAgo(x.minutos),
    };
  })), "recebimentos");

  assertNoError(await db.from("automation_rules").insert([
    {
      id: ruleId(1), name: "Boas-vindas a quem preencher o formulário", trigger_event: "lead.created", is_active: false,
      actions: [{ type: "send_whatsapp_message", config: { channel_session_id: session, template: "Oi, {{primeiro_nome}}! Recebemos seu cadastro na Clínica Bem Viver. Já já a recepção fala com você." } }],
      created_at: timeAgo(30 * DAY),
    },
    {
      id: ruleId(2), name: "Avisar a agenda do consultório de cancelamento", trigger_event: "appointment.cancelled", is_active: true,
      actions: [{ type: "call_webhook", config: { url: "https://agenda.bemviver.example/cancelamentos" } }],
      created_at: timeAgo(20 * DAY), run_count: 4, last_run_at: timeAgo(90),
    },
    {
      id: ruleId(3), name: "Avisar o financeiro quando o paciente fechar", trigger_event: "lead.won", is_active: true,
      actions: [{ type: "call_webhook", config: { url: "https://financeiro.bemviver.example/novo-paciente" } }],
      created_at: timeAgo(12 * DAY), run_count: 7, last_run_at: timeAgo(35),
    },
  ].map((r) => ({ conditions: [], trigger_config: {}, run_count: 0, ...r, organization_id: org, created_by_user_id: person.helena, last_change_actor_kind: "user", last_change_at: r.created_at }))), "automações");

  assertNoError(await db.from("automation_rule_runs").insert([
    {
      id: executionId(1), rule_id: ruleId(3), status: "success", created_at: timeAgo(35),
      actions_result: [{ type: "call_webhook", status: "success", detail: { response_status: 200, attempt: 1, delivery_id: executionId(101) } }],
    },
    {
      id: executionId(2), rule_id: ruleId(2), status: "failed", created_at: timeAgo(90), error: "http_404",
      actions_result: [{ type: "call_webhook", status: "failed", error: "http_404", detail: { response_status: 404, attempts: 3, attempt: 3, delivery_id: executionId(102) } }],
    },
  ].map((r) => ({ ...r, organization_id: org, event_id: null }))), "execuções");
}
