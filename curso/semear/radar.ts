import { type Context, timeAgo, assertNoError } from "../semear-demonstracao";

const id = (prefix: string, n: number) => `${prefix}-0000-4000-8000-${String(n).padStart(12, "0")}`;
const contact = (n: number) => id("be3a0000", n);
const conversation = (n: number) => id("be3b0000", n);
const deal = (n: number) => id("be3c0000", n);
const RESULT = id("be3e0000", 1);
const H = 60;

type Who = "cliente" | "ia" | "ana";
type Item = {
  n: number;
  nome: string;
  telefone: string;
  titulo: string;
  reais: number;
  frio: number;
  mensagens?: Array<[horas: number, quem: Who, texto: string]>;
  conversa?: "livre" | "ana" | "ia";
  donoAgente?: boolean;
};

const ITEMS: Item[] = [
  {
    n: 1, nome: "Sandra Vieira", telefone: "+5511987651001", titulo: "Alinhador invisível — Sandra Vieira", reais: 4800, frio: 5 * 24,
    mensagens: [
      [5 * 24 + 1, "cliente", "Oi! Queria saber o valor do aparelho invisível."],
      [5 * 24, "ia", "Oi, Sandra! Enviei o orçamento do alinhador para você. Ele vale até o fim da semana que vem."],
    ],
    conversa: "livre",
  },
  {
    n: 2, nome: "Paulo Teixeira", telefone: "+5511987651002", titulo: "Pacote de 10 sessões de fisioterapia — Paulo", reais: 1500, frio: 4 * 24,
    mensagens: [
      [4 * 24 + 1, "cliente", "Vocês fazem pacote de fisioterapia para dor lombar?"],
      [4 * 24, "ana", "Fazemos sim, Paulo! O pacote de 10 sessões sai por R$ 1.500,00. Quer agendar a avaliação?"],
    ],
    conversa: "ana",
  },
  {
    n: 3, nome: "Renata Duarte", telefone: "+5511987651003", titulo: "Avaliação nutricional — Renata Duarte", reais: 280, frio: 30,
    mensagens: [
      [31, "cliente", "A nutricionista faz acompanhamento para gestante?"],
      [30, "ia", "Faz sim, Renata! A Dra. Lívia acompanha gestantes. Quer ver um horário?"],
    ],
    conversa: "ia",
  },
  {
    n: 4, nome: "Gustavo Ramos", telefone: "+5511987651004", titulo: "Clareamento dental — Gustavo Ramos", reais: 900, frio: 50,
    mensagens: [
      [51, "cliente", "Quanto custa o clareamento? Vou ver com calma e te falo."],
      [50, "ia", "Claro, Gustavo! O clareamento sai por R$ 900,00. Fico à disposição."],
    ],
    conversa: "livre", donoAgente: true,
  },
  { n: 5, nome: "Marcos Azevedo", telefone: "+5511987651005", titulo: "Avaliação postural — Marcos Azevedo", reais: 250, frio: 40 },
];

export async function seed(c: Context) {
  const { db, org } = c;
  const ns = ITEMS.map((i) => i.n);
  assertNoError(await db.from("cron_jobs").delete().eq("organization_id", org).eq("id", RESULT), "limpar retorno");
  assertNoError(await db.from("crm_leads").delete().eq("organization_id", org).in("id", ns.map(deal)), "limpar negócios");
  assertNoError(await db.from("conversations").delete().eq("organization_id", org).in("id", ns.map(conversation)), "limpar conversas");
  assertNoError(await db.from("contacts").delete().eq("organization_id", org).in("id", ns.map(contact)), "limpar contatos");

  for (const i of ITEMS) {
    assertNoError(await db.from("contacts").insert({ id: contact(i.n), organization_id: org, name: i.nome, phone_number: i.telefone }), `contato ${i.nome}`);
    if (i.mensagens) {
      assertNoError(await db.from("conversations").insert({
        id: conversation(i.n), organization_id: org, contact_id: contact(i.n), channel_session_id: c.sessao, status: "open",
      }), `conversa ${i.nome}`);
      for (const [hours, who, text] of i.mensagens) {
        const at = timeAgo(hours * H);
        const received = who === "cliente";
        assertNoError(await db.from("messages").insert({
          organization_id: org, conversation_id: conversation(i.n), channel_session_id: c.sessao, contact_id: contact(i.n),
          type: "text", body: text, direction: received ? "inbound" : "outbound", status: received ? "received" : "read",
          sent_via: received ? "external_device" : who === "ana" ? "user" : "ai",
          sent_by_user_id: who === "ana" ? c.pessoa.ana : null, sent_at: at, created_at: at,
          ...(who === "ia" ? { metadata: { ai_generated: true } } : {}),
        }), `mensagem de ${i.nome}`);
        assertNoError(await db.rpc("fn_mark_conversation_message", {
          p_conv: conversation(i.n), p_direction: received ? "inbound" : "outbound", p_preview: text, p_at: at,
        }), `carimbo de ${i.nome}`);
      }
      if (i.conversa === "ana") {
        assertNoError(await db.rpc("fn_conversation_assign", {
          p_organization_id: org, p_conversation_id: conversation(i.n), p_to_user_id: c.pessoa.ana, p_reason: "claim",
        }), `atribuir ${i.nome}`);
      }
      if (i.conversa === "ia") {
        assertNoError(await db.from("conversations").update({ status: "ai_handling", assignee_kind: "ai" }).eq("id", conversation(i.n)), `IA em ${i.nome}`);
      }
      assertNoError(await db.from("conversations").update({ unread_count_for_assignee: 0 }).eq("id", conversation(i.n)), `lidas de ${i.nome}`);
    }
    const last = timeAgo(i.frio * H);
    assertNoError(await db.from("crm_leads").insert({
      id: deal(i.n), organization_id: org, pipeline_id: c.funil.id, stage_id: c.funil.etapas[0], title: i.titulo,
      contact_id: contact(i.n), value_cents: i.reais * 100, currency: "BRL", status: "open",
      created_at: last, last_activity_at: last,
      ...(i.donoAgente ? { owner_kind: "ai", owner_agent_id: c.agenteId } : {}),
    }), `negócio ${i.titulo}`);
    assertNoError(await db.from("crm_leads").update({ last_activity_at: last }).eq("id", deal(i.n)), `relógio de ${i.titulo}`);
  }

  assertNoError(await db.from("cron_jobs").insert({
    id: RESULT, organization_id: org, contact_id: contact(4), kind: "at", job_kind: "followup_turn",
    next_run_at: timeAgo(-50 * H), enabled: true,
  }), "retorno do Gustavo");
}
