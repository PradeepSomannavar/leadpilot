import { demoText as demo } from "../espanhol-demonstracao";
import { type Context, conversationId, timeAgo, assertNoError } from "../semear-demonstracao";

const caseId = (n: number) => `f1d00002-0000-4000-8000-${String(n).padStart(12, "0")}`;
const deliveryId = (n: number) => `f1d00003-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ON_DUTY = "+5511976543210";

type Case = {
  n: number;
  conversa: number;
  status: "awaiting_human" | "resolved";
  kind: string;
  title: string;
  summary: string;
  blocker: string;
  aberto: string;
  fechado?: string;
  entrega: { status: "enviado" | "falhou" | "pendente"; erro?: string; tentativas: number; em: string };
};

const CASES: Case[] = [
  {
    n: 1, conversa: 5, status: "awaiting_human", kind: "agendamento", aberto: timeAgo(3),
    title: "Retorno com o Dr. Paulo",
    summary: "Fernanda quer saber se pode levar o laudo da cirurgia em foto pelo celular, em vez de impresso.",
    blocker: "A IA não sabe o que o Dr. Paulo aceita no retorno.",
    entrega: { status: "pendente", tentativas: 1, em: timeAgo(2) },
  },
  {
    n: 2, conversa: 4, status: "awaiting_human", kind: "financeiro", aberto: timeAgo(40),
    title: "Desconto no Pix",
    summary: "Pedro quer saber se a consulta particular com a nutricionista tem desconto no pagamento por Pix.",
    blocker: "As instruções não falam de desconto no Pix, e a IA não pode prometer preço diferente.",
    entrega: { status: "enviado", tentativas: 1, em: timeAgo(39) },
  },
  {
    n: 3, conversa: 3, status: "awaiting_human", kind: "duvida", aberto: timeAgo(26 * 60),
    title: "Convênio Unimed",
    summary: "Juliana quer saber se o plano Unimed dela cobre 10 sessões de fisioterapia.",
    blocker: "Só a recepção consegue consultar a carteirinha no portal do convênio.",
    entrega: { status: "falhou", erro: "canal_desconectado", tentativas: 3, em: timeAgo(26 * 60) },
  },
  {
    n: 4, conversa: 6, status: "resolved", kind: "agendamento", aberto: timeAgo(2 * 24 * 60 + 300), fechado: timeAgo(2 * 24 * 60 + 240),
    title: "Trocar sessão",
    summary: "Lucas pediu para passar a sessão de fisioterapia de quarta para sexta à noite.",
    blocker: "A IA não pode mexer na agenda do fisioterapeuta sem a equipe confirmar.",
    entrega: { status: "enviado", tentativas: 1, em: timeAgo(2 * 24 * 60 + 299) },
  },
];

export async function clear(c: Context) {
  const { db, org } = c;
  assertNoError(await db.from("config_aviso_de_caso").delete().eq("organization_id", org), "aviso de caso de fábrica");
  assertNoError(await db.from("agent_cases").delete().eq("organization_id", org).in("id", CASES.map((x) => caseId(x.n))), "limpar casos do aviso");
}

export async function seed(c: Context) {
  const { db, org, sessao: session, agenteId: agentId, pessoa: person } = c;
  await clear(c);

  assertNoError(await db.from("config_aviso_de_caso").insert({
    organization_id: org, channel_session_id: session, telefone_destino: ON_DUTY,
    rotulo: demo("Plantão da recepção"), ligado: true, resposta_whatsapp_habilitada: false,
    criado_por: person.helena, atualizado_por: person.helena,
    created_at: timeAgo(5 * 24 * 60), updated_at: timeAgo(5 * 24 * 60),
  }), "config do aviso de caso");

  assertNoError(await db.from("agent_cases").insert(CASES.map((x) => ({
    id: caseId(x.n), organization_id: org, conversation_id: conversationId(x.conversa), agent_id: agentId,
    status: x.status, kind: x.kind, source: "agent", title: x.title, summary: x.summary, blocker: x.blocker,
    opened_at: x.aberto, created_at: x.aberto, updated_at: x.fechado ?? x.aberto, closed_at: x.fechado ?? null,
  }))), "casos do aviso");

  assertNoError(await db.from("entregas_de_aviso_de_caso").insert(CASES.map((x) => ({
    id: deliveryId(x.n), organization_id: org, case_id: caseId(x.n), destino: ON_DUTY, channel_session_id: session,
    status: x.entrega.status, tentativas: x.entrega.tentativas, erro_codigo: x.entrega.erro ?? null,
    enviado_em: x.entrega.status === "enviado" ? x.entrega.em : null, created_at: x.entrega.em,
  }))), "entregas do aviso de caso");
}
