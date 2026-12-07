import { type Context, requireValue, assertNoError } from "../semear-demonstracao";

const CLINIC_TEMPLATE = "empresa_pacote_de_nutricao_3_meses";
const FROM_LESSONS = ["empresa_plano_de_tratamento_fisioterapia", "projeto_personalizado"];

const section = (id: string, title: string, body: string, conditional = false) => ({
  id, title, title_es: null, body, body_es: null, required: !conditional, conditional,
});

const SECTIONS = [
  section("resumo", "Summary", "Esta proposta apresenta o {{project.name}} para {{client.name}}, com acompanhamento da Dra. Lívia Andrade, nutricionista da Clínica Bem Viver."),
  section("objetivo", "Objetivo do acompanhamento", "Objetivo combinado na primeira conversa: {{project.objective}}."),
  section("incluido", "What's included", "{{included.list}}"),
  section("nao_incluido", "What's not included", "{{excluded.list}}", true),
  section("investimento", "Investimento", "Valor total: {{investment.total_formatted}}. Esta proposta vale {{commercial_terms.validity_days}} dias."),
];

export async function seed(c: Context) {
  const { db, org, pessoa: person } = c;
  assertNoError(
    await db.from("platform_config").upsert(
      { chave: "MODULO_PROPOSTAS", valor: "ligado", eh_segredo: false, semeado_do_env: false, updated_by: person.helena },
      { onConflict: "chave" },
    ),
    "ligar o módulo Propostas",
  );
  const row = requireValue(await db.from("organizations").select("settings").eq("id", org).single(), "settings") as { settings: Record<string, unknown> | null };
  const settings = row.settings ?? {};
  const proposals = (settings.proposals as Record<string, unknown> | undefined) ?? {};
  assertNoError(
    await db.from("organizations").update({ settings: { ...settings, proposals: { ...proposals, enabled: true } } }).eq("id", org),
    "ligar as propostas da empresa",
  );

  assertNoError(
    await db.from("proposal_templates").delete().eq("organization_id", org).in("slug", [CLINIC_TEMPLATE, ...FROM_LESSONS]),
    "limpar modelos",
  );
  assertNoError(
    await db.from("proposal_templates").insert({
      organization_id: org, slug: CLINIC_TEMPLATE, version: 1, base_slug: null, base_version: null,
      nome: "Pacote de nutrição — 3 meses",
      descricao: "Acompanhamento nutricional com consultas mensais e plano alimentar.",
      sections: SECTIONS, section_order: SECTIONS.map((s) => s.id), is_active: true,
    }),
    "modelo da clínica",
  );
}
