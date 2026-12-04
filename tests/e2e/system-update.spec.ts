import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { createClient } from "@supabase/supabase-js";

import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";
import type { RuntimeConfirmation } from "../../lib/system/runtime-identity";
import type { Database } from "../../lib/database.types";
import { confirmedRuntime } from "../helpers/runtime-confirmation";

import { test, expect, type Page, type APIRequestContext } from "./helpers/test";

import { generateTotp, msUntilNextTotpWindow } from "./utils/totp";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const SECRET = process.env.INTERNAL_SECRET ?? "";

test.skip(
  !SECRET,
  "INTERNAL_SECRET ausente no ambiente do Playwright — o heartbeat simulado do agente do host não teria como autenticar.",
);

interface E2ECreds {
  password: string;
  org_id: string;
  users: Record<string, { id: string; email: string; role: string }>;
  admin_totp?: { factor_id: string; secret: string };
  dono_totp?: { factor_id: string; secret: string };
}

function loadCreds(): E2ECreds {
  const needsSeed = (): boolean => {
    if (!fs.existsSync(CREDS_PATH)) return true;
    const c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as E2ECreds;
    return !c.users?.agent || !c.users?.dono || !c.admin_totp?.secret || !c.dono_totp?.secret;
  };
  if (needsSeed()) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
  }
  execFileSync("npx", ["tsx", "scripts/seed-e2e-system-update.ts"], { stdio: "inherit" });
  return JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as E2ECreds;
}

const creds: E2ECreds = SECRET ? loadCreds() : ({ password: "", users: {} } as E2ECreds);

async function login(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app\//);
}

async function loginWithTotp(
  page: Page,
  email: string,
  secret: string,
  beforeOfMfa?: () => Promise<void>,
): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/login\/mfa/);
  await beforeOfMfa?.();

  for (let attempt = 0; attempt < 2; attempt++) {
    if (msUntilNextTotpWindow() < 3_000) {
      await page.waitForTimeout(msUntilNextTotpWindow() + 200);
    }
    const code = generateTotp(secret);
    const firstDigit = page.locator('input[aria-label="Dígito 1"]');
    await firstDigit.click();
    await page.keyboard.type(code, { delay: 40 });
    try {
      await page.waitForURL(/\/app\//, { timeout: 8_000 });
      return;
    } catch {
      await page.waitForTimeout(msUntilNextTotpWindow() + 200);
    }
  }
  throw new Error("MFA challenge failed after 2 TOTP attempts");
}

interface HeartbeatResponse {
  data: { update_requested: boolean; run_id: string | null };
}

async function heartbeat(
  request: APIRequestContext,
  opts: {
    latest_version: string;
    current_version?: string;
    changelog?: string;
    off_release?: boolean;
    compare_failed?: boolean;
    has_known_release?: boolean;
    supports_forced_update?: boolean;
    runtime_confirmation?: RuntimeConfirmation | null;
  },
): Promise<HeartbeatResponse> {
  const res = await request.post("/api/v1/system/agent", {
    headers: { Authorization: `Bearer ${SECRET}` },
    data: {
      kind: "heartbeat",
      current_version: opts.current_version ?? "1.0.0",
      current_sha: "abc1234",
      off_release: opts.off_release ?? false,
      latest_version: opts.latest_version,
      compare_failed: opts.compare_failed ?? false,
      has_known_release: opts.has_known_release ?? true,
      changelog: opts.changelog ?? "",
      ...(opts.supports_forced_update === undefined
        ? {}
        : { supports_forced_update: opts.supports_forced_update }),
      ...(opts.runtime_confirmation === undefined
        ? {}
        : { runtime_confirmation: opts.runtime_confirmation }),
    },
  });
  expect(res.status()).toBe(200);
  return res.json();
}

async function stateOfScreen(page: Page) {
  const res = await page.request.get("/api/v1/system/version");
  expect(res.status()).toBe(200);
  return (await res.json()).data;
}

async function runResult(
  request: APIRequestContext,
  runId: string,
  status: "success" | "failed" | "failed_rolled_back",
  logTail = "",
): Promise<void> {
  const res = await request.post("/api/v1/system/agent", {
    headers: { Authorization: `Bearer ${SECRET}` },
    data: { kind: "run_result", run_id: runId, status, log_tail: logTail },
  });
  expect(res.status()).toBe(200);
}

