import { randomUUID } from "node:crypto";

import { computeRiskLevel, type RiskLevel } from "../../lib/lgpd/balde-de-sla";
import { computeDueAt } from "../../lib/lgpd/sla";
import { type Context, timeAgo, assertNoError } from "../semear-demonstracao";
import { seed as semearPedidosDaClinica } from "./lgpd";

export const ORG = {
  odonto: "a7d00000-0000-4000-8000-000000000001",
  nutri: "a7d00000-0000-4000-8000-000000000002",
  fisio: "a7d00000-0000-4000-8000-000000000003",
};
const DAY = 24 * 60;

function receivedAtRisk(businessDays: number, risk: RiskLevel, minimum = 0) {
  for (let n = minimum; n <= 40; n++) {
    const received = new Date(timeAgo(n * DAY + 130));
    const deadline = computeDueAt(received, businessDays).toISOString();
    if (computeRiskLevel(deadline, received.toISOString()) !== risk) continue;
    return { received_at: received.toISOString(), due_at: deadline };
  }
  throw new Error(`nenhum dia de recebimento cai no risco ${risk}`);
}

const customer = (id: string, name: string, email: string, store: string, withDelivery: boolean) => ({
  customer: { id: Number(id), name: name, email },
  store_id: store,
  orders_requested: [],
  ...(withDelivery ? { delivery: { method: "email", address: email } } : {}),
});

export async function seed(c: Context) {
  await semearPedidosDaClinica(c);

  assertNoError(await c.db.from("organizations").delete().in("id", Object.values(ORG)), "apagar empresas de exemplo");
  assertNoError(
    await c.db.from("organizations").insert([
      {
        id: ORG.odonto, slug: "odonto-sorriso-leve", display_name: "Odonto Sorriso Leve",
        legal_name: "Odonto Sorriso Leve Clínica Odontológica Ltda", status: "active",
        onboarded_at: timeAgo(58 * DAY), created_at: timeAgo(60 * DAY),
      },
      {
        id: ORG.nutri, slug: "nutribem-consultorio", display_name: "NutriBem Consultório",
        legal_name: "NutriBem Consultório de Nutrição Ltda", status: "active",
        onboarded_at: timeAgo(40 * DAY), created_at: timeAgo(41 * DAY),
      },
      {
        id: ORG.fisio, slug: "fisiovida-reabilitacao", display_name: "FisioVida Reabilitação",
        legal_name: "FisioVida Fisioterapia e Reabilitação Ltda", status: "active",
        onboarded_at: timeAgo(30 * DAY), created_at: timeAgo(32 * DAY),
      },
    ]),
    "empresas de exemplo",
  );

  const dental = { id: randomUUID(), ...receivedAtRisk(7, "ok", 2) };
  const nutrition = receivedAtRisk(7, "expired");
  const physioDeletion = receivedAtRisk(15, "warning");
  const physioCompleted = receivedAtRisk(7, "ok", 3);

  const rows = [
    {
      id: dental.id, organization_id: ORG.odonto, request_type: "data_request", external_customer_id: "51830277",
      received_at: dental.received_at, due_at: dental.due_at, status: "pending_review", attempts: 1,
      error_message: "email_not_configured",
      request_payload: customer("51830277", "Renata Albuquerque", "renata.albuquerque@gmail.com", "sorrisoleve-loja", true),
    },
    {
      organization_id: ORG.nutri, request_type: "data_request", external_customer_id: "50214468",
      ...nutrition, status: "received", attempts: 0,
      request_payload: customer("50214468", "Fernanda Rocha", "fe.rocha@hotmail.com", "nutribem-loja", true),
    },
    {
      organization_id: ORG.fisio, request_type: "redact", external_customer_id: "49377105",
      ...physioDeletion, status: "processing", attempts: 1,
      request_payload: customer("49377105", "Rogério Bastos", "rogerio.bastos@uol.com.br", "fisiovida-loja", false),
    },
    {
      organization_id: ORG.fisio, request_type: "data_request", external_customer_id: "49390012",
      ...physioCompleted, status: "completed", attempts: 1, completed_at: timeAgo(DAY + 300),
      request_payload: customer("49390012", "Débora Antunes", "debora.antunes@gmail.com", "fisiovida-loja", true),
    },
  ].map((l) => ({
    id: randomUUID(), source: "nuvemshop", scope: "contact", emergency: false, contact_id: null,
    error_message: null, completed_at: null, ...l,
  }));
  assertNoError(await c.db.from("lgpd_requests").insert(rows), "pedidos LGPD das empresas de exemplo");

  const received = new Date(dental.received_at).getTime();
  const after = (min: number) => new Date(received + min * 60_000).toISOString();
  assertNoError(
    await c.db.from("api_audit_log").insert(
      [
        {
          action: "lgpd.data_request_received", created_at: dental.received_at,
          metadata: { source: "nuvemshop", store_id: "sorrisoleve-loja", external_customer_id: "51830277" },
        },
        {
          action: "lgpd.manually_approved", created_at: after(26 * 60),
          metadata: { approved_reason: "Paciente confirmou o pedido por telefone.", request_type: "data_request" },
        },
        {
          action: "lgpd.export_generated", created_at: after(26 * 60 + 2),
          metadata: { warning: "email_not_configured", signed_pades: false },
        },
      ].map((t) => ({ ...t, organization_id: ORG.odonto, resource_type: "lgpd_request", resource_id: dental.id, actor_user_id: null })),
    ),
    "trilha do pedido da Odonto",
  );
}
