import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { expect, type Locator, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

import { credenciaisSupabaseDeTeste } from "../../../scripts/lib/env-de-teste";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const SECRET_OF_DRENO = process.env.INTERNAL_SECRET ?? "e2e-placeholder-nao-e-segredo";

interface CredsOfJev {
  org_id: string;
  nascimento?: { webhook_token: string; session_name: string };
}

export function credsDoJev(): { orgId: string; webhookToken: string; sessao: string } {
  let c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as CredsOfJev;
  if (!c.nascimento?.webhook_token) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-nascimento-do-lead.ts"], { stdio: "inherit" });
    c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as CredsOfJev;
  }
  return { orgId: c.org_id, webhookToken: c.nascimento!.webhook_token, sessao: c.nascimento!.session_name };
}

export async function limparOJev(orgId: string): Promise<void> {
  const { url, serviceRole } = credenciaisSupabaseDeTeste();
  const admin = createClient(url, serviceRole, { auth: { persistSession: false } });
  const erased = await admin
    .from("ai_provider_credentials")
    .delete()
    .eq("organization_id", orgId)
    .eq("provider", "typesafe");
  if (erased.error) throw new Error(`apagar a chave do Jev: ${erased.error.message}`);

  const read = await admin.from("organizations").select("settings").eq("id", orgId).single();
  if (read.error) throw new Error(`ler settings: ${read.error.message}`);
  const settings = { ...((read.data.settings as Record<string, unknown> | null) ?? {}) };
  if (!("jev" in settings)) return;
  delete settings.jev;
  const recorded = await admin.from("organizations").update({ settings }).eq("id", orgId);
  if (recorded.error) throw new Error(`limpar settings.jev: ${recorded.error.message}`);
}

export async function abrirOCartao(page: Page): Promise<Locator> {
  await page.goto("/app/ai/providers");
  const card = page.getByTestId("cartao-do-jev");
  await expect(card).toBeVisible({ timeout: 30_000 });
  return card;
}

export async function esperarEstado(page: Page, states: string[], timeout = 30_000): Promise<string> {
  let current = "";
  await expect(async () => {
    const card = await abrirOCartao(page);
    current = (await card.getAttribute("data-estado")) ?? "";
    expect(states, `o cartão está em "${current}"`).toContain(current);
  }).toPass({ timeout, intervals: [1_000, 2_000, 3_000] });
  return current;
}

export async function esperarNoCartao(page: Page, states: string[], timeout = 30_000): Promise<string> {
  const card = page.getByTestId("cartao-do-jev");
  await expect(card).toHaveAttribute("data-estado", new RegExp(`^(${states.join("|")})$`), { timeout });
  return (await card.getAttribute("data-estado")) ?? "";
}

export async function clicarEEsperarAMudanca(page: Page, button: Locator): Promise<void> {
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/api/v1/ai/jev") && r.request().method() === "PATCH"),
    button.click(),
  ]);
  expect(response.status(), "a mudança do Jev foi recusada pelo servidor").toBe(200);
}

export async function ligarOJev(page: Page): Promise<string> {
  const card = await abrirOCartao(page);
  await expect(card).toHaveAttribute("data-estado", "pronto");
  const call = card.getByRole("button", { name: "Turn on Jev" });
  await expect(call).toBeDisabled();
  await card.locator("#jev-aceite").check();
  await clicarEEsperarAMudanca(page, call);

  const state = await esperarNoCartao(page, ["observando", "decidindo", "sozinho"]);
  if (state !== "observando") return state;
  await expect(card.getByTestId("jev-concordancia")).toBeVisible();
  await card.getByTestId("jev-tarefa-clima").getByRole("button", { name: "Let Jev decide" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toHaveAttribute("data-tarefa", "clima");
  await expect(dialog).toContainText("You can go back to only observing whenever you want.");
  await clicarEEsperarAMudanca(page, dialog.getByRole("button", { name: "Let Jev decide" }));
  return esperarNoCartao(page, ["decidindo"]);
}

export async function mensagensMedidas(page: Page): Promise<number> {
  const card = await abrirOCartao(page);
  const text = await card.getByTestId("jev-numeros").locator("dd").first().innerText();
  const n = Number(text.replace(/\D/g, ""));
  expect(Number.isInteger(n), `"Respostas do Jev" ilegível: ${text}`).toBe(true);
  return n;
}

export async function mandarMensagemDoCliente(
  page: Page,
  text: string,
  suffix: string,
  order = 1,
): Promise<void> {
  const { webhookToken, sessao: session } = credsDoJev();
  const r = await page.request.post(`/api/v1/webhooks/waha/${webhookToken}`, {
    data: {
      event: "message",
      session: session,
      payload: {
        id: `e2e-jev-${suffix}-${order}`,
        from: `55318${suffix}@c.us`,
        fromMe: false,
        body: text,
        timestamp: Math.floor(Date.now() / 1000),
        _data: { notifyName: `Cliente Jev ${suffix}` },
      },
    },
  });
  expect(r.status(), "o webhook precisa ACEITAR — 4xx aqui e o resto mede o vazio").toBe(200);
}

export async function drenar(page: Page): Promise<number> {
  const r = await page.request.post("/api/v1/cron/event-log-drain", {
    headers: { authorization: `Bearer ${SECRET_OF_DRENO}` },
  });
  expect(r.status(), "o dreno tem que responder 200").toBe(200);
  return ((await r.json()) as { data: { scanned: number } }).data.scanned;
}

export async function escoarAFila(page: Page): Promise<void> {
  for (let returns = 0; returns < 20; returns++) {
    if ((await drenar(page)) === 0) return;
  }
  throw new Error("a fila não escoou em 20 drenos — a prova do Jev desligado mediria o vazio");
}

export async function esperarMedicaoEmExecucoes(page: Page, template: RegExp): Promise<void> {
  await expect(async () => {
    await page.goto("/app/ai/runs?provider=typesafe");
    await expect(page.getByTestId("execucoes-de-ia")).toBeVisible({ timeout: 15_000 });
    const row = page.locator('[data-testid^="execucao-"]', { hasText: "Jev (TypeSafe AI)" }).first();
    await expect(row).toBeVisible({ timeout: 5_000 });
    await expect(row).toContainText(template);
    await expect(row).toContainText("Measure the conversation's mood");
    await expect(row).not.toContainText("falhou");
  }).toPass({ timeout: 45_000, intervals: [1_000, 2_000, 3_000] });
  await expect(page.getByTestId("filtro-jev")).toHaveAttribute("aria-pressed", "true");
}