async function runProgress(
  request: APIRequestContext,
  runId: string,
  step: "backup" | "codigo" | "banco",
): Promise<void> {
  const res = await request.post("/api/v1/system/agent", {
    headers: { Authorization: `Bearer ${SECRET}` },
    data: { kind: "run_progress", run_id: runId, step },
  });
  expect(res.status()).toBe(200);
}

function resetState(): void {
  execFileSync("npx", ["tsx", "scripts/seed-e2e-system-update.ts"], { stdio: "inherit" });
}

test("Those who skip versions see warnings for ALL of them, not just the newest one", async ({
  page,
  request,
}) => {
  const changelog = [
    "## [1.2.0] — 2026-08-03",
    "",
    "**⚠️ Requer atenção**",
    "",
    "Rode o comando de migração antes.",
    "",
    "### Adicionado",
    "",
    "- Coisa da versão nova.",
    "",
    "## [1.1.0] — 2026-08-02",
    "",
    "**⚠️ Requer atenção**",
    "",
    "Reconecte o número depois.",
    "",
    "### Corrigido",
    "",
    "- Conserto da versão do meio.",
    "",
    "## [1.0.0] — 2026-08-01",
    "",
    "- Primeira versão.",
    "",
  ].join("\n");

  await loginWithTotp(page, creds.users.dono!.email, creds.dono_totp!.secret);
  await heartbeat(request, { latest_version: "1.2.0", current_version: "1.0.0", changelog });
  await page.goto("/app/settings/atualizacao");

  await expect(page.getByText(/Rode o comando de migração antes/)).toBeVisible();
  await expect(page.getByText(/Reconecte o número depois/)).toBeVisible();
  await expect(page.getByText(/Da versão 1\.1\.0/)).toBeVisible();

  const y = async (rx: RegExp) => (await page.getByText(rx).boundingBox())!.y;
  const button = (await page.getByRole("button", { name: /atualizar agora/i }).boundingBox())!.y;
  expect(await y(/Rode o comando de migração antes/)).toBeLessThan(button);
  expect(await y(/Reconecte o número depois/)).toBeLessThan(button);

  await expect(page.getByText(/Coisa da versão nova/)).toBeVisible();
  const recolhido = page.locator("details", { hasText: "Versão 1.1.0" });
  await recolhido.locator("summary").click();
  await expect(recolhido).toHaveJSProperty("open", true);
  await expect(page.getByText(/Conserto da versão do meio/)).toBeVisible();

  await page.screenshot({ path: "evidence/faixa-de-versoes.png" });
});

test("the owner sees the new version in the sidebar and updates it via the screen", async ({ page, request }) => {
  const changelog =
    "## [1.1.0] — 2026-08-02\n\n**⚠️ Requer atenção**\n\nReconecte o número depois.\n\n### Adicionado\n\n- Botão de atualizar pela tela.\n";

  await loginWithTotp(page, creds.users.dono!.email, creds.dono_totp!.secret);
  await heartbeat(request, { latest_version: "1.1.0", changelog });
  await page.goto("/app/inbox");

  const notice = page.getByRole("link", { name: /nova versão/i });
  await expect(notice).toBeVisible();
  await notice.click();
  await page.waitForURL(/\/app\/settings\/atualizacao/);

  await expect(page.getByRole("heading", { name: /versão 1\.1\.0 disponível/i })).toBeVisible();
  await expect(page.getByText(/Reconecte o número depois/)).toBeVisible();
  await expect(page.getByText(/Botão de atualizar pela tela/)).toBeVisible();
  await page.screenshot({ path: "evidence/task9-1-tem-novidade.png" });

  const attention = await page.getByText(/Reconecte o número depois/).boundingBox();
  const button = await page.getByRole("button", { name: /atualizar agora/i }).boundingBox();
  expect(attention).not.toBeNull();
  expect(button).not.toBeNull();
  expect(attention!.y).toBeLessThan(button!.y);

  await page.getByRole("button", { name: /atualizar agora/i }).click();

  await expect(
    page.getByRole("heading", { name: /pedido enviado/i }),
    "logo após o clique a tela ainda afirma que está atualizando",
  ).toBeVisible();
  await expect(page.getByText(/ficar parada nesse tempo é normal/i)).toBeVisible();
  await expect(page.getByTestId("espera-decorrida")).toBeVisible();
  await page.screenshot({ path: "evidence/task9-2a-pedido-enviado.png" });

  const { data: date } = await heartbeat(request, { latest_version: "1.1.0" });
  expect(date.update_requested).toBe(true);
  expect(date.run_id).not.toBeNull();

  await runProgress(request, date.run_id!, "backup");
  await expect(
    page.getByRole("heading", { name: /atualizando para a versão 1\.1\.0/i }),
  ).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Guardando uma cópia de segurança/)).toBeVisible({
    timeout: 20_000,
  });
  await page.screenshot({ path: "evidence/task9-2b-atualizando.png" });

  await runResult(request, date.run_id!, "success", "ok");

  await page.reload();
  await expect(
    page.getByRole("heading", { name: /a atualização para a versão 1\.1\.0 terminou/i }),
    "a tela voltou oferecendo a versão que acabou de ser instalada",
  ).toBeVisible();
  await expect(page.getByText(/a última versão que ele confirmou é a 1\.0\.0/i)).toBeVisible();
  await expect(page.getByRole("button", { name: /atualizar agora/i })).toHaveCount(0);
  await page.screenshot({ path: "evidence/task9-3a-acabou-de-atualizar.png" });

  await heartbeat(request, { current_version: "1.1.0", latest_version: "1.1.0" });
  await page.reload();
  await expect(page.getByRole("heading", { name: /^você está na versão 1\.1\.0/i })).toBeVisible();
  await page.screenshot({ path: "evidence/task9-3b-em-dia.png" });
});

