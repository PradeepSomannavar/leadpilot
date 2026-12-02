import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE = path.join(process.cwd(), ".superpowers", "evidence");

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
  const needsOfBase = (): boolean => {
    if (!fs.existsSync(CREDS_PATH)) return true;
    const c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Partial<Creds>;
    return !c.users?.manager;
  };
  if (needsOfBase()) tsx("scripts/seed-e2e-credentials.ts");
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

function capture(page: Page, name: string) {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  return page.screenshot({ path: path.join(EVIDENCE, name), fullPage: true });
}

test("the return scheduled by the agent appears on the Radar and timeline", async ({ page }) => {
  await login(page, creds.users.manager!.email);

  await page.goto("/app/radar");
  await expect(page.getByRole("heading", { name: "Risk radar" })).toBeVisible();

  const row = page.locator('[data-testid="radar-item"]', { hasText: creds.retorno.lead_title });
  await expect(row).toBeVisible();
  await expect(row).toContainText(/voo/i);
  await capture(page, "w2-retorno-no-radar.png");

  const timeline = await page.request.get(
    `/api/v1/leads/${creds.retorno.lead_id}/timeline?limit=20`,
  );
  expect(timeline.ok()).toBeTruthy();
  const body = (await timeline.json()) as {
    data: Array<{ type: string; reason: string | null }>;
  };
  const agendado = body.data.find((i) => i.type === "followup_scheduled");
  expect(agendado, "a timeline do negócio não registrou o retorno agendado").toBeTruthy();
  expect(agendado!.reason?.toLowerCase()).toContain(creds.retorno.motivo.toLowerCase());
  expect(agendado!.reason?.toLowerCase().startsWith("retorno agendado")).toBe(false);
});

test("the business timeline shows the return of people in Portuguese", async ({ page }) => {
  await login(page, creds.users.manager!.email);
  await page.goto(`/app/pipelines/${creds.retorno.pipeline_id}`);

  await page.getByRole("button", { name: creds.retorno.lead_title, exact: true }).click();
  const dossier = page.getByRole("dialog").first();
  await expect(dossier.getByText("Follow-up scheduled", { exact: true }).first()).toBeVisible();

  const row = (await dossier.innerText()).split("LINHA DO TEMPO")[1] ?? "";
  expect(row).not.toMatch(/followup_scheduled|followup_cancelled|demand_closed/);
  expect(row).not.toContain("Activity logged");
  await capture(page, "w2-retorno-na-linha-do-tempo.png");
});

test("a person cancels the return through the queue, and the agent discovers", async ({ page }) => {
  await login(page, creds.users.manager!.email);

  await page.goto("/app/ai/followups");
  await page.getByRole("tab", { name: /fila/i }).click();

  const row = page.locator('[data-testid="queue-row"]', { hasText: creds.retorno.contact_name });
  await expect(row).toBeVisible();
  await expect(row).toContainText("Scheduled");
  await capture(page, "w2-retorno-na-fila-agendada.png");

  await row.getByTestId("cancelar-item-da-fila").click();
  await expect(page.getByText("Cancel this follow-up?")).toBeVisible();
  await capture(page, "w2-retorno-dialogo-de-cancelamento.png");
  await page.getByRole("button", { name: "Cancel follow-up" }).click();

  await expect(row).toContainText("Canceled", { timeout: 15_000 });
  await capture(page, "w2-retorno-na-fila-cancelada.png");

  const saida = tsx("scripts/e2e-retorno-visao-do-agente.ts");
  const rowJson = saida.split("\n").find((l) => l.startsWith("VISAO_DO_AGENTE="));
  expect(rowJson, "o script de visão do agente não imprimiu o resultado").toBeTruthy();
  const visa = JSON.parse(rowJson!.slice("VISAO_DO_AGENTE=".length)) as {
    retornos: Array<{ id: string; situacao: string; motivo_do_cancelamento: string | null }>;
  };
  const ofTeste = visa.retornos.find((r) => r.id === creds.retorno.retorno_id);
  expect(ofTeste, "o agente não enxergou o retorno que ele mesmo marcou").toBeTruthy();
  expect(ofTeste!.situacao).toBe("cancelado");
  expect(ofTeste!.motivo_do_cancelamento).toContain("pessoa da equipe");
});
