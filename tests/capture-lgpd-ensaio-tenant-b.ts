
import { chromium } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import * as fs from "node:fs";

import type { EventRow } from "@/lib/event-log/dispatcher";
import { processLgpdRedact } from "@/workers/lgpd-redact-worker";

import { CREDS, EVIDENCE, loginAs, shotPage } from "./qa-helpers";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";

const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const B = CREDS.tenant_b as {
  org_id: string;
  email: string;
  password: string;
  totp: { secret: string };
  lgpd: { contactId: string; leadId: string; activityId: string; requestId: string };
};

const results: { nome: string; ok: boolean; detalhe: string }[] = [];
function record(name: string, ok: boolean, detail: string): void {
  results.push({ nome: name, ok, detalhe: detail });
  console.info(`${ok ? "PASS" : "FALHA"}  ${name} — ${detail}`);
}

async function state() {
  const c = await admin
    .from("contacts")
    .select("name,email,phone_number,is_anonymized")
    .eq("id", B.lgpd.contactId)
    .single();
  if (c.error) throw new Error(`contato: ${c.error.message}`);
  const a = await admin
    .from("crm_lead_activities")
    .select("id,actor_kind,reason,evidence,payload,metadata,created_at")
    .eq("id", B.lgpd.activityId)
    .single();
  if (a.error) throw new Error(`atividade: ${a.error.message}`);
  const r = await admin
    .from("lgpd_requests")
    .select("status")
    .eq("id", B.lgpd.requestId)
    .single();
  if (r.error) throw new Error(`request: ${r.error.message}`);
  return {
    contato: c.data as Record<string, unknown>,
    atividade: a.data as Record<string, unknown>,
    status: (r.data as { status: string }).status,
  };
}


async function runWorkerOfLgpd(): Promise<number> {
  const { data, error } = await admin
    .from("event_log")
    .select("id,organization_id,event_type,entity_kind,entity_id,payload,metadata,consumed_by,attempts")
    .eq("organization_id", B.org_id)
    .eq("event_type", "lgpd.redact_received")
    .eq("status", "pending");
  if (error) throw new Error(`buscar eventos: ${error.message}`);
  const events = (data ?? []) as unknown as EventRow[];
  console.info(`[worker] ${events.length} evento(s) lgpd.redact_received pendente(s) NESTA org`);

  for (const ev of events) {
    if (ev.event_type !== "lgpd.redact_received" || ev.organization_id !== B.org_id) {
      throw new Error(`[worker] recusado: evento fora do escopo (${ev.event_type} / ${ev.organization_id})`);
    }
    const r = await processLgpdRedact(ev);
    console.info(`[worker] evento ${ev.id.slice(0, 8)} → status=${r.status} detail=${r.detail ?? "-"}`);
  }
  return events.length;
}

