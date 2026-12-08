import { type Context, contactId, requireValue, timeAgo, assertNoError } from "../semear-demonstracao";
import { demoText as demo } from "../espanhol-demonstracao";

const id = (prefix: string) => (n: number) => `${prefix}-0000-4000-8000-${String(n).padStart(12, "0")}`;
const dealId = id("be3c0000");
const activityId = id("be4c0000");
const ownContact = id("be2c0000");
const ownConversation = id("be1c0000");
const executionId = id("be5c0000");

const DAY = 24 * 60;
const LEAD_MARIANA = "Primeira consulta nutricional — Mariana";
const LEAD_FERNANDA = "Retorno pós-cirúrgico — Fernanda Oliveira";

type Who = "helena" | "ana" | "carlos" | "bia" | "sistema";
type Deal = "mariana" | "fernanda" | 1 | 2 | 3 | 4 | 5 | 6;
type Activity = { min: number; quem: Who; tipo: string; negocio: Deal; motivo: string };

const DEALS = [
  [1, "Fisioterapia — Roberto Almeida", 2, 2, 1200, "ana"],
  [2, "Avaliação nutricional — Juliana Castro", 3, 1, 280, "helena"],
  [3, "Consulta de nutrição — Pedro Henrique", 4, 0, 280, null],
  [4, "Pacote de 10 sessões de fisioterapia — Lucas Martins", 6, 2, 1500, "ana"],
  [5, "Avaliação postural — Camila Rocha", 7, 1, 180, "helena"],
  [6, "Clareamento dental — Tereza Gomes", 12, 3, 900, "carlos"],
] as const;

const DEAL_CONTACT: Record<string, number> = { mariana: 1, fernanda: 5, 1: 2, 2: 3, 3: 4, 4: 6, 5: 7, 6: 12 };

const CLAIMED = "Took over support for this conversation";
const BORN = "Primeira mensagem pelo WhatsApp";

const ACTIVITIES: Activity[] = [
  { min: 18, quem: "helena", tipo: "conversation_claimed", negocio: "mariana", motivo: CLAIMED },
  { min: 34, quem: "bia", tipo: "ai_turn", negocio: 3, motivo: "Informou o valor da consulta particular e as formas de pagamento" },
  { min: 41, quem: "bia", tipo: "handoff_triggered", negocio: "mariana", motivo: "A paciente pediu para falar com uma pessoa" },
  { min: 75, quem: "ana", tipo: "stage_changed", negocio: 1, motivo: "Movido de Consulta agendada para Em tratamento" },
  { min: 110, quem: "bia", tipo: "appointment_scheduled", negocio: 5, motivo: "Avaliação postural na sexta às 10h" },
  { min: 125, quem: "helena", tipo: "task_completed", negocio: "fernanda", motivo: "Confirmar o retorno da Fernanda com o Dr. Paulo" },
  { min: DAY + 60, quem: "carlos", tipo: "conversation_transferred", negocio: 4, motivo: "Transferida para Ana Ribeiro, que acompanha o pacote de sessões" },
  { min: DAY + 150, quem: "ana", tipo: "appointment_completed", negocio: 4, motivo: "Sessão de fisioterapia realizada" },
  { min: DAY + 200, quem: "sistema", tipo: "lead_created", negocio: 3, motivo: BORN },
  { min: DAY + 300, quem: "helena", tipo: "stage_changed", negocio: "fernanda", motivo: "Movido de Primeiro contato para Consulta agendada" },
  { min: DAY + 420, quem: "bia", tipo: "followup_scheduled", negocio: 2, motivo: "Retomar o contato na segunda para confirmar a guia do convênio" },
  { min: 2 * DAY + 30, quem: "helena", tipo: "appointment_scheduled", negocio: "fernanda", motivo: "Retorno com o Dr. Paulo na quinta às 9h30" },
  { min: 2 * DAY + 90, quem: "ana", tipo: "task_completed", negocio: 6, motivo: "Enviar as orientações de cuidado depois do clareamento" },
  { min: 2 * DAY + 240, quem: "carlos", tipo: "stage_changed", negocio: 6, motivo: "Movido de Em tratamento para Retorno" },
  { min: 2 * DAY + 400, quem: "sistema", tipo: "lead_cooled", negocio: 2, motivo: "No response past this stage's deadline" },
  { min: 3 * DAY + 20, quem: "helena", tipo: "conversation_claimed", negocio: 2, motivo: CLAIMED },
  { min: 3 * DAY + 80, quem: "helena", tipo: "stage_changed", negocio: 2, motivo: "Movido de Primeiro contato para Consulta agendada" },
  { min: 3 * DAY + 150, quem: "bia", tipo: "ai_turn", negocio: 5, motivo: "Explicou como funciona a avaliação postural" },
  { min: 3 * DAY + 260, quem: "ana", tipo: "stage_changed", negocio: 5, motivo: "Movido de Primeiro contato para Consulta agendada" },
  { min: 3 * DAY + 380, quem: "sistema", tipo: "lead_created", negocio: 5, motivo: BORN },
  { min: 4 * DAY + 60, quem: "helena", tipo: "lead_edited", negocio: 4, motivo: "Alterou o valor" },
  { min: 4 * DAY + 200, quem: "ana", tipo: "conversation_claimed", negocio: 1, motivo: CLAIMED },
  { min: 4 * DAY + 330, quem: "bia", tipo: "ai_turn", negocio: 1, motivo: "Confirmou o horário da fisioterapia e mandou o endereço" },
  { min: 5 * DAY + 100, quem: "carlos", tipo: "note", negocio: 6, motivo: "Paciente prefere ser atendida no fim da tarde" },
  { min: 5 * DAY + 250, quem: "ana", tipo: "appointment_completed", negocio: 1, motivo: "Sessão de fisioterapia realizada" },
  { min: 6 * DAY + 60, quem: "helena", tipo: "stage_changed", negocio: 4, motivo: "Movido de Consulta agendada para Em tratamento" },
  { min: 6 * DAY + 140, quem: "ana", tipo: "task_completed", negocio: 4, motivo: "Cobrar a assinatura do contrato do pacote" },
  { min: 6 * DAY + 260, quem: "bia", tipo: "ai_turn", negocio: 2, motivo: "Confirmou que a clínica atende pelo convênio Unimed" },
  { min: 6 * DAY + 400, quem: "sistema", tipo: "lead_created", negocio: 2, motivo: BORN },
  { min: 8 * DAY + 600, quem: "ana", tipo: "note", negocio: 4, motivo: "Paciente treina corrida; evitar horários de manhã cedo" },
  { min: 9 * DAY, quem: "helena", tipo: "appointment_scheduled", negocio: 4, motivo: "Avaliação de fisioterapia na terça às 18h" },
  { min: 10 * DAY, quem: "sistema", tipo: "lead_created", negocio: 4, motivo: BORN },
  { min: 12 * DAY, quem: "ana", tipo: "stage_changed", negocio: 1, motivo: "Movido de Primeiro contato para Consulta agendada" },
  { min: 13 * DAY, quem: "sistema", tipo: "lead_created", negocio: 1, motivo: BORN },
  { min: 18 * DAY, quem: "helena", tipo: "stage_changed", negocio: 6, motivo: "Movido de Consulta agendada para Em tratamento" },
  { min: 20 * DAY, quem: "carlos", tipo: "appointment_completed", negocio: 6, motivo: "Avaliação odontológica realizada" },
  { min: 22 * DAY, quem: "helena", tipo: "task_completed", negocio: 6, motivo: "Enviar o orçamento do clareamento" },
  { min: 24 * DAY, quem: "bia", tipo: "ai_turn", negocio: 6, motivo: "Tirou dúvidas sobre o clareamento dental" },
  { min: 25 * DAY, quem: "sistema", tipo: "lead_created", negocio: 6, motivo: BORN },
];

