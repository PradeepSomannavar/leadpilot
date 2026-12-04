import { test, expect } from "./helpers/test";
import fs from "node:fs";
import path from "node:path";
import { afirmarAdminDeTenantPuro } from "./utils/precondicao";
import { generateTotp, msUntilNextTotpWindow } from "./utils/totp";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE = path.join(process.cwd(), "evidence", "ia-360-w5");

interface Creds {
  password: string;
  users: { admin?: { email: string } };
  admin_totp?: { secret: string };
}

const SCREENS = [
  { rota: "/app/ai/knowledge/sources", nome: "acervo-de-conhecimento", dono: "W5" },
  { rota: "/app/ai/skills", nome: "habilidades", dono: "W5" },
  { rota: "/app/ai/memory", nome: "memoria-da-organizacao", dono: "W5" },
  { rota: "/app/ai/usage", nome: "consumo", dono: "W1" },
  { rota: "/app/ai/inbox", nome: "caixa-do-humano", dono: "W3" },
  { rota: "/app/ai/routers", nome: "roteadores", dono: "W3" },
  { rota: "/app/ai/agents/new", nome: "criar-agente", dono: "W1" },
] as const;

let creds: Creds;

test.beforeAll(async () => {
  expect(fs.existsSync(CREDS_PATH), "rode scripts/seed-e2e-credentials.ts").toBe(true);
  creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  fs.mkdirSync(EVIDENCE, { recursive: true });
  await afirmarAdminDeTenantPuro(creds.users.admin!.email);
});

test.describe("the screens of the epic open to a person", () => {
  test.describe.configure({ timeout: 180_000 });

  test("each screen opens, has content and does not spit out an error in the console", async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => {
      if (m.type() !== "error") return;
      const where = m.location().url;
      errors.push(`${m.text().slice(0, 200)}${where ? ` @ ${where}` : ""}`);
    });
    page.on("pageerror", (e) => errors.push(`PAGEERROR: ${String(e).slice(0, 200)}`));

    await page.goto("/login");
    await page.locator("#email").fill(creds.users.admin!.email);
    await page.locator("#password").fill(creds.password);
    await page.getByRole("button", { name: "Log in", exact: true }).click();
    await page.waitForURL(/\/login\/mfa/, { timeout: 30_000 });
    await page.waitForTimeout(msUntilNextTotpWindow() + 200);
    await page.locator('input[aria-label="Dígito 1"]').click();
    await page.keyboard.type(generateTotp(creds.admin_totp!.secret), { delay: 60 });
    await page.waitForURL(/\/app\//, { timeout: 30_000 });

    const quebradas: string[] = [];

    for (const screen of SCREENS) {
      errors.length = 0;
      const resp = await page.goto(screen.rota, { waitUntil: "networkidle" });
      await page.waitForTimeout(800);

      const status = resp?.status() ?? 0;
      const text = (await page.locator("body").innerText().catch(() => ""))
        .replace(/\s+/g, " ")
        .trim();

      await page.screenshot({
        path: path.join(EVIDENCE, `tela-${screen.nome}.png`),
        fullPage: true,
      });

      if (status >= 400) quebradas.push(`${screen.rota} [${screen.dono}]: HTTP ${status}`);
      else if (text.length < 120) {
        quebradas.push(`${screen.rota} [${screen.dono}]: só ${text.length} chars — tela em branco`);
      }
      if (errors.length > 0) {
        quebradas.push(`${screen.rota} [${screen.dono}]: console → ${errors.slice(0, 2).join(" | ")}`);
      }
    }

    expect(quebradas, `telas do épico com problema:\n  ${quebradas.join("\n  ")}`).toEqual([]);
  });
});
