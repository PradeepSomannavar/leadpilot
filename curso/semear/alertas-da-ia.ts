import { demoText as demo } from "../espanhol-demonstracao";
import { type Context, conversationId, timeAgo, assertNoError } from "../semear-demonstracao";

const noticeId = (n: number) => `f1d00001-0000-4000-8000-${String(n).padStart(12, "0")}`;

type Notice = {
  n: number;
  kind: string;
  severity: "info" | "warn" | "critical";
  title: string;
  body: string;
  conversa?: number;
  em: string;
  resolvidoEm?: string;
};

const NOTICES: Notice[] = [
  {
    n: 1, kind: "message_send_stuck", severity: "critical", conversa: 6, em: timeAgo(14),
    title: "Uma resposta não chegou ao cliente",
    body: "Ficou mais de 5 minutos aguardando envio e foi marcada como falha. Verifique se a conexão do WhatsApp está ativa. Nada foi reenviado automaticamente — reenviar sem saber a causa arrisca mandar a mesma mensagem duas vezes.",
  },
  {
    n: 2, kind: "handoff", severity: "critical", conversa: 1, em: timeAgo(38),
    title: "Automatic support stopped — take over the conversation",
    body: "A Mariana Souza pediu para falar com uma pessoa sobre o plano alimentar. A Bia avisou que alguém da equipe vai responder.",
  },
  {
    n: 3, kind: "promise_unfulfilled", severity: "warn", conversa: 3, em: timeAgo(88),
    title: "Um retorno prometido a um cliente ficou sem dono",
    body: "A Bia ofereceu à Juliana Castro ver um horário de fisioterapia, e o retorno não chegou a ser agendado. Abra a conversa, veja o que foi combinado e cumpra você mesmo.",
  },
  {
    n: 4, kind: "budget_warning", severity: "warn", em: timeAgo(300),
    title: "O gasto de IA deste mês passou de 80% do limite",
    body: "Já foram usados US$ 12,10 dos US$ 15,00 definidos para o mês. A IA continua respondendo normalmente.",
  },
  {
    n: 5, kind: "snooze_expired", severity: "info", conversa: 12, em: timeAgo(600),
    title: "A Tereza Gomes não respondeu no prazo",
    body: "A conversa ficou em espera para a Tereza confirmar o retorno do clareamento, e o prazo acabou sem resposta.",
  },
  {
    n: 6, kind: "handoff", severity: "critical", conversa: 11, em: timeAgo(2 * 24 * 60), resolvidoEm: timeAgo(2 * 24 * 60 - 90),
    title: "Automatic support stopped — take over the conversation",
    body: "O Osvaldo Pires pediu o resultado do exame, que a Bia não pode informar pelo WhatsApp.",
  },
];

export async function clear(c: Context) {
  assertNoError(
    await c.db.from("agent_inbox_items").delete().eq("organization_id", c.org).in("id", NOTICES.map((a) => noticeId(a.n))),
    "limpar avisos da Central",
  );
}

export async function seed(c: Context) {
  await clear(c);
  assertNoError(
    await c.db.from("agent_inbox_items").insert(
      NOTICES.map((a) => ({
        id: noticeId(a.n),
        organization_id: c.org,
        kind: a.kind,
        severity: a.severity,
        title: demo(a.title),
        body: demo(a.body),
        ref_kind: a.conversa ? "conversation" : "ai_budget",
        ref_id: a.conversa ? conversationId(a.conversa) : c.org,
        status: a.resolvidoEm ? "resolved" : "open",
        resolved_at: a.resolvidoEm ?? null,
        created_at: a.em,
      })),
    ),
    "avisos da Central",
  );
}
