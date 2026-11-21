import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCIA = path.join(process.cwd(), ".superpowers", "evidence");

interface Creds {
  password: string;
  users: Record<string, { email: string }>;
  retorno: {
    lead_id: string;
    lead_title: string;
    pipeline_id: string;
    contact_name: string;
    agent_name: string;
    retorno_id: string;
    motivo: string;
  };
}

function tsx(script: string): string {
  return execFileSync("npx", ["tsx", script], { encoding: "utf8" });
}

function loadCreds(): Creds {
  const precisaDaBase = (): boolean => {
    if (!fs.existsSync(CREDS_PATH)) return true;
    const c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Partial<Creds>;
    return !c.users?.manager;
  };
  if (precisaDaBase()) tsx("scripts/seed-e2e-credentials.ts");
  // Sempre re-semeia: o teste CANCELA o retorno, e a próxima execução precisa
  // encontrar um retorno agendado — não o cancelado da rodada anterior.
  tsx("scripts/seed-e2e-retorno.ts");
  return JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
}

const creds = loadCreds();

async function login(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app\//);
}

function captura(page: Page, nome: string) {
  fs.mkdirSync(EVIDENCIA, { recursive: true });
  return page.screenshot({ path: path.join(EVIDENCIA, nome), fullPage: true });
}

test("o retorno marcado pelo agente aparece no Radar e na linha do tempo", async ({ page }) => {
  await login(page, creds.users.manager!.email);

  await page.goto("/app/radar");
  await expect(page.getByRole("heading", { name: "Risk radar" })).toBeVisible();

  const linha = page.locator('[data-testid="radar-item"]', { hasText: creds.retorno.lead_title });
  await expect(linha).toBeVisible();
  // "Em voo" é a afirmação de que a demanda NÃO está morrendo: alguém prometeu
  // voltar. Sem o retorno, este mesmo negócio apareceria como crítico.
  await expect(linha).toContainText(/voo/i);
  await captura(page, "w2-retorno-no-radar.png");

  // A timeline do NEGÓCIO — o acontecimento tem de ser legível por quem opera,
  // não só existir em cron_jobs.
  const timeline = await page.request.get(
    `/api/v1/leads/${creds.retorno.lead_id}/timeline?limit=20`,
  );
  expect(timeline.ok()).toBeTruthy();
  const corpo = (await timeline.json()) as {
    data: Array<{ type: string; reason: string | null }>;
  };
  const agendado = corpo.data.find((i) => i.type === "followup_scheduled");
  expect(agendado, "a timeline do negócio não registrou o retorno agendado").toBeTruthy();
  expect(agendado!.reason?.toLowerCase()).toContain(creds.retorno.motivo.toLowerCase());
  expect(agendado!.reason?.toLowerCase().startsWith("retorno agendado")).toBe(false);
});

test("a linha do tempo do negócio mostra o retorno em português de gente", async ({ page }) => {
  await login(page, creds.users.manager!.email);
  await page.goto(`/app/pipelines/${creds.retorno.pipeline_id}`);

  await page.getByRole("button", { name: creds.retorno.lead_title, exact: true }).click();
  const dossie = page.getByRole("dialog").first();
  await expect(dossie.getByText("Follow-up scheduled", { exact: true }).first()).toBeVisible();

  // O que o operador LÊ, não o que a API devolve: rótulo humano, sem
  // identificador técnico e sem a frase repetida.
  const linha = (await dossie.innerText()).split("LINHA DO TEMPO")[1] ?? "";
  expect(linha).not.toMatch(/followup_scheduled|followup_cancelled|demand_closed/);
  expect(linha).not.toContain("Activity logged");
  await captura(page, "w2-retorno-na-linha-do-tempo.png");
});

test("uma pessoa desmarca o retorno pela fila, e o agente descobre", async ({ page }) => {
  await login(page, creds.users.manager!.email);

  await page.goto("/app/ai/followups");
  await page.getByRole("tab", { name: /fila/i }).click();

  const linha = page.locator('[data-testid="queue-row"]', { hasText: creds.retorno.contact_name });
  await expect(linha).toBeVisible();
  await expect(linha).toContainText("Scheduled");
  await captura(page, "w2-retorno-na-fila-agendada.png");

  await linha.getByTestId("cancelar-item-da-fila").click();
  await expect(page.getByText("Cancel this follow-up?")).toBeVisible();
  await captura(page, "w2-retorno-dialogo-de-cancelamento.png");
  await page.getByRole("button", { name: "Cancel follow-up" }).click();

  // ⚠️ "Cancelada", não "Concluída". Antes desta wave `enabled=false` era as duas
  // coisas, e a fila dizia ao operador que a mensagem tinha saído.
  await expect(linha).toContainText("Canceled", { timeout: 15_000 });
  await captura(page, "w2-retorno-na-fila-cancelada.png");

  const saida = tsx("scripts/e2e-retorno-visao-do-agente.ts");
  const linhaJson = saida.split("\n").find((l) => l.startsWith("VISAO_DO_AGENTE="));
  expect(linhaJson, "o script de visão do agente não imprimiu o resultado").toBeTruthy();
  const visto = JSON.parse(linhaJson!.slice("VISAO_DO_AGENTE=".length)) as {
    retornos: Array<{ id: string; situacao: string; motivo_do_cancelamento: string | null }>;
  };
  const doTeste = visto.retornos.find((r) => r.id === creds.retorno.retorno_id);
  expect(doTeste, "o agente não enxergou o retorno que ele mesmo marcou").toBeTruthy();
  expect(doTeste!.situacao).toBe("cancelado");
  expect(doTeste!.motivo_do_cancelamento).toContain("pessoa da equipe");
});
