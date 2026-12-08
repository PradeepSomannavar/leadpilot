import { demoText as demo } from "../espanhol-demonstracao";
import { type Context, contactId, requireValue, timeAgo, assertNoError } from "../semear-demonstracao";

const proposalId = (n: number) => `f1b00002-0000-4000-8000-${String(n).padStart(12, "0")}`;
const itemId = (n: number) => `f1b00003-0000-4000-8000-${String(n).padStart(12, "0")}`;
const IDS = [1, 2, 3, 4].map(proposalId);
const TEMPLATE = "empresa_plano_de_cuidado_bem_viver";

const DAY = 24 * 60;
const data = (minutesAgo: number, daysAfter: number) =>
  new Date(new Date(timeAgo(minutesAgo)).getTime() + daysAfter * 86_400_000).toISOString().slice(0, 10);

export async function clear(c: Context) {
  assertNoError(await c.db.from("crm_proposals").delete().eq("organization_id", c.org).in("id", IDS), "limpar propostas");
  assertNoError(
    await c.db.from("proposal_templates").delete().eq("organization_id", c.org).eq("slug", TEMPLATE),
    "limpar modelo das propostas",
  );
}

export async function seed(c: Context) {
  const { db, org, pessoa: person } = c;
  await clear(c);

  assertNoError(
    await db.from("platform_config").upsert(
      { chave: "MODULO_PROPOSTAS", valor: "ligado", eh_segredo: false, semeado_do_env: false, updated_by: person.helena },
      { onConflict: "chave" },
    ),
    "ligar o módulo Propostas",
  );
  const row = requireValue(await db.from("organizations").select("settings").eq("id", org).single(), "settings") as {
    settings: Record<string, unknown> | null;
  };
  const settings = row.settings ?? {};
  const proposals = (settings.proposals as Record<string, unknown> | undefined) ?? {};
  assertNoError(
    await db.from("organizations").update({ settings: { ...settings, proposals: { ...proposals, enabled: true } } }).eq("id", org),
    "ligar as propostas da empresa",
  );

  const section = (id: string, title: string, body: string) => ({
    id, title: demo(title), title_es: null, body: demo(body), body_es: null, required: true, conditional: false,
  });
  const SECTIONS = [
    section("resumo", "Summary", "Proposta de {{project.name}} para {{client.name}}, na Clínica Bem Viver."),
    section("objetivo", "Objetivo do tratamento", "{{project.objective}}"),
    section("investimento", "Investimento", "Valor total: {{investment.total_formatted}}. Esta proposta vale {{commercial_terms.validity_days}} dias."),
  ];
  assertNoError(
    await db.from("proposal_templates").insert({
      organization_id: org, slug: TEMPLATE, version: 1, base_slug: null, base_version: null,
      nome: demo("Plano de cuidado da clínica"),
      descricao: demo("Pacote de sessões com o objetivo do tratamento e o investimento."),
      sections: SECTIONS, section_order: SECTIONS.map((s) => s.id), is_active: true,
    }),
    "modelo das propostas",
  );

  const dealOf = async (n: number) =>
    (requireValue(
      await db.from("crm_leads").select("id").eq("organization_id", org).eq("contact_id", contactId(n)).limit(1).single(),
      `negócio do contato ${n}`,
    ) as { id: string }).id;
  const year = new Date().getFullYear();

  assertNoError(
    await db.from("crm_proposals").insert([
      {
        id: proposalId(1), organization_id: org, lead_id: await dealOf(1), contact_id: contactId(1),
        titulo: demo("Acompanhamento nutricional — 3 meses"), status: "rascunho",
        condicoes: demo("Pagamento em até 3x no cartão ou 5% de desconto no Pix."),
        total_cents: 84_000, moeda: "BRL", valid_until: data(25, 15), pricing_status: "manual", versao: 1,
        drafted_by_agent_id: c.agenteId, template_slug_sugerido: TEMPLATE, created_at: timeAgo(25),
      },
      {
        id: proposalId(2), organization_id: org, lead_id: await dealOf(5), contact_id: contactId(5),
        titulo: demo("Reabilitação pós-cirúrgica — 10 sessões"), status: "enviada",
        condicoes: demo("Pagamento em até 5x no cartão."), total_cents: 150_000, moeda: "BRL",
        valid_until: data(3 * DAY, 15), pricing_status: "manual", numero: 7, ano: year, versao: 1,
        template_slug: TEMPLATE, template_version: 1,
        briefing_json: {
          project: {
            name: demo("reabilitação pós-cirúrgica do joelho"),
            objective: demo("Recuperar a força e a amplitude do joelho em 10 sessões, com exercícios para fazer em casa."),
          },
        },
        sent_at: timeAgo(3 * DAY - 30), sent_by_user_id: person.helena, destinatario_nome: "Fernanda Oliveira",
        created_at: timeAgo(3 * DAY),
      },
      {
        id: proposalId(3), organization_id: org, lead_id: null, contact_id: contactId(6),
        titulo: demo("Pilates em grupo — plano semestral"), status: "aceita", total_cents: 108_000, moeda: "BRL",
        valid_until: data(40 * DAY, 15), pricing_status: "manual", numero: 5, ano: year, versao: 1,
        sent_at: timeAgo(40 * DAY), sent_by_user_id: person.helena, decided_at: timeAgo(38 * DAY),
        decided_by_user_id: person.ana, destinatario_nome: "Lucas Martins", created_at: timeAgo(40 * DAY + 60),
      },
      {
        id: proposalId(4), organization_id: org, lead_id: null, contact_id: contactId(8),
        titulo: demo("Tratamento odontológico completo"), status: "recusada", total_cents: 420_000, moeda: "BRL",
        valid_until: data(20 * DAY, 15), pricing_status: "manual", numero: 6, ano: year, versao: 1,
        sent_at: timeAgo(20 * DAY), sent_by_user_id: person.carlos, decided_at: timeAgo(17 * DAY),
        decided_by_user_id: person.carlos, decision_reason: "Preferiu fazer o tratamento em etapas.",
        destinatario_nome: "Beatriz Nogueira", created_at: timeAgo(20 * DAY + 60),
      },
    ]),
    "propostas",
  );

  const item = (n: number, proposal: number, description: string, quantity: number, price: number, position: number) => ({
    id: itemId(n), organization_id: org, proposal_id: proposalId(proposal), product_id: null,
    descricao: demo(description), quantidade: quantity, preco_unitario_cents: price, desconto_cents: 0, position: position,
  });
  assertNoError(
    await db.from("crm_proposal_items").insert([
      item(1, 1, "Consulta com a nutricionista", 3, 28_000, 1000),
      item(2, 2, "Sessão de fisioterapia", 10, 15_000, 1000),
      item(3, 3, "Mensalidade do pilates em grupo", 6, 18_000, 1000),
      item(4, 4, "Tratamento odontológico completo", 1, 420_000, 1000),
    ]),
    "itens das propostas",
  );
}
