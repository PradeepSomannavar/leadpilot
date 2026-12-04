
import { chromium } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import * as fs from "node:fs";

import { CREDS, EVIDENCE, login, shotPage } from "./qa-helpers";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";

const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const L = CREDS.lgpd as {
  contact_id: string;
  contact_name: string;
  contact_phone: string;
  lead_id: string;
  activity_ai_id: string;
  request_id: string;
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
    .eq("id", L.contact_id)
    .single();
  if (c.error) throw new Error(`contato: ${c.error.message}`);
  const m = await admin
    .from("messages")
    .select("id,body,metadata")
    .eq("contact_id", L.contact_id);
  if (m.error) throw new Error(`mensagens: ${m.error.message}`);
  const a = await admin
    .from("crm_lead_activities")
    .select("id,type,actor_kind,reason,evidence,payload,metadata,created_at")
    .eq("lead_id", L.lead_id);
  if (a.error) throw new Error(`atividades: ${a.error.message}`);
  const r = await admin.from("lgpd_requests").select("status").eq("id", L.request_id).single();
  if (r.error) throw new Error(`request: ${r.error.message}`);
  return {
    contato: c.data as Record<string, unknown>,
    mensagens: m.data as { id: string; body: string | null; metadata: unknown }[],
    atividades: a.data as Record<string, unknown>[],
    status: (r.data as { status: string }).status,
  };
}

async function main(): Promise<void> {
  fs.mkdirSync(EVIDENCE, { recursive: true });

  const before = await state();
  console.info("=== ANTES ===");
  console.info(`  contato: name="${before.contato.name}" anonimizado=${before.contato.is_anonymized}`);
  console.info(`  mensagens: ${before.mensagens.length}, com body: ${before.mensagens.filter((x) => x.body).length}`);
  const aiBefore = before.atividades.find((x) => x.id === L.activity_ai_id)!;
  console.info(`  atividade IA: reason=${aiBefore.reason ? "TEM PII" : "null"} evidence=${JSON.stringify(aiBefore.evidence)} actor_kind=${aiBefore.actor_kind}`);
  console.info(`  request: ${before.status}`);

  if (before.status !== "received") {
    throw new Error(`request está em "${before.status}" — rode scripts/seed-e2e-lgpd.ts para reiniciar o caso`);
  }


  const browser = await chromium.launch();
  const page = await (
    await browser.newContext({ viewport: { width: 1440, height: 900 } })
  ).newPage();


  page.setDefaultTimeout(90_000);
  page.setDefaultNavigationTimeout(90_000);
  await login(page, "admin");

  await page.getByRole("link", { name: "LGPD", exact: true }).click();
  await page.waitForURL(/\/app\/lgpd/, { timeout: 20_000 });
  const linkRequest = page.locator(`a[href*="${L.request_id}"]`).first();
  await linkRequest.waitFor({ state: "visible", timeout: 90_000 });
  console.info(`[nav] clicou em LGPD → ${page.url()} (solicitação ${L.request_id.slice(0, 8)} na lista)`);
  await shotPage(page, "lgpd-1-lista-requests.png", false);

  const row = linkRequest;
  if ((await row.count()) === 0) {
    const text = (await page.locator("main").first().textContent()) ?? "";
    throw new Error(
      `[lgpd] a solicitação não aparece na lista para ser clicada.\nLista diz: ${text.replace(/\s+/g, " ").slice(0, 240)}`,
    );
  }
  await row.click();
  await page.waitForURL(new RegExp(L.request_id), { timeout: 90_000 });
  await page.waitForLoadState("networkidle").catch(() => null);
  await shotPage(page, "lgpd-2-detalhe-request.png", false);

  const button = page.getByRole("button", { name: /anonimiz|aprovar|confirmar/i }).first();
  if ((await button.count()) === 0) {
    const text = (await page.locator("main").first().textContent()) ?? "";
    throw new Error(
      `[lgpd] nenhum botão de aprovação na tela do request.\nTela diz: ${text.replace(/\s+/g, " ").slice(0, 200)}`,
    );
  }
  await button.click();

  const field = page.locator("#approved_reason, textarea, input[type='text']").first();
  await field.waitFor({ state: "visible", timeout: 10_000 });
  await field.fill("Titular solicitou anonimizacao por e-mail em 24/07 — teste E2E do ciclo");
  await shotPage(page, "lgpd-3-confirmacao.png", false);

  const confirm = page.getByRole("button", { name: /confirmar|anonimiz/i }).last();
  await confirm.click();
  await page.waitForTimeout(3000);
  await shotPage(page, "lgpd-4-apos-aprovar.png", false);


  const limit = Date.now() + 45_000;
  let after = await state();
  while (Date.now() < limit && !after.contato.is_anonymized) {
    await page.waitForTimeout(3000);
    after = await state();
  }
  await browser.close();

  console.info("\n=== DEPOIS ===");
  console.info(`  request: ${after.status}`);
  console.info(`  contato: name="${after.contato.name}" anonimizado=${after.contato.is_anonymized}`);

  record(
    "UI: aprovação muda o request de received para processing",
    after.status !== "received",
    `status "${before.status}" → "${after.status}"`,
  );

  const aiAfter = after.atividades.find((x) => x.id === L.activity_ai_id);


  record(
    "anonymized contact",
    after.contato.is_anonymized === true && after.contato.name !== L.contact_name,
    `is_anonymized=${after.contato.is_anonymized} name="${after.contato.name}"`,
  );
  const withBody = after.mensagens.filter((x) => x.body).length;
  record(
    "mensagens: body e metadata zerados",
    withBody === 0,
    `${withBody} de ${after.mensagens.length} mensagens ainda com body`,
  );
  record(
    "activity.reason virou NULL (texto de LLM pode ter PII)",
    aiAfter?.reason === null,
    `reason = ${aiAfter?.reason === null ? "NULL" : JSON.stringify(aiAfter?.reason).slice(0, 60)}`,
  );
  const payloadEmpty =
    JSON.stringify(aiAfter?.payload ?? {}) === "{}" &&
    JSON.stringify(aiAfter?.metadata ?? {}) === "{}";
  record(
    "activity.payload e metadata zerados",
    payloadEmpty,
    `payload=${JSON.stringify(aiAfter?.payload).slice(0, 50)} metadata=${JSON.stringify(aiAfter?.metadata).slice(0, 50)}`,
  );


  record(
    "activity.evidence SOBREVIVEU (só ids, não é PII)",
    JSON.stringify(aiAfter?.evidence) === JSON.stringify(aiBefore.evidence),
    `antes=${JSON.stringify(aiBefore.evidence)} depois=${JSON.stringify(aiAfter?.evidence)}`,
  );
  record(
    "activity.actor_kind SOBREVIVEU (fato de auditoria)",
    aiAfter?.actor_kind === aiBefore.actor_kind,
    `antes="${aiBefore.actor_kind}" depois="${aiAfter?.actor_kind}"`,
  );
  record(
    "timestamps preservados (histórico não some)",
    aiAfter?.created_at === aiBefore.created_at,
    `created_at ${aiAfter?.created_at === aiBefore.created_at ? "intacto" : "MUDOU"}`,
  );

  const failures = results.filter((x) => !x.ok);
  console.info(`\n=== LGPD: ${results.length - failures.length}/${results.length} PASS ===`);
  for (const f of failures) console.info(`  FALHA ${f.nome}: ${f.detalhe}`);
  if (failures.length) process.exit(1);
}

main().catch((err) => {
  console.error("❌ Prova de LGPD falhou:", err);
  process.exit(1);
});