test("when the update fails, the screen names the right version, shows the log and exits", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  resetState();
  await heartbeat(request, { current_version: "1.0.0", latest_version: "1.1.0" });
  await loginWithTotp(page, creds.users.dono!.email, creds.dono_totp!.secret, async () => {
    await test.step("force requires MFA of this session before creating an order", async () => {
      await expect(page.getByLabel("Dígito 1", { exact: true })).toBeVisible();
      expect((await stateOfScreen(page)).run).toBeNull();
      const refusal = await page.request.post("/api/v1/system/update", { data: { force: true } });
      expect(refusal.status()).toBe(403);
      expect((await refusal.json()).error.code).toBe("mfa_required");
      expect((await stateOfScreen(page)).run).toBeNull();
      await page.screenshot({ path: "evidence/forca-runtime-mfa.png" });
    }, { timeout: 5_000 });
  });
  await page.goto("/app/settings/atualizacao");
  await page.getByRole("button", { name: /atualizar agora/i }).click();
  await expect(page.getByRole("heading", { name: /pedido enviado/i })).toBeVisible();
  await expect(page.getByText(/Anotei o pedido de atualizar para a versão/)).toContainText("1.1.0");

  const first = await heartbeat(request, { latest_version: "1.1.0" });
  await runProgress(request, first.data.run_id!, "banco");
  await runResult(
    request,
    first.data.run_id!,
    "failed_rolled_back",
    "▶ Conferindo se o app voltou no ar\n⚠ Atualizei, mas o app não respondeu 'ok'.",
  );
  await heartbeat(request, { current_version: "1.1.0", latest_version: "1.1.0" });
  await page.reload();

  await expect(
    page.getByRole("heading", { name: /a atualização para a versão 1\.1\.0 não deu certo/i }),
  ).toBeVisible();
  await expect(page.getByText(/Voltei o sistema para a versão 1\.0\.0/)).toBeVisible();

  const details = page.getByText(/Detalhes técnicos/);
  await expect(details).toBeVisible();
  await expect(page.getByText(/o app não respondeu 'ok'/)).toBeHidden();
  await details.click();
  await expect(page.getByText(/o app não respondeu 'ok'/)).toBeVisible();

  await expect(page.getByRole("link", { name: /nova versão/i })).toBeVisible();

  await expect(page.getByRole("button", { name: /atualizar agora/i })).toHaveCount(0);
  await expect(
    page.getByText("bash hostgator-setup-kit/update.sh --to v1.0.0 --force"),
  ).toBeVisible();
  await page.screenshot({ path: "evidence/final-1-falha-com-rollback.png" });

  resetState();
  await heartbeat(request, { current_version: "1.1.0", latest_version: "1.2.0" });
  await page.reload();
  await page.getByRole("button", { name: /atualizar agora/i }).click();
  await expect(page.getByRole("heading", { name: /pedido enviado/i })).toBeVisible();

  const second = await heartbeat(request, { current_version: "1.1.0", latest_version: "1.2.0" });
  expect(second.data.update_requested).toBe(true);
  await runProgress(request, second.data.run_id!, "banco");
  await runResult(request, second.data.run_id!, "failed", "✖ rollback não foi possível");
  await heartbeat(request, { current_version: "1.2.0", latest_version: "1.2.0" });
  await page.reload();

  await expect(
    page.getByRole("heading", { name: /a atualização para a versão 1\.2\.0 não deu certo/i }),
  ).toBeVisible();
  await expect(page.getByText(/não consegui/i)).toBeVisible();
  await expect(page.getByText(/Voltei o sistema para a versão/)).toHaveCount(0);
  await expect(
    page.getByText("bash hostgator-setup-kit/update.sh --to v1.1.0 --force"),
  ).toBeVisible();
  await page.screenshot({ path: "evidence/final-2-falha-sem-rollback.png" });

  resetState();
  await heartbeat(request, { current_version: "1.1.0", latest_version: "1.2.0" });
  await page.reload();
  await page.getByRole("button", { name: /atualizar agora/i }).click();
  await expect(page.getByRole("heading", { name: /pedido enviado/i })).toBeVisible();
  const third = await heartbeat(request, { current_version: "1.1.0", latest_version: "1.2.0" });
  await runResult(
    request,
    third.data.run_id!,
    "failed",
    "✖ A versão v1.2.0 é ANTERIOR à que já está instalada neste servidor.",
  );
  await page.reload();

  await expect(
    page.getByRole("heading", { name: /a atualização para a versão 1\.2\.0 não deu certo/i }),
  ).toBeVisible();
  await expect(
    page.getByText("bash hostgator-setup-kit/update.sh --to v1.1.0 --force"),
  ).toBeVisible();
  await page.getByText(/Detalhes técnicos/).click();
  await expect(page.getByText(/é ANTERIOR à que já está instalada/)).toBeVisible();
  await page.screenshot({ path: "evidence/final-4-sem-passo-reportado.png" });

  await heartbeat(request, { current_version: "1.3.0", latest_version: "1.4.0" });
  await page.reload();
  await expect(
    page.getByRole("heading", { name: /não deu certo/i }),
    "a tela repetiu uma falha que o servidor já superou",
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: /atualizar agora/i })).toBeVisible();
  await page.screenshot({ path: "evidence/final-5-falha-superada.png" });

  await test.step("strength respects capacity, identity and the same tag", async () => {
    const fork = page.getByRole("button", { name: "Force update", exact: true });
    const installed = page.getByRole("region", { name: "Installed version", exact: true });
    const command = "bash hostgator-setup-kit/update.sh --to v1.1.0 --force";
    const c = credenciaisSupabaseDeTeste();
    expect(["127.0.0.1", "localhost"]).toContain(new URL(c.url).hostname);
    const db = createClient(c.url, c.serviceRole, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    let runForcado: string | null = null;
    const checkRefusal = async (
      name: string,
      runtime: RuntimeConfirmation | null,
      status: "legacy" | "confirmed" | "partial",
      customized: boolean | null,
      announces?: boolean,
    ) => {
      await heartbeat(request, {
        current_version: "1.1.0", latest_version: "1.1.0",
        runtime_confirmation: runtime, supports_forced_update: announces,
      });
      await page.reload();
      const before = await stateOfScreen(page);
      expect(before.identity).toMatchObject({ status, customized });
      expect(before.force_update_supported).toBe(false);
      expect(before.run).toMatchObject({ id: third.data.run_id, status: "failed", superseded: false });
      await expect(page.getByRole("heading", { name: /a atualização para a versão 1\.2\.0 não deu certo/i })).toBeVisible();
      await expect(fork).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Update now", exact: true })).toHaveCount(0);
      if (name === "legado") {
        await expect(installed).toContainText("Execution not confirmed");
        await expect(page.getByText(command, { exact: true })).toBeVisible();
      } else {
        await expect(page.getByText("The server agent hasn't confirmed support for redoing the update from the screen yet.", { exact: true })).toBeVisible();
      }
      if (customized) await expect(installed).toContainText("Custom");
      if (customized || status === "partial") {
        await expect(page.getByRole("button", { name: "Go back to the previous version", exact: true })).toHaveCount(0);
      }
      if (status === "partial") {
        await expect(installed).toContainText("Not confirmed yet");
        await expect(installed.locator("li", { hasText: "voice-agent" })).toContainText("Not confirmed");
      }
      await page.screenshot({ path: `evidence/forca-runtime-${name}.png` });
      const refusal = await page.request.post("/api/v1/system/update", { data: { force: true } });
      expect(refusal.status()).toBe(409);
      expect((await refusal.json()).error.code).toBe("state_conflict");
      expect((await stateOfScreen(page)).run).toEqual(before.run);
    };

    try {
      await checkRefusal("legado", null, "legacy", null);
      await checkRefusal("capacidade-ausente", {
        ...confirmedRuntime("1.1.0"), supports_forced_update: true,
      }, "confirmed", false);
      await checkRefusal("personalizada", confirmedRuntime("1.1.0", new Date().toISOString(), true), "confirmed", true, true);
      const ausente = confirmedRuntime("1.1.0");
      ausente.services.push({
        role: "voice-agent", container_id: null, image_id: null, revision: null,
        base_version: null, base_revision: null, source_verified: false,
        running: false, healthy: false,
      });
      await checkRefusal("servico-ausente", ausente, "partial", null, true);

      const official = { current_version: "1.1.0", latest_version: "1.1.0",
        runtime_confirmation: confirmedRuntime("1.1.0"), supports_forced_update: true };
      await heartbeat(request, official);
      await page.reload();
      const state = await stateOfScreen(page);
      expect(state.identity).toMatchObject({ status: "confirmed", base_version: "1.1.0", customized: false });
      expect(state).toMatchObject({ force_update_supported: true, update_available: false, manual_reconciliation_required: false });
      expect(state.run).toMatchObject({ id: third.data.run_id, from_version: "1.1.0", superseded: false });
      await expect(installed).toContainText("Versão instalada: 1.1.0");
      await expect(installed).toContainText("Last confirmation");
      await expect(installed).not.toContainText("Execution not confirmed");
      await expect(page.getByRole("button", { name: "Update now", exact: true })).toHaveCount(0);
      await expect(fork).toBeVisible();
      await expect(fork).toBeEnabled();
      const yButton = (await fork.boundingBox())!.y;
      const yCommand = (await page.getByText(command, { exact: true }).boundingBox())!.y;
      expect(yButton).toBeLessThan(yCommand);
      await page.screenshot({ path: "evidence/forca-runtime-oficial.png" });
      const response = page.waitForResponse((res) =>
        new URL(res.url()).pathname === "/api/v1/system/update" && res.request().method() === "POST",
      );
      await fork.focus();
      await expect(fork).toBeFocused();
      await fork.press("Enter");
      const order = await response;
      expect(order.request().postDataJSON()).toEqual({ force: true });
      expect(order.status()).toBe(200);
      const { data: orderLocal } = await order.json();
      runForcado = orderLocal.run_id;
      expect(orderLocal.to_version).toBe("v1.1.0");
      const { data: recorded, error } = await db.from("system_update_runs")
        .select("id, from_version, to_version, force_requested, status")
        .eq("id", orderLocal.run_id).single();
      expect(error).toBeNull();
      expect(recorded).toMatchObject({ id: orderLocal.run_id, status: "dispatched",
        from_version: "1.1.0", to_version: "v1.1.0", force_requested: true });
      await expect(page.getByRole("heading", { name: /pedido enviado/i })).toBeVisible();
      expect((await stateOfScreen(page)).run).toMatchObject({ id: orderLocal.run_id, status: "dispatched", to_version: "v1.1.0" });
      await page.screenshot({ path: "evidence/forca-runtime-pedido.png" });
      const delivery = await heartbeat(request, official);
      expect(delivery.data).toMatchObject({ update_requested: true, run_id: orderLocal.run_id, to_version: "v1.1.0", force_requested: true });
    } finally {
      const refusalOfOld = await heartbeat(request, {
        current_version: "1.1.0", latest_version: "1.1.0", runtime_confirmation: null,
      });
      expect(refusalOfOld.data).toMatchObject({ update_requested: false, run_id: null, force_requested: false });
      if (runForcado) {
        const { data: closed, error } = await db.from("system_update_runs")
          .select("id, status, force_requested").eq("id", runForcado).single();
        expect(error).toBeNull();
        expect(closed).toMatchObject({ id: runForcado, status: "failed", force_requested: true });
      }
    }
  }, { timeout: 30_000 });
});

