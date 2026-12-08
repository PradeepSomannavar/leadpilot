import { demoText as demo } from "../espanhol-demonstracao";
import { type Context, timeAgo, assertNoError } from "../semear-demonstracao";

const callId = (n: number) => `f1b00001-0000-4000-8000-${String(n).padStart(12, "0")}`;
const IDS = [1, 2, 3, 4].map(callId);

type Speech = ["agent" | "customer", string];

function call(
  c: Context,
  n: number,
  direction: "inbound" | "outbound",
  peer_phone: string,
  minutes: number,
  seconds: number | null,
  end_reason: string,
  handled_by: "ai" | "human",
  speeches: Speech[] | null,
) {
  const start = new Date(timeAgo(minutes)).getTime();
  const answered = seconds !== null ? new Date(start + 8_000).toISOString() : null;
  const end = new Date(start + 8_000 + (seconds ?? 22) * 1000).toISOString();
  return {
    id: callId(n),
    organization_id: c.org,
    provider: "sip",
    direction,
    peer_phone,
    status: "ended",
    end_reason,
    handled_by,
    ai_agent_id: handled_by === "ai" ? c.agenteId : null,
    started_at: new Date(start).toISOString(),
    answered_at: answered,
    ended_at: end,
    duration_ms: seconds === null ? null : seconds * 1000,
    transcript: speeches?.map(([speaker, text], i) => ({
      speaker,
      text: demo(text),
      ts: new Date(start + 8_000 + i * 15_000).toISOString(),
    })) ?? null,
  };
}

export async function clear(c: Context) {
  assertNoError(await c.db.from("voice_calls").delete().eq("organization_id", c.org).in("id", IDS), "limpar chamadas");
}

export async function seed(c: Context) {
  await clear(c);
  assertNoError(
    await c.db.from("voice_calls").insert([
      call(c, 1, "inbound", "+5511976540001", 95, 222, "user_ended", "ai", [
        ["agent", "Clínica Bem Viver, boa tarde! Em que posso ajudar?"],
        ["customer", "Oi, queria saber se tem horário para fisioterapia na quinta de manhã."],
        ["agent", "Tenho às 8h e às 10h na quinta. Qual fica melhor para você?"],
        ["customer", "Às 10h, por favor."],
        ["agent", "Pronto, ficou marcado para quinta às 10h. Até lá!"],
      ]),
      call(c, 2, "outbound", "+5511976540002", 240, 135, "user_ended", "ai", [
        ["agent", "Olá, aqui é da Clínica Bem Viver. Estou ligando para confirmar a sua consulta de amanhã às 9h com o dentista."],
        ["customer", "Confirmado, estarei aí."],
        ["agent", "Obrigada! Até amanhã."],
      ]),
      call(c, 3, "inbound", "+5511976540003", 30, null, "timeout", "human", null),
      call(c, 4, "outbound", "+5511976540004", 26 * 60, null, "busy", "ai", null),
    ]),
    "histórico de chamadas",
  );
}