const TYPE_MODULE: Record<string, string> = {
  conversation_claimed: "inbox", conversation_transferred: "inbox", handoff_triggered: "agent", ai_turn: "agent",
  stage_changed: "crm", lead_edited: "crm", note: "crm", lead_created: "canal.ingest", lead_cooled: "risk",
  appointment_scheduled: "agenda", appointment_completed: "agenda", task_completed: "tasks", followup_scheduled: "followup",
};

const CONVERSATIONS = [
  [1, "Patrícia Mendes", ["agendamento"], true, 3 * 60, null, null],
  [2, "Gustavo Ramos", ["agendamento", "convenio"], false, 2 * DAY, 12, "helena"],
  [3, "Sandra Vieira", ["remarcacao"], false, DAY + 200, 25, "ana"],
  [4, "Eduardo Costa", ["orcamento"], true, 50, 1, "ia"],
  [5, "Larissa Pinto", ["convenio"], false, 3 * DAY, 40, "helena"],
  [6, "Marcos Teixeira", ["remarcacao", "pos-operatorio"], true, 5 * 60, 8, "ana"],
] as const;

const QUESTION: Record<number, string> = {
  1: "Oi! Queria marcar uma limpeza com a dentista. Tem horário na semana que vem?",
  2: "Bom dia, quero agendar fisioterapia pelo convênio. Preciso de guia?",
  3: "Não vou conseguir ir na sessão de amanhã. Dá para trocar para sexta?",
  4: "Quanto custa o pacote de 10 sessões de pilates?",
  5: "Vocês aceitam o convênio Bradesco Saúde para nutrição?",
  6: "Preciso remarcar o retorno da cirurgia do joelho, pode ser na outra semana?",
};
const RESPONSE: Record<number, string> = {
  2: "Bom dia, Gustavo! Precisa sim. Com a guia em mãos, já marco o seu horário.",
  3: "Claro, Sandra! Fica para sexta às 17h.",
  4: "O pacote de 10 sessões sai por R$ 900,00, Eduardo. Quer que eu veja os horários?",
  5: "Aceitamos sim, Larissa! A consulta sai sem custo pelo seu plano.",
  6: "Pode sim, Marcos. Tenho terça às 8h30 com o Dr. Paulo.",
};

