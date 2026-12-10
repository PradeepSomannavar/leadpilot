import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test, type Page } from "./helpers/test";

import { SILENCE_DURATION_MS } from "@/lib/escalation/customer-service-manual";

const APP_URL = `http://localhost:${process.env.E2E_PORT ?? "3001"}`;
const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE = path.join(process.cwd(), "evidence/j20-elegibilidade");

interface Creds {
  password: string;
  org_id: string;
  users: Record<string, { email: string }>;
  elegibilidade?: { channel_session_id: string; waha_path_token: string };
}

let creds: Creds;

function seedBase(): void {
  if (!fs.existsSync(CREDS_PATH)) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
  }
  const current = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  if (!current.elegibilidade) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-elegibilidade.ts"], { stdio: "inherit" });
  }
  creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  if (!creds.elegibilidade) {
    throw new Error("bloco `elegibilidade` ausente após seed — veja a saída de seed-e2e-elegibilidade.ts");
  }
}

function helper<T = unknown>(...args: string[]): T {
  const stdout = execFileSync("npx", ["tsx", "scripts/e2e-elegibilidade-helpers.ts", ...args], {
    encoding: "utf8",
  });
  const last = stdout.trim().split("\n").filter(Boolean).pop();
  if (!last) throw new Error(`helper ${args[0]} não imprimiu JSON`);
  return JSON.parse(last) as T;
}

async function login(page: Page, email: string): Promise<void> {
  await page.goto(`${APP_URL}/login`);
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app\//);
}

async function capture(page: Page, name: string): Promise<void> {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCE, `${name}.png`), fullPage: true });
}

