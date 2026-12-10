import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect } from "./helpers/test";

const root = path.resolve(__dirname, "../..");

test.describe.configure({ timeout: 120_000 });

interface credentials {
  password: string;
  users: Record<string, { email: string } | undefined>;
}

function readcredentials(): credentials {
  const p = path.join(root, ".e2e-creds.json");
  if (!fs.existsSync(p)) throw new Error("`.e2e-creds.json` ausente — rode `scripts/seed-e2e-credentials.ts`");
  return JSON.parse(fs.readFileSync(p, "utf8")) as credentials;
}

async function signIn(page: import("@playwright/test").Page, credentialsLocal1: credentials) {
  const user = credentialsLocal1.users.manager;
  if (!user) throw new Error(".e2e-creds.json sem o usuário `manager`");
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(user.email);
  await page.getByLabel(/senha/i).fill(credentialsLocal1.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: 20_000 });
}

test("the address of the Customer Service tab opens there, and it announces itself as the place for the opening hours", async ({
  page,
}) => {
  const credentialsLocal1 = readcredentials();
  await signIn(page, credentialsLocal1);

  await page.goto("/app/team?aba=atendimento");

  const section = page.getByTestId("atendentes-e-horarios");
  await expect(
    section,
    "abri /app/team?aba=atendimento e a aba de Atendimento não estava aberta",
  ).toBeVisible({ timeout: 20_000 });
  await expect(
    section,
    "a seção não se nomeia como o lugar dos horários — foi por isso que ninguém a achou",
  ).toContainText(/horários/i);

  await expect(
    page.getByRole("button", { name: /Editar horário de/ }).first(),
    "a seção existe mas não oferece o editor de jornada",
  ).toBeVisible({ timeout: 20_000 });

  await page.screenshot({ path: "evidence/calendar/d1-tab-customer-service.png", fullPage: true });
});

test("an unknown tab address falls into the default tab, not an empty screen", async ({ page }) => {
  const credentialsLocal1 = readcredentials();
  await signIn(page, credentialsLocal1);
  await page.goto("/app/team?aba=aba-que-nao-existe");
  await expect(page.getByRole("tab", { name: /Membros/i })).toHaveAttribute("data-state", "active", {
    timeout: 20_000,
  });
});


test("The on-call seal distinguishes between on-call, off-hours and off-duty", async ({ page }) => {
  const credentialsLocal1 = readcredentials();
  await signIn(page, credentialsLocal1);
  await page.goto("/app/team?aba=atendimento");
  await expect(page.getByTestId("atendentes-e-horarios")).toBeVisible({ timeout: 20_000 });

  const email = credentialsLocal1.users.manager!.email;
  const line = page.getByRole("row").filter({ hasText: email });
  await expect(line, "a pessoa logada não aparece na lista de atendentes").toBeVisible({
    timeout: 20_000,
  });

  const TZ = "America/Sao_Paulo";
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TZ,
    weekday: "short",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const dow = days.indexOf(parts.find((x) => x.type === "weekday")!.value);
  const hour = Number(parts.find((x) => x.type === "hour")!.value);

  async function publishjourney(windows: Array<{ dow: number; start: string; end: string }>) {
    const target = await page.evaluate(async (mail: string) => {
      const r = await fetch("/api/v1/attendants/availability");
      const j = (await r.json()) as { data: Array<{ user_id: string; email?: string }> };
      return j.data.find((a) => a.email === mail)?.user_id ?? j.data[0]?.user_id ?? null;
    }, email);
    expect(target, "não achei o atendente para montar a jornada").not.toBeNull();
    const res = await page.request.patch(`/api/v1/attendants/availability/${target}`, {
      data: { schedule: { timezone: TZ, windows } },
    });
    expect(res.status(), await res.text()).toBe(200);
  }

  const key = line.getByRole("switch");
  if (await key.isChecked()) await key.click();
  await expect(line.getByText("Off", { exact: true })).toBeVisible({ timeout: 15_000 });

  await publishjourney([{ dow, start: "00:00", end: "23:59" }]);
  await key.click();
  await expect(
    line.getByText("On duty", { exact: true }),
    "chave ligada e dentro da jornada, e o selo não diz que está de plantão",
  ).toBeVisible({ timeout: 15_000 });

  const other = (hour + 3) % 24;
  const hh = (n: number) => String(n).padStart(2, "0");
  await publishjourney([{ dow, start: `${hh(other)}:00`, end: `${hh(other)}:30` }]);
  await page.reload();
  await expect(page.getByTestId("atendentes-e-horarios")).toBeVisible({ timeout: 20_000 });
  await expect(
    line.getByText("Outside hours", { exact: true }),
    "fora da jornada o selo tem de dizer isso, e não se confundir com desligado",
  ).toBeVisible({ timeout: 15_000 });
  await expect(
    line.getByRole("switch"),
    "a chave foi DESLIGADA por estar fora do horário — ela é a decisão da pessoa, " +
      "e sair da janela não pode mexer nela",
  ).toBeChecked();

  await publishjourney([]);
  await page.reload();
  await expect(page.getByTestId("atendentes-e-horarios")).toBeVisible({ timeout: 20_000 });
  await expect(
    line.getByText("On duty", { exact: true }),
    "sem jornada publicada o plantão é 24/7 — e ninguém tocou na chave entre um passo e outro",
  ).toBeVisible({ timeout: 15_000 });

  await page.screenshot({ path: "evidence/plantao-tres-estados.png" });
});
