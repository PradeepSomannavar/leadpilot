import { type Context, requireValue, timeAgo, assertNoError } from "../semear-demonstracao";
import { demoText as demo } from "../espanhol-demonstracao";

const contact = (n: number) => `c7a50000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const deal = (n: number) => `c7a51000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const sending = (n: number) => `c7a52000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const link = (n: number) => `c7a53000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const RULE = "c7a54000-0000-4000-8000-000000000001";
const DAY = 24 * 60;

const CONTACTS = [
  { n: 1, nome: "Patrícia Lemos" },
  { n: 2, nome: "Rodrigo Sales" },
  { n: 3, nome: "Bruna Tavares" },
  { n: 4, nome: "Eduardo Nakamura" },
  { n: 5, nome: "Sofia Andrade" },
  { n: 6, nome: "Marcelo Duarte" },
];

const LINK_NAMES = ["Instagram — link da bio", "Site — botão Agende sua avaliação", "Campanha Pilates — outubro"];

export async function seed(c: Context) {
  const { db, org, pessoa: person, funil: pipeline } = c;

  assertNoError(await db.from("meta_ads_click_refs").delete().eq("organization_id", org).in("tracking_link_id", [1, 2, 3].map(link)), "limpar cliques");
  assertNoError(await db.from("ad_tracking_links").delete().eq("organization_id", org).in("name", LINK_NAMES), "limpar links");
  assertNoError(await db.from("ad_conversion_dispatches").delete().eq("organization_id", org).in("id", [1, 2, 3, 4, 5, 6].map(sending)), "limpar envios");
  assertNoError(await db.from("meta_ads_conversion_rules").delete().eq("organization_id", org), "limpar regras da Meta");
  assertNoError(await db.from("ad_platform_connections").delete().eq("organization_id", org).eq("platform", "meta_ads"), "limpar conexão Meta");
  assertNoError(await db.from("meta_ads_landing_pages").delete().eq("organization_id", org), "limpar endereço de captura");
  assertNoError(await db.from("crm_leads").delete().eq("organization_id", org).in("id", [1, 2, 3, 4, 5, 6].map(deal)), "limpar negócios");
  assertNoError(await db.from("contacts").delete().eq("organization_id", org).in("id", CONTACTS.map((x) => contact(x.n))), "limpar contatos");

  assertNoError(await db.from("ad_platform_connections").insert({
    organization_id: org, platform: "meta_ads", dataset_id: "784512903615270", access_token_encrypted: "\\x0102",
    test_event_code: null, enabled: true, updated_by: person.helena,
  }), "conexão Meta");

  const stages = requireValue(
    await db.from("crm_stages").select("id, name, is_won").eq("pipeline_id", pipeline.id).order("position"),
    "etapas",
  ) as Array<{ id: string; name: string; is_won: boolean }>;
  const won = stages.find((e) => e.is_won)?.id;
  const scheduled = stages.find((e) => e.name === demo("Consulta agendada"))?.id;
  if (!won || !scheduled) throw new Error("funil Pacientes sem etapa de ganho ou sem \"Consulta agendada\"");

  assertNoError(await db.from("contacts").insert(CONTACTS.map((x, i) => ({
    id: contact(x.n), organization_id: org, name: x.nome, phone_number: `+55119876502${String(10 + i)}`, created_at: timeAgo((25 - i) * DAY),
  }))), "contatos");

  const DEALS = [
    { n: 1, titulo: "Fisioterapia, 10 sessões — Patrícia Lemos", centavos: 120000, ganho: true, dias: 9 },
    { n: 2, titulo: "Nutrição trimestral — Rodrigo Sales", centavos: 84000, ganho: true, dias: 6 },
    { n: 3, titulo: "Avaliação nutricional — Bruna Tavares", centavos: null, ganho: true, dias: 3 },
    { n: 4, titulo: "Tratamento ortodôntico — Eduardo Nakamura", centavos: 450000, ganho: true, dias: 2 },
    { n: 5, titulo: "Limpeza e clareamento — Sofia Andrade", centavos: 98000, ganho: true, dias: 0 },
    { n: 6, titulo: "Primeira consulta de fisioterapia — Marcelo Duarte", centavos: 25000, ganho: false, dias: 1 },
  ];
  assertNoError(await db.from("crm_leads").insert(DEALS.map((x, i) => ({
    id: deal(x.n), organization_id: org, pipeline_id: pipeline.id, stage_id: x.ganho ? won : scheduled,
    contact_id: contact(x.n), title: x.titulo, value_cents: x.centavos, currency: "BRL",
    status: x.ganho ? "won" : "open", closed_at: x.ganho ? timeAgo(x.dias * DAY + 60) : null,
    owner_user_id: person.helena, owner_kind: "user", position_in_stage: 9000 + i * 1000,
    stage_changed_at: timeAgo(x.dias * DAY + 60), created_at: timeAgo((x.dias + 5) * DAY),
  }))), "negócios");

  assertNoError(await db.from("meta_ads_conversion_rules").insert({
    id: RULE, organization_id: org, stage_id: scheduled, event_name: `MetaEtapa:${scheduled}`,
    meta_event: "LeadSubmitted", enabled: false, updated_by: person.helena,
  }), "regra da etapa");

  const base = { organization_id: org, platform: "meta_ads", currency: "BRL" };
  assertNoError(await db.from("ad_conversion_dispatches").insert([
    { id: sending(1), lead_id: deal(1), event_name: "Purchase", status: "sent", reason: null, detail: null, value_cents: 120000,
      event_id: `${deal(1)}:Purchase`, remote_request_id: "AqX7pQ2mZ9rT1vBkL0sYw3e", event_occurred_at: timeAgo(9 * DAY + 60), attempted_at: timeAgo(9 * DAY + 58) },
    { id: sending(2), lead_id: deal(2), event_name: "Purchase", status: "sent", reason: null, detail: null, value_cents: 84000,
      event_id: `${deal(2)}:Purchase`, remote_request_id: "B4nW8cHf1JqP6uZt2RmXo9a", event_occurred_at: timeAgo(6 * DAY + 60), attempted_at: timeAgo(6 * DAY + 58) },
    { id: sending(3), lead_id: deal(6), event_name: `MetaEtapa:${scheduled}`, meta_event_name: "LeadSubmitted", status: "sent", reason: null, detail: null,
      value_cents: null, event_id: `${deal(6)}:MetaEtapa:${scheduled}`, remote_request_id: "Cz3KdT7vQe0LpW5sYh8NbUi",
      event_occurred_at: timeAgo(DAY + 60), attempted_at: timeAgo(DAY + 58) },
    { id: sending(4), lead_id: deal(3), event_name: "Purchase", status: "skipped", reason: "sem_valor", detail: null, value_cents: null,
      event_id: `${deal(3)}:Purchase`, event_occurred_at: timeAgo(3 * DAY + 60), attempted_at: timeAgo(3 * DAY + 58) },
    { id: sending(5), lead_id: deal(4), event_name: "Purchase", status: "error", reason: "recusado_pela_plataforma",
      detail: "(#100) Invalid parameter: page_id or whatsapp_business_account_id is required for business_messaging events",
      value_cents: 450000, event_id: `${deal(4)}:Purchase`, event_occurred_at: timeAgo(2 * DAY + 60), attempted_at: timeAgo(2 * DAY + 58) },
    { id: sending(6), lead_id: deal(5), event_name: "Purchase", status: "skipped", reason: "nova_tentativa_agendada", detail: null,
      value_cents: 98000, event_id: `${deal(5)}:Purchase`, event_occurred_at: timeAgo(70), attempted_at: timeAgo(68) },
  ].map((l) => ({ ...base, ...l }))), "envios");

  const LINKS = [
    { n: 1, nome: LINK_NAMES[0]!, uso: "organico", utm: { utm_source: "instagram", utm_medium: "bio", utm_campaign: "perfil" }, ativo: true, dias: 40 },
    { n: 2, nome: LINK_NAMES[1]!, uso: "site", utm: { utm_source: "site", utm_medium: "botao", utm_campaign: "avaliacao-gratuita" }, ativo: true, dias: 30 },
    { n: 3, nome: LINK_NAMES[2]!, uso: "anuncio", utm: { utm_source: "meta", utm_medium: "cpc", utm_campaign: "pilates-outubro" }, ativo: false, dias: 20 },
  ];
  assertNoError(await db.from("ad_tracking_links").insert(LINKS.map((l) => ({
    id: link(l.n), organization_id: org, name: l.nome, whatsapp_e164: "+551140028922",
    message_template: "Olá! Quero agendar uma avaliação.", use_case: l.uso, utm: l.utm, enabled: l.ativo,
    created_at: timeAgo(l.dias * DAY),
  }))), "links");

  const clicks: Array<{ link: number; contato: number | null }> = [
    ...[1, 1, 1, 2, 2, 5, 5, 5, 5, null, null, null, null, null].map((ct) => ({ link: 1, contato: ct })),
    ...[3, 3, 4, 4, 4, null, null, null, null].map((ct) => ({ link: 2, contato: ct })),
  ];
  const UTM = Object.fromEntries(LINKS.map((l) => [l.n, l.utm]));
  assertNoError(await db.from("meta_ads_click_refs").insert(clicks.map((k, i) => ({
    organization_id: org, token: `CURSOCV${String(i).padStart(3, "0")}`, utm: UTM[k.link], query_raw: UTM[k.link],
    tracking_link_id: link(k.link), contact_id: k.contato === null ? null : contact(k.contato),
    matched_at: k.contato === null ? null : timeAgo((20 - i) * 60), created_at: timeAgo((20 - i) * 60 + 5),
  }))), "cliques");
}