async function main(): Promise<void> {
  fs.mkdirSync(EVIDENCE, { recursive: true });

  const before = await state();
  console.info("=== ANTES ===");
  console.info(`  contato: "${before.contato.name}" anonimizado=${before.contato.is_anonymized}`);
  console.info(`  atividade: reason=${before.atividade.reason ? "TEM PII" : "null"} evidence=${JSON.stringify(before.atividade.evidence)} actor_kind=${before.atividade.actor_kind}`);
  console.info(`  request: ${before.status}`);
  if (before.status !== "received") {
    throw new Error(`request em "${before.status}" — rode scripts/seed-e2e-tenant-b.ts para reiniciar`);
  }


  const browser = await chromium.launch();
  const page = await (
    await browser.newContext({ viewport: { width: 1440, height: 900 } })
  ).newPage();
  page.setDefaultTimeout(90_000);
  page.setDefaultNavigationTimeout(90_000);

  await loginAs(page, {
    email: B.email,
    password: B.password,
    totpSecret: B.totp.secret,
    rotulo: "tenant B admin",
  });

  await page.getByRole("link", { name: "LGPD", exact: true }).click();
  await page.waitForURL(/\/app\/lgpd/, { timeout: 30_000 });
  const link = page.locator(`a[href*="${B.lgpd.requestId}"]`).first();
  await link.waitFor({ state: "visible", timeout: 90_000 });
  await shotPage(page, "lgpd-b-1-lista.png", false);

  await link.click();
  await page.waitForURL(new RegExp(B.lgpd.requestId), { timeout: 90_000 });
  await page.waitForLoadState("networkidle").catch(() => null);

  const button = page.getByRole("button", { name: /anonimiz|aprovar/i }).first();
  if ((await button.count()) === 0) {
    const text = (await page.locator("main").first().textContent()) ?? "";
    throw new Error(
      `[lgpd-b] sem botão de aprovação — a tela diz: ${text.replace(/\s+/g, " ").slice(0, 200)}`,
    );
  }
  record("UI: a tela de aprovação ABRE para store_redact", true, "botão de aprovação presente");
  await shotPage(page, "lgpd-b-2-detalhe.png", false);

  await button.click();
  const field = page.locator("#approved_reason, textarea").first();
  await field.waitFor({ state: "visible", timeout: 20_000 });
  await field.fill("Ensaio do ciclo de anonimizacao em tenant descartavel — QA");
  const confirm = page.getByRole("button", { name: /confirmar|anonimiz|aprovar/i }).last();
  await confirm.click();
  await page.waitForTimeout(4000);
  await shotPage(page, "lgpd-b-3-aprovado.png", false);
  await browser.close();

  const postApproval = await state();
  record(
    "UI: aprovação transiciona o request",
    postApproval.status !== "received",
    `"${before.status}" → "${postApproval.status}"`,
  );


  const executed = await runWorkerOfLgpd();
  record("worker de LGPD executou o evento", executed > 0, `${executed} evento(s) processado(s)`);

  const after = await state();
  console.info("\n=== DEPOIS ===");
  console.info(`  contato: "${after.contato.name}" anonimizado=${after.contato.is_anonymized}`);


  record(
    "anonymized contact",
    after.contato.is_anonymized === true,
    `is_anonymized=${after.contato.is_anonymized} name="${after.contato.name}"`,
  );
  record(
    "activity.reason virou NULL",
    after.atividade.reason === null,
    `reason = ${after.atividade.reason === null ? "NULL" : JSON.stringify(after.atividade.reason).slice(0, 50)}`,
  );
  record(
    "activity.payload e metadata zerados",
    JSON.stringify(after.atividade.payload ?? {}) === "{}" &&
      JSON.stringify(after.atividade.metadata ?? {}) === "{}",
    `payload=${JSON.stringify(after.atividade.payload).slice(0, 40)} metadata=${JSON.stringify(after.atividade.metadata).slice(0, 40)}`,
  );


  record(
    "activity.evidence SOBREVIVEU",
    JSON.stringify(after.atividade.evidence) === JSON.stringify(before.atividade.evidence),
    `antes=${JSON.stringify(before.atividade.evidence)} depois=${JSON.stringify(after.atividade.evidence)}`,
  );
  record(
    "activity.actor_kind SOBREVIVEU",
    after.atividade.actor_kind === before.atividade.actor_kind,
    `"${before.atividade.actor_kind}" → "${after.atividade.actor_kind}"`,
  );
  record(
    "timestamp preservado",
    after.atividade.created_at === before.atividade.created_at,
    after.atividade.created_at === before.atividade.created_at ? "intacto" : "MUDOU",
  );

  const failures = results.filter((x) => !x.ok);
  console.info(`\n=== ENSAIO: ${results.length - failures.length}/${results.length} PASS ===`);
  for (const f of failures) console.info(`  FALHA ${f.nome}: ${f.detalhe}`);
  if (failures.length) process.exit(1);
}

main().catch((err) => {
  console.error("❌ Ensaio de LGPD falhou:", err);
  process.exit(1);
});