test("old portrait informs the last conference without anticipating the manual command", async ({ page, request }, testInfo) => {
  test.setTimeout(90_000);
  const c = credenciaisSupabaseDeTeste();
  expect(["127.0.0.1", "localhost"]).toContain(new URL(c.url).hostname);
  const db = createClient(c.url, c.serviceRole, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const envelhecer = async (minutes: number): Promise<string> => {
    const lastCheck = new Date(Date.now() - minutes * 60_000).toISOString();
    const { data: date, error } = await db.from("system_version")
      .update({ agent_last_seen_at: lastCheck })
      .eq("id", 1).select("agent_last_seen_at").single();
    expect(error).toBeNull();
    expect(Date.parse(date!.agent_last_seen_at)).toBe(Date.parse(lastCheck));
    return lastCheck;
  };

  resetState();
  try {
    await heartbeat(request, { current_version: "1.0.0", latest_version: "" });
    await loginWithTotp(page, creds.users.dono!.email, creds.dono_totp!.secret);
    await page.goto("/app/settings/atualizacao");
    await expect(page.getByText("It's the latest. There's nothing to do.")).toBeVisible();
    await expect(page.getByText("bash hostgator-setup-kit/update.sh")).toHaveCount(0);

    const lastCheck = await envelhecer(31);
    await page.reload();
    await expect(page.getByRole("heading", { name: "I don't know if there's a new version" })).toBeVisible();
    await expect(page.getByText("It's the latest. There's nothing to do.")).toHaveCount(0);
    await expect(page.getByText(/verifique a conexão do servidor com a internet/)).toBeVisible();
    await expect(page.getByText("bash hostgator-setup-kit/update.sh")).toHaveCount(0);
    const hour = await page.evaluate((iso) => {
      const d = new Date(iso);
      return `${String(d.getHours()).padStart(2, "0")}h${String(d.getMinutes()).padStart(2, "0")}`;
    }, lastCheck);
    await expect(page.getByText(hour, { exact: true })).toBeVisible();
    await expect(page.getByText(/Versão instalada:.*1\.0\.0/)).toBeVisible();
    const folderOfEvidence = path.join("evidence", "retrato-host-3504");
    fs.mkdirSync(folderOfEvidence, { recursive: true });
    await testInfo.attach("retrato-antigo", {
      body: await page.screenshot({ path: path.join(folderOfEvidence, "retrato-antigo.png") }),
      contentType: "image/png",
    });

    await heartbeat(request, { current_version: "1.0.0", latest_version: "1.1.0" });
    await envelhecer(31);
    await page.reload();
    await expect(page.getByRole("button", { name: "Update now", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "I don't know if there's a new version" })).toHaveCount(0);
    await expect(page.getByText("bash hostgator-setup-kit/update.sh")).toHaveCount(0);

    await envelhecer(25 * 60);
    await page.reload();
    await expect(page.getByRole("heading", { name: "Automatic update unavailable" })).toBeVisible();
    await expect(page.getByText("bash hostgator-setup-kit/update.sh")).toBeVisible();
    await testInfo.attach("agente-offline", {
      body: await page.screenshot({ path: path.join(folderOfEvidence, "agente-offline.png") }),
      contentType: "image/png",
    });
  } finally {
    await heartbeat(request, { current_version: "1.0.0", latest_version: "" });
  }
});

test("when the host was unable to compare, the screen does not say it is up to date", async ({
  page,
  request,
}) => {
  resetState();
  await heartbeat(request, {
    current_version: "0.9.0",
    latest_version: "",
    off_release: false,
    compare_failed: true,
  });
  await loginWithTotp(page, creds.users.dono!.email, creds.dono_totp!.secret);
  await page.goto("/app/settings/atualizacao");

  await expect(page.getByRole("heading", { name: /não consegui checar/i })).toBeVisible();
  await expect(page.getByText(/é a mais recente/i)).toHaveCount(0);
  await expect(page.getByText(/quer dizer que eu não sei/i)).toBeVisible();
  await expect(page.getByText("bash hostgator-setup-kit/update.sh")).toBeVisible();
  await page.screenshot({ path: "evidence/final-5-nao-consegui-checar.png" });
});

test("Installation ahead of the published version does not result in a broken screen or alarm", async ({
  page,
  request,
}) => {
  resetState();
  await heartbeat(request, { current_version: "abc1234", latest_version: "", off_release: true });
  await loginWithTotp(page, creds.users.dono!.email, creds.dono_totp!.secret);

  await page.goto("/app/inbox");
  await expect(page.getByRole("link", { name: /nova versão/i })).toHaveCount(0);
  await expect(page.getByText("versão abc1234")).toBeVisible();

  await page.goto("/app/settings/atualizacao");
  await expect(
    page.getByRole("heading", { name: /você está à frente da versão publicada/i }),
  ).toBeVisible();
  await expect(page.getByText(/não há nada a atualizar/i)).toBeVisible();
  await expect(page.getByRole("button", { name: /atualizar agora/i })).toHaveCount(0);
  await expect(page.getByText("bash hostgator-setup-kit/update.sh")).toBeVisible();
  await page.screenshot({ path: "evidence/final-3-a-frente-da-publicada.png" });
});

test("fork without any published release does not claim 'ahead' without basis", async ({ page, request }) => {
  resetState();
  await heartbeat(request, {
    current_version: "abc1234",
    latest_version: "",
    off_release: true,
    has_known_release: false,
  });
  await loginWithTotp(page, creds.users.dono!.email, creds.dono_totp!.secret);

  await page.goto("/app/settings/atualizacao");
  await expect(
    page.getByRole("heading", { name: /ainda não há nenhuma versão publicada/i }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: /à frente da versão publicada/i })).toHaveCount(0);
  await expect(page.getByText(/não há nada a atualizar agora/i)).toBeVisible();
  await expect(page.getByRole("button", { name: /atualizar agora/i })).toHaveCount(0);
  await expect(page.getByText("bash hostgator-setup-kit/update.sh")).toBeVisible();
  await page.screenshot({ path: "evidence/minors-1-sem-release-publicada.png" });
});

