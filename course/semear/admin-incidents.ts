import { type Context, requireValue, timeAgo, assertNoError } from "../semear-demonstracao";

const PHYSIO = "a1c00000-0000-4000-8000-000000000001";
const TYPES = [
  "whatsapp.session_disconnected",
  "ai.budget_threshold_reached",
  "worker.queue_backlog",
  "webhook.delivery_failing",
];
const DAY = 60 * 24;

export async function seed(c: Context) {
  const { db, org, pessoa: person } = c;
  assertNoError(await db.from("incidents").delete().in("type", TYPES), "apagar incidentes de exemplo");
  assertNoError(await db.from("organizations").delete().eq("id", PHYSIO), "apagar empresa de exemplo");

  const primary = requireValue(await db.from("organizations").select("created_at").eq("id", org).single(), "criação da org principal") as { created_at: string };
  const created = new Date(Math.min(new Date(primary.created_at).getTime() + 60_000, Date.now() - 5_000)).toISOString();
  assertNoError(
    await db.from("organizations").insert({
      id: PHYSIO, slug: "fisiovida-reabilitacao", display_name: "FisioVida Reabilitação",
      legal_name: "FisioVida Fisioterapia e Reabilitação Ltda", cnpj: "34.567.890/0001-21",
      status: "active", onboarded_at: created, created_at: created, settings: { plan: "standard" },
    }),
    "empresa de exemplo",
  );

  assertNoError(
    await db.from("incidents").insert([
      {
        organization_id: org, type: "whatsapp.session_disconnected", severity: "critical", status: "open", created_at: timeAgo(25),
        payload: { canal: "Recepção Bem Viver", numero: "+55 31 3333-4521", ultima_situacao: "desconectado", minutos_fora: 25 },
      },
      {
        organization_id: PHYSIO, type: "ai.budget_threshold_reached", severity: "warning", status: "open", created_at: timeAgo(3 * 60),
        payload: { teto_mensal: "R$ 150,00", gasto_no_mes: "R$ 138,00", percentual: 92 },
      },
      {
        organization_id: null, type: "worker.queue_backlog", severity: "warning", status: "open", created_at: timeAgo(DAY + 40),
        payload: { tarefas_na_fila: 312, mais_antiga_ha_minutos: 18 },
      },
      {
        organization_id: org, type: "webhook.delivery_failing", severity: "info", status: "open", created_at: timeAgo(2 * DAY),
        payload: { destino: "https://agenda.clinicabemviver.com.br/avisos", tentativas: 3, ultima_resposta: 503 },
      },
      {
        organization_id: PHYSIO, type: "whatsapp.session_disconnected", severity: "critical", status: "resolved",
        created_at: timeAgo(5 * DAY), resolved_at: timeAgo(5 * DAY - 50), resolved_by: person.helena, updated_at: timeAgo(5 * DAY - 50),
        resolution_note: "O celular da recepção ficou sem internet. Reconectamos o número lendo o QR de novo.",
        payload: { canal: "Recepção FisioVida", numero: "+55 31 3444-8812", ultima_situacao: "desconectado", minutos_fora: 47 },
      },
    ].map((i) => ({ updated_at: i.created_at, ...i }))),
    "incidentes de exemplo",
  );
}