async function postWaha(payload: unknown): Promise<number> {
  const token = creds.elegibilidade!.waha_path_token;
  const res = await fetch(`${APP_URL}/api/v1/webhooks/waha/${token}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  return res.status;
}

async function waitContactByPhone(digits: string): Promise<string> {
  for (let i = 0; i < 20; i++) {
    const c = helper<{ id: string } | null>("find-contact-by-phone", digits);
    if (c?.id) return c.id;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`contato do telefone ${digits} não apareceu em 10s`);
}

test.describe("J20.18 — manual response via cell phone pauses AI (without deleting authorization)", () => {
  test.describe.configure({ timeout: 180_000 });
  test.use({ actionTimeout: 15_000 });

  test.beforeAll(() => {
    seedBase();
  });

  test("authorized conversation → genuine fromMe message pauses AI; authorization survives; the return is through the screen", async ({
    page,
  }) => {
    const session = `e2e-elegibilidade-session`;
    const digits = `55119${String(Date.now()).slice(-8)}`;
    const chatId = `${digits}@c.us`;
    let contactId = "";

    try {
      expect(
        await postWaha({
          event: "message",
          session,
          payload: {
            id: `false_${digits}@c.us_J20MANUAL${Date.now()}`,
            from: chatId,
            fromMe: false,
            body: "Oi, vi o formulário de vocês. Podem me passar os valores?",
            type: "chat",
            timestamp: Math.floor(Date.now() / 1000),
            _data: { notifyName: "Cliente J20.18" },
          },
        }),
      ).toBe(200);

      contactId = await waitContactByPhone(digits);

      expect(helper<{ ok: boolean }>("set-authorized", contactId).ok).toBe(true);

      const conv = helper<{ id: string; bot_silenced_until: string | null }>(
        "conversation-for-contact",
        contactId,
      );
      const conversationId = conv.id;
      expect(conv.bot_silenced_until, "estado de partida: sem silêncio").toBeNull();

      expect(
        await postWaha({
          event: "message.any",
          session,
          payload: {
            id: `true_${digits}@c.us_J20REPLY${Date.now()}`,
            to: chatId,
            fromMe: true,
            body: "Oi! Já te passo os valores por aqui.",
            type: "text",
            timestamp: Math.floor(Date.now() / 1000),
          },
        }),
      ).toBe(200);

      await expect
        .poll(
          () =>
            helper<{ bot_silenced_until: string | null }>("conversation-silence", conversationId)
              .bot_silenced_until,
          { timeout: 20_000, message: "a resposta manual tem de silenciar a IA nesta conversa" },
        )
        .not.toBeNull();

      const afterOfPause = helper<{
        bot_silenced_until: string | null;
        last_handoff_at: string | null;
        last_handoff_reason: string | null;
      }>("conversation-silence", conversationId);
      expect(String(afterOfPause.last_handoff_reason)).toMatch(/manual/i);
      expect(afterOfPause.last_handoff_at).not.toBeNull();

      expect(String(afterOfPause.bot_silenced_until)).not.toMatch(/infinity/i);
      const winsIn = new Date(String(afterOfPause.bot_silenced_until)).getTime();
      expect(Number.isFinite(winsIn), "bot_silenced_until tem de ser um instante real").toBe(true);
      expect(winsIn).toBeGreaterThan(Date.now());
      expect(winsIn).toBeLessThanOrEqual(Date.now() + SILENCE_DURATION_MS + 60_000);

      const authorization = helper<{ ai_authorized_at: string | null; ai_authorized_reason: string | null }>(
        "contact-authorization",
        contactId,
      );
      expect(
        authorization.ai_authorized_at,
        "a resposta manual NÃO pode apagar ai_authorized_at — é estado separado",
      ).not.toBeNull();

      const handoffBefore = afterOfPause.last_handoff_at;
      const venciaBefore = winsIn;
      expect(
        await postWaha({
          event: "message.any",
          session,
          payload: {
            id: `true_${digits}@c.us_J20REPLY2${Date.now()}`,
            to: chatId,
            fromMe: true,
            body: "Segue a tabela.",
            type: "text",
            timestamp: Math.floor(Date.now() / 1000),
          },
        }),
      ).toBe(200);
      await expect
        .poll(
          () =>
            helper<{ last_handoff_at: string | null }>("conversation-silence", conversationId)
              .last_handoff_at,
          {
            timeout: 20_000,
            message: "cada fala humana renova o prazo — o rastro tem de avançar",
          },
        )
        .not.toBe(handoffBefore);

      const afterOfRenovation = helper<{
        bot_silenced_until: string | null;
        last_handoff_at: string | null;
      }>("conversation-silence", conversationId);
      expect(
        new Date(String(afterOfRenovation.bot_silenced_until)).getTime(),
        "o vencimento conta a partir da ÚLTIMA fala humana, não da primeira",
      ).toBeGreaterThan(venciaBefore);

      await login(page, creds.users.agent!.email);
      await page.goto(`${APP_URL}/app/inbox/${conversationId}`);
      await expect(
        page.getByTestId("badge-atendimento-humano"),
        "conversa com a IA pausada não pode ter a mesma cara de uma normal",
      ).toBeVisible({ timeout: 30_000 });
      const returnValue = page.getByTestId("devolver-ao-automatico");
      await expect(returnValue).toBeVisible();
      await capture(page, "18-ia-pausada-por-resposta-manual");

      await returnValue.click();
      await expect
        .poll(
          () =>
            helper<{ bot_silenced_until: string | null }>("conversation-silence", conversationId)
              .bot_silenced_until,
          { timeout: 20_000 },
        )
        .toBeNull();
      await expect(page.getByTestId("badge-atendimento-humano")).toHaveCount(0, { timeout: 20_000 });
      await capture(page, "18-devolvido-ao-automatico");

      expect(
        helper<{ ai_authorized_at: string | null }>("contact-authorization", contactId).ai_authorized_at,
        "devolver ao automático não pode apagar a origem do lead",
      ).not.toBeNull();
    } finally {
      if (contactId) {
        try {
          helper("cleanup-contact", contactId);
        } catch (e) {
          console.error("[cleanup] falhou (não mascara o teste):", e);
        }
      }
    }
  });
});