export async function seed(c: Context) {
  const { db, org, pessoa: person, sessao: session, agenteId: agentId, funil: pipeline } = c;

  assertNoError(await db.from("crm_lead_activities").delete().eq("organization_id", org).in("id", ACTIVITIES.map((_, i) => activityId(i + 1))), "limpar atividades");
  assertNoError(await db.from("crm_leads").delete().eq("organization_id", org).in("id", DEALS.map(([n]) => dealId(n))), "limpar negócios");
  assertNoError(await db.from("conversations").delete().eq("organization_id", org).in("id", CONVERSATIONS.map(([n]) => ownConversation(n))), "limpar conversas");
  assertNoError(await db.from("contacts").delete().eq("organization_id", org).in("id", CONVERSATIONS.map(([n]) => ownContact(n))), "limpar contatos");

  assertNoError(await db.from("crm_leads").insert(DEALS.map(([n, title, contact, stage, reais, owner]) => ({
    id: dealId(n), organization_id: org, pipeline_id: pipeline.id, stage_id: pipeline.etapas[stage]!, title, contact_id: contactId(contact),
    value_cents: reais * 100, currency: "BRL", status: "open", owner_user_id: owner ? person[owner] : null,
  }))), "negócios");
  const fromBase = requireValue(
    await db.from("crm_leads").select("id, title").eq("organization_id", org).in("title", [demo(LEAD_MARIANA), demo(LEAD_FERNANDA)]),
    "negócios da base",
  ) as Array<{ id: string; title: string }>;
  const fromBaseByTitle = (titleLocal: string) => {
    const l = fromBase.find((x) => x.title === demo(titleLocal));
    if (!l) throw new Error(`negócio da base sumiu: ${titleLocal}`);
    return l.id;
  };
  const leadOf = (n: Deal) =>
    n === "mariana" ? fromBaseByTitle(LEAD_MARIANA) : n === "fernanda" ? fromBaseByTitle(LEAD_FERNANDA) : dealId(n);

  assertNoError(await db.from("crm_lead_activities").insert(ACTIVITIES.map((a, i) => {
    const when = timeAgo(a.min);
    const human = a.quem === "helena" || a.quem === "ana" || a.quem === "carlos";
    return {
      id: activityId(i + 1), organization_id: org, lead_id: leadOf(a.negocio), contact_id: contactId(DEAL_CONTACT[String(a.negocio)]!),
      source_module: TYPE_MODULE[a.tipo] ?? "crm", type: a.tipo, reason: a.motivo,
      actor_kind: human ? "user" : a.quem === "bia" ? "ai" : "system",
      performed_by_user_id: human ? person[a.quem as "helena" | "ana" | "carlos"] : null,
      actor_agent_id: a.quem === "bia" ? agentId : null,
      evidence: a.quem === "bia" ? { run_ids: [executionId(i + 1)] } : null,
      performed_at: when, created_at: when,
    };
  })), "atividades");

  for (const [n, name, tags, open, wrote, after, who] of CONVERSATIONS) {
    const contact = ownContact(n), conversation = ownConversation(n);
    assertNoError(await db.from("contacts").insert({
      id: contact, organization_id: org, name: name, phone_number: `+55119876502${String(n).padStart(2, "0")}`,
    }), `contato ${name}`);
    assertNoError(await db.from("conversations").insert({
      id: conversation, organization_id: org, contact_id: contact, channel_session_id: session, status: "open", tags: [...tags],
    }), `conversa ${name}`);
    const messages = [{ em: timeAgo(wrote), recebida: true, texto: QUESTION[n]! }];
    if (after !== null) messages.push({ em: timeAgo(wrote - after), recebida: false, texto: RESPONSE[n]! });
    for (const msg of messages) {
      const human = !msg.recebida && who !== "ia";
      assertNoError(await db.from("messages").insert({
        organization_id: org, conversation_id: conversation, channel_session_id: session, contact_id: contact,
        type: "text", body: msg.texto, direction: msg.recebida ? "inbound" : "outbound",
        status: msg.recebida ? "received" : "read",
        sent_via: msg.recebida ? "external_device" : human ? "user" : "ai",
        sent_by_user_id: human ? person[who as "helena" | "ana"] : null,
        sent_at: msg.em, created_at: msg.em,
        ...(!msg.recebida && !human ? { metadata: { ai_generated: true } } : {}),
      }), `mensagem de ${name}`);
      assertNoError(await db.rpc("fn_mark_conversation_message", {
        p_conv: conversation, p_direction: msg.recebida ? "inbound" : "outbound", p_preview: msg.texto, p_at: msg.em,
      }), `carimbo de ${name}`);
    }
    assertNoError(await db.from("conversations").update({
      status: open ? (who === "ia" ? "ai_handling" : "open") : "closed",
      bot_silenced_until: null, unread_count_for_assignee: 0,
    }).eq("id", conversation), `estado de ${name}`);
  }
}