test("anyone who doesn't own the server doesn't see the button", async ({ page, request }) => {
  await heartbeat(request, { current_version: "1.0.0", latest_version: "1.1.0" });

  await login(page, creds.users.agent!.email);
  await page.goto("/app/inbox");
  await expect(page.getByRole("link", { name: /nova versão/i })).toHaveCount(0);

  await page.goto("/app/settings/atualizacao");
  await expect(page.getByText(/404 — Página não encontrada/i)).toBeVisible();
  await page.screenshot({ path: "evidence/task9-4-nao-dono-404.png" });

  await test.step(
    "Real JWT does not change strength or commit across global tables",
    () => proveJwtWithoutAccessGlobal(page),
    { timeout: 20_000 },
  );
});

async function proveJwtWithoutAccessGlobal(page: Page): Promise<void> {
  const start = performance.now();
  let startCleanup: number | null = null;
  let proofsCompleted = false;
  let dateRestored = false;
  for (const key of [
    "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_SUPABASE_ANON_KEY",
    "SUPABASE_SERVICE_ROLE_KEY",
    "SUPABASE_DB_URL",
  ]) {
    if (!process.env[key]) throw new Error(`JWT de teste exige ${key} no ambiente.`);
  }
  const c = credenciaisSupabaseDeTeste();
  expect(["127.0.0.1", "localhost"]).toContain(new URL(c.url).hostname);
  expect(c.origem).toBe("ambiente");
  const searchWithDeadline: typeof fetch = (input, init) => {
    const signals = [AbortSignal.timeout(5_000)];
    if (input instanceof Request) signals.push(input.signal);
    if (init?.signal) signals.push(init.signal);
    return fetch(input, { ...init, signal: AbortSignal.any(signals) });
  };
  const options = {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { fetch: searchWithDeadline },
  };
  const service = createClient<Database>(c.url, c.serviceRole, options);
  const user = createClient<Database>(c.url, c.anonKey, options);
  const loginJwt = await user.auth.signInWithPassword({
    email: creds.users.agent!.email,
    password: creds.password,
  });
  expect(loginJwt.error === null).toBe(true);
  const bearer = loginJwt.data.session?.access_token;
  if (!bearer) throw new Error("Auth de teste não emitiu JWT para o usuário existente.");
  try {
    const validated = await user.auth.getUser(bearer);
    expect(validated.error === null).toBe(true);
    expect(validated.data.user?.id).toBe(creds.users.agent!.id);
    expect(validated.data.user?.role).toBe("authenticated");
    const bond = await service
      .from("user_organizations")
      .select("user_id, organization_id, role, accepted_at, revoked_at")
      .eq("user_id", creds.users.agent!.id)
      .eq("organization_id", creds.org_id)
      .is("revoked_at", null)
      .not("accepted_at", "is", null)
      .single();
    expect(bond.error).toBeNull();
    expect(bond.data?.role).toBe("agent");
    const platform = await service
      .from("platform_admins")
      .select("user_id")
      .eq("user_id", creds.users.agent!.id)
      .is("revoked_at", null)
      .maybeSingle();
    expect(platform.error).toBeNull();
    expect(platform.data).toBeNull();

    const read = async () => {
      const [runs, version] = await Promise.all([
        service.from("system_update_runs").select("*").order("id"),
        service.from("system_version").select("*").eq("id", 1).single(),
      ]);
      expect(runs.error).toBeNull();
      expect(version.error).toBeNull();
      if (!runs.data || !version.data) throw new Error("Readback de teste sem dados nativos.");
      return { runs: runs.data, versao: version.data };
    };
    const original = await read();
    const existing = randomUUID();
    const attemptLocal = randomUUID();
    const createdByRoute: string[] = [];
    const runtime = confirmedRuntime("1.1.0");
    const newValue = { id: attemptLocal, status: "success", force_requested: true };
    const write = (
      token: string,
      key: string,
      metodo: "POST" | "PATCH",
      resource: string,
      body: unknown,
    ) =>
      fetch(`${c.url}/rest/v1/${resource}`, {
        method: metodo,
        headers: {
          apikey: key,
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          Prefer: "return=representation",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(5_000),
      });
    try {
      const fixture = await service.from("system_update_runs").insert({
        id: existing,
        status: "success",
        force_requested: false,
      });
      expect(fixture.error).toBeNull();
      const before = await read();
      const inalterado = async () => expect(await read()).toEqual(before);
      const insertion = await write(bearer, c.anonKey, "POST", "system_update_runs", newValue);
      expect(insertion.status).toBe(403);
      await insertion.arrayBuffer();
      await inalterado();
      for (const [resource, body] of [
        [`system_update_runs?id=eq.${existing}`, { force_requested: true }],
        ["system_version?id=eq.1", { runtime_confirmation: runtime }],
      ] as const) {
        const refusal = await write(bearer, c.anonKey, "PATCH", resource, body);
        expect([200, 204, 403]).toContain(refusal.status);
        if (refusal.status === 200) expect(await refusal.json()).toEqual([]);
        else await refusal.arrayBuffer();
        await inalterado();
      }
      const route = await page.request.post("/api/v1/system/update", { data: { force: true } });
      const afterRoute = await read();
      createdByRoute.push(
        ...afterRoute.runs
          .filter(
            (run) =>
              run.requested_by === creds.users.agent!.id &&
              !before.runs.some((previous) => previous.id === run.id),
          )
          .map((run) => run.id),
      );
      expect(route.status()).toBe(403);
      expect((await route.json()).error.code).toBe("forbidden");
      expect(afterRoute).toEqual(before);

      for (const [metodo, resource, body] of [
        ["POST", "system_update_runs", newValue],
        ["PATCH", `system_update_runs?id=eq.${existing}`, { force_requested: true }],
        ["PATCH", "system_version?id=eq.1", { runtime_confirmation: runtime }],
      ] as const) {
        const positive = await write(c.serviceRole, c.serviceRole, metodo, resource, body);
        expect(positive.ok).toBe(true);
        await positive.arrayBuffer();
      }
      const after = await read();
      expect(after.runs.find((r) => r.id === existing)?.force_requested).toBe(true);
      expect(after.runs.find((r) => r.id === attemptLocal)?.force_requested).toBe(true);
      expect(after.versao.runtime_confirmation).toEqual(runtime);
      proofsCompleted = true;
    } finally {
      startCleanup = performance.now();
      const results = await Promise.all([
        service
          .from("system_version")
          .update({ runtime_confirmation: original.versao.runtime_confirmation })
          .eq("id", 1),
        service
          .from("system_update_runs")
          .delete()
          .in("id", [existing, attemptLocal, ...createdByRoute]),
      ]);
      for (const result of results) expect(result.error).toBeNull();
      expect(await read()).toEqual(original);
      dateRestored = true;
    }
  } finally {
    const closing = await user.auth.signOut({ scope: "local" });
    fs.mkdirSync("evidence", { recursive: true });
    fs.writeFileSync(
      "evidence/forca-runtime-jwt-tempos.json",
      JSON.stringify(
        {
          total_ms: Math.round(performance.now() - start),
          cleanup_ms: startCleanup === null ? null : Math.round(performance.now() - startCleanup),
          proofs_completed: proofsCompleted,
          data_restored: dateRestored,
          sdk_session_revoked: closing.error === null,
          token_recorded: false,
        },
        null,
        2,
      ),
      { mode: 0o600 },
    );
    expect(closing.error === null).toBe(true);
  }
}
