import { chromium, type Page } from "@playwright/test";

import { BASE, EVIDENCE, login, shotPage } from "./qa-helpers";

const CONTACT = "Ana Souza LGPD E2E";
const ROUTE = "**/crm-summary**";

const results: { nome: string; ok: boolean; detalhe: string }[] = [];
function record(name: string, ok: boolean, detail: string): void {
  results.push({ nome: name, ok, detalhe: detail });
  console.info(`${ok ? "PASS " : "FALHA"} ${name} — ${detail}`);
}


async function openConversation(page: Page): Promise<void> {
  await page.goto(`${BASE}/app/inbox`, { waitUntil: "networkidle" });

  const answer = page.waitForResponse((r) => r.url().includes("/crm-summary"), {
    timeout: 20_000,
  });
  await page.getByText(CONTACT).first().click();
  await answer;


  const panel = page.getByRole("complementary").last();
  await panel
    .getByText(/Sem leads\.|Não consegui ler|R\$|Movido de/)
    .first()
    .waitFor({ state: "visible", timeout: 15_000 });
}

async function main(): Promise<void> {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await login(page, "admin");


  await openConversation(page);


  const panel = page.getByRole("complementary").last();
  const textOk = await panel.innerText();

  const hasLead = /Titular LGPD E2E/.test(textOk);
  const hasActivity = /Mudou de estágio|Anotação|Atendimento da IA/.test(textOk);
  record(
    "2.8.a-dados",
    hasLead && hasActivity,
    `lead ${hasLead ? "visível" : "AUSENTE"} · atividade ${hasActivity ? "visível" : "AUSENTE"}`,
  );
  record(
    "2.8.b-motivo",
    /Movido de .+ para .+/.test(textOk),
    /Movido de .+ para .+/.test(textOk)
      ? "o motivo humano aparece na 2ª superfície"
      : "o motivo humano NÃO aparece",
  );
  const uuid = textOk.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}/i);
  record("2.8.c-uuid", !uuid, uuid ? `UUID visível: ${uuid[0]}` : "nenhum UUID visível");
  await shotPage(page, "wave-3-2.8-painel-ok.png");

  await page.route(ROUTE, (r) =>
    r.fulfill({ status: 500, contentType: "application/json", body: '{"error":{"code":"boom"}}' }),
  );
  await openConversation(page);
  const textFailure = await panel.innerText();

  const mente = /Sem leads\.|Sem atividade\.|Sem pedidos\.|Nenhuma demanda aberta\./.test(
    textFailure,
  );
  const confessa = /Não consegui ler/i.test(textFailure);
  record(
    "2.8.d-falha-confessa",
    confessa && !mente,
    mente
      ? "MENTE: com a leitura falhando, afirma 'Sem leads/atividade' — erro disfarçado de fato"
      : confessa
        ? "diz que não conseguiu ler, e oferece tentar de novo"
        : "não mente, mas também não diz nada",
  );
  await shotPage(page, "wave-3-2.8-painel-falha.png");

  await browser.close();
  const reprovados = results.filter((r) => !r.ok);
  console.info(`\n=== ${results.length - reprovados.length}/${results.length} ===`);
  console.info(`prints em ${EVIDENCE}`);
  if (reprovados.length) process.exitCode = 1;
}

void main();
