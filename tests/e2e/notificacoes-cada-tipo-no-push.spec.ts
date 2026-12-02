import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test, type Page } from "./helpers/test";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE = path.join(process.cwd(), "evidence/notificacoes-cada-tipo-no-push");
const ENDPOINT = "https://fcm.googleapis.com/fcm/send/e2e-cada-tipo-no-push";

interface Creds {
  password: string;
  users: Record<string, { id: string; email: string; role: string }>;
}

const ROLE_WITHOUT_MFA = "agent";

async function login(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app/, { timeout: 60_000 });
}

async function capture(page: Page, name: string): Promise<void> {
  fs.mkdirSync(EVIDENCE, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCE, `${name}.png`), fullPage: true });
}

async function browserWithPush(page: Page): Promise<void> {
  await page.addInitScript((endpoint) => {
    Object.defineProperty(Notification, "permission", { get: () => "granted" });
    Notification.requestPermission = async () => "granted";
    const w = window as unknown as { __inscricao: unknown };
    w.__inscricao = null;
    PushManager.prototype.getSubscription = async function () {
      return w.__inscricao as PushSubscription | null;
    };
    PushManager.prototype.subscribe = async function () {
      const sub = {
        endpoint,
        options: { applicationServerKey: null },
        toJSON: () => ({ endpoint, keys: { p256dh: "chave-e2e", auth: "auth-e2e" } }),
        unsubscribe: async () => {
          w.__inscricao = null;
          return true;
        },
      };
      w.__inscricao = sub;
      return sub as unknown as PushSubscription;
    };
  }, ENDPOINT);
}

test.describe("Notifications — each type has its Push", () => {
  test.describe.configure({ timeout: 120_000 });
  test.use({ serviceWorkers: "allow" });

  test("turning off «New message» does not turn off the device nor does «Lead assigned to you»", async ({ page }) => {
    const creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
    const who = creds.users[ROLE_WITHOUT_MFA]!;
    await browserWithPush(page);
    await login(page, who.email, creds.password);

    const cfg = await page.request.get("/api/v1/notifications/push");
    const withVapid = ((await cfg.json()) as { data?: { enabled?: boolean } }).data?.enabled === true;

    const orders: Array<{ metodo: string; corpo: unknown; status: number }> = [];
    page.on("response", async (res) => {
      const req = res.request();
      if (!req.url().endsWith("/api/v1/notifications/push") || req.method() === "GET") return;
      orders.push({ metodo: req.method(), corpo: req.postDataJSON(), status: res.status() });
    });

    await page.goto("/app/settings/notifications");
    await expect(page.getByRole("heading", { name: "Notifications" })).toBeVisible();
    const push = (label: string) => page.getByRole("switch", { name: `${label} via push`, exact: true });

    await expect(push("The AI handed a conversation to the team")).toBeVisible();
    await expect(push("Deal entered a stage that alerts")).toBeVisible();
    await expect(page.getByRole("switch", { name: "A IA passou uma conversa para a equipe via in_app" })).toHaveCount(0);
    await capture(page, "01-antes");

    for (const label of ["New message", "The AI handed a conversation to the team", "Deal entered a stage that alerts"]) {
      await push(label).click();
      await expect(push(label)).toHaveAttribute("aria-checked", "false");
    }

    const lead = push("Lead assigned to you");
    await expect(lead).toHaveAttribute("aria-checked", "true");
    await expect(lead).toBeEnabled();
    await expect(page.getByText(/Cada aviso liga e desliga sozinho no Push/)).toBeVisible();
    await capture(page, "02-so-lead-atribuido");

    expect(orders.filter((p) => p.metodo === "DELETE")).toEqual([]);

    if (withVapid) {
      const calados = (p: { corpo: unknown }) =>
        [...((p.corpo as { tipos_calados?: string[] }).tipos_calados ?? [])].sort().join(",");
      await expect
        .poll(() => orders.filter((p) => p.metodo === "PUT").map(calados), { timeout: 15_000 })
        .toContain("handoff,message,stage_alert");
      const last = orders.find((p) => p.metodo === "PUT" && calados(p) === "handoff,message,stage_alert")!;
      expect(last.status).toBe(200);
      expect((last.corpo as { endpoint: string }).endpoint).toBe(ENDPOINT);
    }

    await page.reload();
    await expect(push("New message")).toHaveAttribute("aria-checked", "false");
    await expect(push("Lead assigned to you")).toHaveAttribute("aria-checked", "true");
  });
});
