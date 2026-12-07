import { type Context, requireValue, timeAgo, assertNoError } from "../semear-demonstracao";

const contact = (n: number) => `7a900000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const deal = (n: number) => `7a910000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const RULE = "7a920000-0000-4000-8000-000000000001";

const CONTACTS: Array<{ n: number; nome: string; tags: string[] }> = [
  { n: 1, nome: "Gustavo Pereira", tags: ["fisioterapia"] },
  { n: 2, nome: "Larissa Moura", tags: ["fisioterapia", "convenio"] },
  { n: 3, nome: "Henrique Batista", tags: ["Fisio"] },
  { n: 4, nome: "Vanessa Lopes", tags: ["Fisio", "particular"] },
  { n: 5, nome: "Marcos Vieira", tags: ["aguardando-exame"] },
  { n: 6, nome: "Simone Freitas", tags: ["aguardando-exame", "nutricao"] },
  { n: 7, nome: "Paulo Rezende", tags: ["promo-julho"] },
  { n: 8, nome: "Aline Costa", tags: ["promo-julho", "nutricao"] },
  { n: 9, nome: "Distribuidora Vida Natural", tags: ["fornecedor"] },
];

const VOCABULARY = [
  { tag: "convenio", cor: "#0091ff" },
  { tag: "particular", cor: "#00655a" },
  { tag: "primeira-consulta", cor: "#ffb224" },
  { tag: "fisioterapia", cor: "#ab4aba" },
];

export async function seed(c: Context) {
  const { db, org, pessoa: person, funil: pipeline } = c;

  assertNoError(await db.from("automation_rules").delete().eq("organization_id", org).eq("id", RULE), "limpar regra");
  assertNoError(await db.from("crm_leads").delete().eq("organization_id", org).in("id", [1, 2].map(deal)), "limpar negócios");
  assertNoError(await db.from("contacts").delete().eq("organization_id", org).in("id", CONTACTS.map((x) => contact(x.n))), "limpar contatos");

  assertNoError(
    await db.from("contacts").insert(
      CONTACTS.map((x, i) => ({
        id: contact(x.n), organization_id: org, name: x.nome, phone_number: `+55119876501${String(40 + i)}`, tags: x.tags,
        created_at: timeAgo((20 - i) * 24 * 60),
      })),
    ),
    "contatos",
  );

  assertNoError(
    await db.from("crm_leads").insert([
      { id: deal(1), contact_id: contact(1), title: "Sessões de fisioterapia — Gustavo Pereira", value_cents: 72000, tags: ["fisioterapia"] },
      { id: deal(2), contact_id: contact(6), title: "Acompanhamento nutricional — Simone Freitas", value_cents: 84000, tags: ["nutricao"] },
    ].map((l) => ({ ...l, organization_id: org, pipeline_id: pipeline.id, stage_id: pipeline.etapas[0]!, currency: "BRL", status: "open" }))),
    "negócios",
  );

  const created = timeAgo(10 * 24 * 60);
  assertNoError(
    await db.from("automation_rules").insert({
      id: RULE, organization_id: org, name: "Marcar quem precisa trazer exame", trigger_event: "lead.created",
      trigger_config: {}, conditions: [], is_active: false,
      actions: [{ type: "add_tag", config: { tags: ["aguardando-exame"] } }],
      created_at: created, created_by_user_id: person.helena, last_change_actor_kind: "user", last_change_at: created,
    }),
    "regra que escreve a etiqueta",
  );

  const row = requireValue(await db.from("organizations").select("settings").eq("id", org).single(), "settings") as { settings: Record<string, unknown> | null };
  assertNoError(
    await db.from("organizations").update({ settings: { ...(row.settings ?? {}), tags: VOCABULARY } }).eq("id", org),
    "vocabulário com cor",
  );
}
