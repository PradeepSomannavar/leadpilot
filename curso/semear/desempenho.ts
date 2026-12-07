import { type Context, requireValue, assertNoError } from "../semear-demonstracao";
import { demoText as demo } from "../espanhol-demonstracao";

const conversationId = (n: number) => `de100000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const contactId = (n: number) => `de200000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const dealId = (n: number) => `de300000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function dayAt(days: number, h: number, m = 0) {
  const sp = new Date(Date.now() - 3 * 3_600_000);
  return new Date(Date.UTC(sp.getUTCFullYear(), sp.getUTCMonth(), sp.getUTCDate() + days, h + 3, m)).toISOString();
}
const day = (days: number) => dayAt(days, 12).slice(0, 10);

const CONTACTS = [
  "Larissa Menezes", "Gustavo Ribeiro", "Aline Barbosa", "Marcos Vieira", "Renata Duarte",
  "Eduardo Pacheco", "Vanessa Moura", "Thiago Carvalho", "Cláudia Pires", "Rodrigo Sales",
  "Simone Araújo", "Priscila Antunes", "Felipe Rezende", "Daniela Fonseca", "Bruno Teixeira",
  "Luciana Campos", "André Moreira",
];

type Person = "helena" | "ana" | "carlos";
type Msg = { dias: number; h: number; m: number; quem: "cliente" | Person; texto: string };
type Conversation = { n: number; dono: Person; encerrar: "resolvida" | "convertida" | null; mensagens: Msg[] };

const CONVERSATIONS: Conversation[] = [
  {
    n: 1, dono: "ana", encerrar: "convertida",
    mensagens: [
      { dias: -6, h: 9, m: 2, quem: "cliente", texto: "Oi! Queria começar um acompanhamento com a nutricionista. Tem horário esta semana?" },
      { dias: -6, h: 9, m: 6, quem: "ana", texto: "Oi, Larissa! Tenho quinta às 10h com a Dra. Lívia. Posso reservar?" },
      { dias: -6, h: 9, m: 11, quem: "cliente", texto: "Pode reservar, obrigada!" },
      { dias: -6, h: 9, m: 13, quem: "ana", texto: "Reservado! Até quinta." },
    ],
  },
  {
    n: 2, dono: "helena", encerrar: "convertida",
    mensagens: [
      { dias: -4, h: 8, m: 20, quem: "cliente", texto: "Bom dia, quanto fica o pacote de 10 sessões de fisioterapia?" },
      { dias: -4, h: 8, m: 32, quem: "helena", texto: "Bom dia, Gustavo! O pacote sai por R$ 1.500 e pode ser parcelado em 3 vezes." },
      { dias: -4, h: 8, m: 40, quem: "cliente", texto: "Fechado, quero começar na segunda." },
      { dias: -4, h: 8, m: 45, quem: "helena", texto: "Ótimo! Segunda às 7h está reservado para você." },
    ],
  },
  {
    n: 3, dono: "carlos", encerrar: "convertida",
    mensagens: [
      { dias: -9, h: 14, m: 10, quem: "cliente", texto: "Vocês fazem clareamento dental a laser?" },
      { dias: -9, h: 14, m: 35, quem: "carlos", texto: "Fazemos sim, Aline. A sessão dura uma hora e o valor é R$ 1.200." },
      { dias: -9, h: 14, m: 40, quem: "cliente", texto: "Quero agendar." },
      { dias: -9, h: 14, m: 44, quem: "carlos", texto: "Agendado para sábado às 9h." },
    ],
  },
  {
    n: 4, dono: "helena", encerrar: null,
    mensagens: [
      { dias: -4, h: 17, m: 30, quem: "cliente", texto: "Estou com dor nas costas. Vocês atendem sem pedido médico?" },
      { dias: -4, h: 17, m: 38, quem: "helena", texto: "Atendemos sim, Marcos! Quer que eu reserve uma avaliação para amanhã às 18h?" },
    ],
  },
  {
    n: 5, dono: "ana", encerrar: "resolvida",
    mensagens: [
      { dias: -2, h: 10, m: 0, quem: "cliente", texto: "Oi, preciso remarcar meu retorno com a nutricionista." },
      { dias: -2, h: 10, m: 40, quem: "ana", texto: "Oi, Renata! Tenho terça às 14h, pode ser?" },
      { dias: -2, h: 10, m: 52, quem: "cliente", texto: "Pode sim, obrigada." },
    ],
  },
];

type Deal = {
  n: number;
  titulo: string;
  contato: number;
  reais: number;
  dono: Person;
  etapa: string;
  dias: number;
  motivo?: "price" | "no_response" | "cancelled_by_customer";
  saiuDe?: string;
  fechamento?: number;
};

const DEALS: Deal[] = [
  { n: 1, titulo: "Pacote de 10 sessões de fisioterapia — Gustavo Ribeiro", contato: 2, reais: 1500, dono: "helena", etapa: "ganho", dias: 4 },
  { n: 2, titulo: "Consulta nutricional — Cláudia Pires", contato: 9, reais: 280, dono: "helena", etapa: "ganho", dias: 9 },
  { n: 3, titulo: "Avaliação postural — Simone Araújo", contato: 11, reais: 180, dono: "helena", etapa: "ganho", dias: 16 },
  { n: 4, titulo: "Acompanhamento nutricional — Larissa Menezes", contato: 1, reais: 840, dono: "ana", etapa: "ganho", dias: 6 },
  { n: 5, titulo: "Pilates duas vezes por semana — Vanessa Moura", contato: 7, reais: 960, dono: "ana", etapa: "ganho", dias: 1 },
  { n: 6, titulo: "Retorno nutricional — Renata Duarte", contato: 5, reais: 200, dono: "ana", etapa: "ganho", dias: 12 },
  { n: 7, titulo: "Fisioterapia pós-cirúrgica — Thiago Carvalho", contato: 8, reais: 1200, dono: "ana", etapa: "ganho", dias: 20 },
  { n: 8, titulo: "Clareamento dental — Aline Barbosa", contato: 3, reais: 1200, dono: "carlos", etapa: "ganho", dias: 9 },
  { n: 9, titulo: "Limpeza e avaliação odontológica — Rodrigo Sales", contato: 10, reais: 250, dono: "carlos", etapa: "ganho", dias: 25 },
  { n: 10, titulo: "Implante dentário — Felipe Rezende", contato: 13, reais: 4500, dono: "carlos", etapa: "perdido", dias: 3, motivo: "price", saiuDe: "Consulta agendada" },
  { n: 11, titulo: "Pacote de pilates — Priscila Antunes", contato: 12, reais: 960, dono: "helena", etapa: "perdido", dias: 11, motivo: "price", saiuDe: "First contact" },
  { n: 12, titulo: "Avaliação odontológica — Eduardo Pacheco", contato: 6, reais: 150, dono: "ana", etapa: "perdido", dias: 8, motivo: "no_response", saiuDe: "First contact" },
  { n: 13, titulo: "Avaliação de fisioterapia — Daniela Fonseca", contato: 14, reais: 180, dono: "ana", etapa: "perdido", dias: 14, motivo: "cancelled_by_customer", saiuDe: "Consulta agendada" },
  { n: 14, titulo: "Avaliação de fisioterapia — Marcos Vieira", contato: 4, reais: 180, dono: "helena", etapa: "First contact", dias: 4 },
  { n: 15, titulo: "Consulta de nutrição esportiva — Bruno Teixeira", contato: 15, reais: 320, dono: "ana", etapa: "First contact", dias: 2 },
  { n: 16, titulo: "Clareamento dental — Luciana Campos", contato: 16, reais: 1200, dono: "helena", etapa: "Consulta agendada", dias: 3, fechamento: 12 },
  { n: 17, titulo: "Aparelho ortodôntico — André Moreira", contato: 17, reais: 3600, dono: "carlos", etapa: "Consulta agendada", dias: 5, fechamento: 20 },
  { n: 18, titulo: "Retorno de fisioterapia — Thiago Carvalho", contato: 8, reais: 150, dono: "ana", etapa: "Follow-up", dias: 1 },
];

export async function seed(c: Context) {
  const { db, org, pessoa: person, sessao: session, funil: pipeline } = c;

  assertNoError(await db.from("crm_leads").delete().eq("organization_id", org).in("id", DEALS.map((x) => dealId(x.n))), "limpar negócios");
  assertNoError(await db.from("conversations").delete().eq("organization_id", org).in("id", CONVERSATIONS.map((x) => conversationId(x.n))), "limpar conversas");
  assertNoError(await db.from("contacts").delete().eq("organization_id", org).in("id", CONTACTS.map((_, i) => contactId(i + 1))), "limpar contatos");

  const orgRow = requireValue(await db.from("organizations").select("settings").eq("id", org).single(), "settings") as { settings: Record<string, unknown> | null };
  const settings = { ...(orgRow.settings ?? {}) };
  const friction = { ...((settings.atrito as Record<string, unknown> | undefined) ?? {}) };
  if ("abandono_horas" in friction) {
    delete friction.abandono_horas;
    settings.atrito = friction;
    assertNoError(await db.from("organizations").update({ settings }).eq("id", org), "régua do abandono");
  }

  assertNoError(await db.from("contacts").insert(CONTACTS.map((name, i) => ({
    id: contactId(i + 1), organization_id: org, name, phone_number: `+55119876501${String(40 + i)}`,
  }))), "contatos");

  for (const cv of CONVERSATIONS) {
    const conversation = conversationId(cv.n), contact = contactId(cv.n);
    assertNoError(await db.from("conversations").insert({
      id: conversation, organization_id: org, contact_id: contact, channel_session_id: session, status: "open",
    }), `conversa ${cv.n}`);
    for (const msg of cv.mensagens) {
      const at = dayAt(msg.dias, msg.h, msg.m);
      const received = msg.quem === "cliente";
      assertNoError(await db.from("messages").insert({
        organization_id: org, conversation_id: conversation, channel_session_id: session, contact_id: contact,
        type: "text", body: msg.texto, direction: received ? "inbound" : "outbound",
        status: received ? "received" : "read",
        sent_via: received ? "external_device" : "user",
        sent_by_user_id: received ? null : person[msg.quem as Person],
        sent_at: at, created_at: at,
      }), `mensagem da conversa ${cv.n}`);
      assertNoError(await db.rpc("fn_mark_conversation_message", {
        p_conv: conversation, p_direction: received ? "inbound" : "outbound", p_preview: msg.texto, p_at: at,
      }), `carimbo da conversa ${cv.n}`);
    }
    assertNoError(await db.rpc("fn_conversation_assign", {
      p_organization_id: org, p_conversation_id: conversation, p_to_user_id: person[cv.dono], p_reason: "claim",
    }), `atribuir conversa ${cv.n}`);
    if (!cv.encerrar) continue;
    const current = requireValue(await db.from("conversations").select("current_demanda_id").eq("id", conversation).single(), `demanda ${cv.n}`) as { current_demanda_id: string | null };
    if (!current.current_demanda_id) throw new Error(`conversa ${cv.n} sem demanda aberta`);
    const d = requireValue(await db.from("demandas").select("revision").eq("id", current.current_demanda_id).single(), `revisão ${cv.n}`) as { revision: number };
    assertNoError(await db.rpc("fn_demanda_encerrar", {
      p_org: org, p_demanda: current.current_demanda_id, p_expected: d.revision, p_desfecho: cv.encerrar, p_actor: person[cv.dono],
    }), `encerrar demanda ${cv.n}`);
    assertNoError(await db.from("conversations").update({ status: "closed", unread_count_for_assignee: 0 }).eq("id", conversation), `fechar conversa ${cv.n}`);
  }

  const byPosition = requireValue(
    await db.from("crm_stages").select("id, is_lost").eq("pipeline_id", pipeline.id).order("position"),
    "etapas por posição",
  ) as Array<{ id: string; is_lost: boolean }>;
  for (const [i, nameLocal] of ["Reavaliação", "High", "Pós-tratamento"].entries()) {
    const e = byPosition[4 + i];
    if (e && !e.is_lost) assertNoError(await db.from("crm_stages").update({ name: nameLocal }).eq("id", e.id), `etapa ${nameLocal}`);
  }

  const stages = requireValue(
    await db.from("crm_stages").select("id, name, is_won, is_lost").eq("pipeline_id", pipeline.id).eq("is_archived", false).order("position"),
    "etapas",
  ) as Array<{ id: string; name: string; is_won: boolean; is_lost: boolean }>;
  const stage = (nameLocal: string) => {
    const e = nameLocal === "ganho" ? stages.find((x) => x.is_won) : nameLocal === "perdido" ? stages.find((x) => x.is_lost) : stages.find((x) => x.name === demo(nameLocal));
    if (!e) throw new Error(`etapa "${nameLocal}" não existe no funil Pacientes`);
    return e.id;
  };
  for (const [i, x] of DEALS.entries()) {
    const closed = x.etapa === "ganho" || x.etapa === "perdido";
    const when = dayAt(-x.dias, 11 + (i % 6), 15);
    assertNoError(await db.from("crm_leads").insert({
      id: dealId(x.n), organization_id: org, pipeline_id: pipeline.id, stage_id: stage(x.etapa),
      title: x.titulo, contact_id: contactId(x.contato), value_cents: x.reais * 100, currency: "BRL",
      status: x.etapa === "ganho" ? "won" : x.etapa === "perdido" ? "lost" : "open",
      closed_at: closed ? when : null,
      lost_reason: x.motivo ?? null,
      lost_from_stage_id: x.saiuDe ? stage(x.saiuDe) : null,
      owner_user_id: person[x.dono], owner_kind: "user", assigned_at: dayAt(-x.dias - 2, 10),
      expected_close_date: x.fechamento === undefined ? null : day(x.fechamento),
      position_in_stage: 5000 + i * 1000,
      stage_changed_at: when, created_at: dayAt(-x.dias - 2, 10),
    }), `negócio ${x.titulo}`);
  }
}
