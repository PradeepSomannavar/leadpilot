import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test, type Locator, type Page } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

import { carregarEnvLocal, destinoEhLocal } from "../../scripts/lib/env-de-teste";

const wait = 30_000;
const CREDSPATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCE = process.env.E2E_EVIDENCIA ?? path.join(process.cwd(), "evidence/triagem-17set-37-agenda");

const SOPERFIL = { display_name: "Cíntia Nunes", phone_number: "+5511977770001" };
const COMCADASTRO = {
  name: "Maria Controle",
  display_name: "Mari WhatsApp",
  phone_number: "+5511977770002",
};

interface credentials {
  password: string;
  org_id: string;
  users: Record<string, { email: string } | undefined>;
  agenda?: unknown;
}

const env = carregarEnvLocal();
const URLSUPABASE = env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const admin = createClient(URLSUPABASE, env.SUPABASE_SERVICE_ROLE_KEY ?? "", {
  auth: { autoRefreshToken: false, persistSession: false },
});

function readcredentials(): credentials {
  if (!fs.existsSync(CREDSPATH)) {
    throw new Error("`.e2e-creds.json` ausente — rode `scripts/seed-e2e-credentials.ts`");
  }
  let c = JSON.parse(fs.readFileSync(CREDSPATH, "utf8")) as credentials;
  if (!c.agenda) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-agenda.ts"], { stdio: "inherit" });
    c = JSON.parse(fs.readFileSync(CREDSPATH, "utf8")) as credentials;
  }
  return c;
}

async function semearaccountcts(orgId: string): Promise<void> {
  console.info(`[agenda-busca-cliente] escrevendo em ${URLSUPABASE}`);
  if (!destinoEhLocal(URLSUPABASE)) {
    throw new Error(`RECUSADO: ${URLSUPABASE} não é loopback — esta spec não escreve fora do local.`);
  }
  for (const accountct of [SOPERFIL, COMCADASTRO]) {
    const { data: existing } = await admin
      .from("contacts")
      .select("id")
      .eq("organization_id", orgId)
      .eq("phone_number", accountct.phone_number)
      .maybeSingle();
    if (existing) {
      const { error: errorr } = await admin
        .from("contacts")
        .update({ name: null, is_anonymized: false, ...accountct } as never)
        .eq("id", (existing as { id: string }).id);
      if (errorr) throw new Error(`contacts update: ${errorr.message}`);
      continue;
    }
    const { error: errorr } = await admin
      .from("contacts")
      .insert({ organization_id: orgId, ...accountct } as never);
    if (errorr) throw new Error(`contacts insert: ${errorr.message}`);
  }
}

async function openOnewappointment(page: Page): Promise<Locator> {
  await page.goto("/app/agenda");
  await expect(page.getByTestId("tela-agenda")).toBeVisible({ timeout: wait });
  await page.getByTestId("novo-agendamento").click();
  const whoSeraserved = page.getByTestId("quem-sera-atendido");
  await expect(whoSeraserved).toBeVisible({ timeout: wait });
  return whoSeraserved;
}

async function customersoffered(whoSeraserved: Locator) {
  const listId = await whoSeraserved.getAttribute("aria-controls");
  if (!listId) return [];
  const texts = await whoSeraserved
    .page()
    .locator(`#${listId} [role="option"]`)
    .allTextContents();
  return texts.map((t) => t.trim()).filter((t) => t !== "" && !/sem cliente/i.test(t));
}

test("typing the name of the WhatsApp profile finds the contact — and it appears WITH name", async ({
  page,
}) => {
  const credentialsLocal1 = readcredentials();
  if (!credentialsLocal1.org_id) throw new Error(".e2e-creds.json sem org_id");
  await semearaccountcts(credentialsLocal1.org_id);

  const user = credentialsLocal1.users.manager;
  if (!user) throw new Error(".e2e-creds.json sem o usuário `manager`");
  await page.goto("/login");
  await page.locator("#email").fill(user.email);
  await page.locator("#password").fill(credentialsLocal1.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/, { timeout: wait });

  const whoSeraserved = await openOnewappointment(page);
  await whoSeraserved.fill("Cíntia");

  await expect
    .poll(() => customersoffered(whoSeraserved), {
      timeout: wait,
      message:
        'busquei "Cíntia" e a lista de clientes não ofereceu ninguém — o contato tem ' +
        "`display_name` e `name` NULO, que é o caso dominante de um CRM de WhatsApp",
    })
    .toContain(SOPERFIL.display_name);

  const option = whoSeraserved.page().locator('[role="option"]', { hasText: SOPERFIL.display_name });
  await expect(option).toHaveCount(1);
  expect(
    (await option.innerText()).trim(),
    "a opção veio vazia — quem não tem `name` continua sem rótulo na lista",
  ).not.toBe("");

  fs.mkdirSync(EVIDENCE, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCE, "1070-busca-pelo-nome-do-perfil.png"), fullPage: true });

  await whoSeraserved.fill("Mari");
  await expect
    .poll(() => customersoffered(whoSeraserved), {
      timeout: wait,
      message: 'busquei "Mari" e a lista não ofereceu o contato de controle',
    })
    .toContain(COMCADASTRO.name);
  await expect(
    whoSeraserved.page().locator('[role="option"]', { hasText: COMCADASTRO.display_name }),
    `a lista mostrou o apelido do aparelho ("${COMCADASTRO.display_name}") no lugar do ` +
      `cadastro ("${COMCADASTRO.name}") — na régua de nome do produto o cadastro vem primeiro`,
  ).toHaveCount(0);

  await page.screenshot({ path: path.join(EVIDENCE, "1070-controle-cadastro-vence-apelido.png"), fullPage: true });

  await whoSeraserved.fill("Zzqq Inexistente");
  await expect
    .poll(() => customersoffered(whoSeraserved), {
      timeout: wait,
      message: "um termo que não existe devolveu clientes — a sonda não distingue nada",
    })
    .toEqual([]);
});
