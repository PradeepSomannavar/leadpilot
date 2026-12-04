import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { expect as expectBase, test, type Page } from "./helpers/test";

import { criarAtoresDasExtensoes, type AtoresDasExtensoes } from "./fixtures/catalogo-extensoes";

const expect = expectBase.configure({ timeout: 20_000 });
const EVIDENCE = "evidence/extensoes-portas-novas";
const execFileAsync = promisify(execFile);
const CLI = path.join(process.cwd(), "experiments", "extensoes", "catalog", "catalog.py");

test.use({ trace: "on" });
test.describe.configure({ mode: "serial" });

test.setTimeout(300_000);

let atores: AtoresDasExtensoes | undefined;
let bench: Bench | undefined;

interface Bench {
  origem: string;
  arquivoDoCatalogo: string;
  publisher: string;
  name: string;
  version: string;
  parar(): Promise<void>;
}

async function cli(args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("python3", [CLI, ...args], { encoding: "utf8" });
  return stdout.trim();
}

async function buildBench(): Promise<Bench> {
  const dir = await mkdtemp(path.join(tmpdir(), "portas-novas-"));
  const database = path.join(dir, "catalog.sqlite");
  const manifest = path.join(dir, "pacote.json");
  const origem = process.env.EXTENSIONS_LOCAL_CATALOG_ORIGIN;
  if (!origem) {
    throw new Error(
      "EXTENSIONS_LOCAL_CATALOG_ORIGIN ausente: o runner E2E não publicou o ambiente canônico.",
    );
  }
  const port = Number(new URL(origem).port);

  await cli(["init", "--db", database, "--origin", origem]);
  await cli(["make-example", "--output", manifest]);

  const suffix = randomUUID().replaceAll("-", "").slice(0, 8);
  const base = JSON.parse(await readFile(manifest, "utf8")) as Record<string, unknown>;
  base.publisher = `porta-nova-${suffix}`;
  base.name = "duas-portas";
  base.permissions = ["navigation.inbox", "navigation.kanban"];
  const display = base.display as Record<string, unknown>;
  display.title = { "pt-BR": "Duas portas", es: "Dos puertas" };
  display.summary = {
    "pt-BR": "Um roteiro que leva às Conversas e ao Funil, sem passar por Tarefas.",
    es: "Una rutina que lleva a Conversaciones y al Embudo.",
  };
  const contributions = base.contributions as { crm_cards: Record<string, unknown>[] };
  const template = contributions.crm_cards[0]!;
  contributions.crm_cards = [
    {
      ...template,
      id: "falar-com-quem-espera",
      title: { "pt-BR": "Falar com quem está esperando", es: "Hablar con quien espera" },
      action: { label: { "pt-BR": "Abrir Conversas" }, capability: "inbox.open" },
    },
    {
      ...template,
      id: "mover-o-que-parou",
      title: { "pt-BR": "Mover o que parou", es: "Mover lo detenido" },
      action: { label: { "pt-BR": "Abrir o Funil" }, capability: "kanban.open" },
    },
  ];
  await writeFile(manifest, JSON.stringify(base));

  await cli(["publish", "--db", database, "--manifest", manifest]);

  const { data: admitted } = await atores!.db
    .from("extension_catalogs")
    .select("revision")
    .eq("origin", origem)
    .maybeSingle();
  const reviewCurrent = (admitted?.revision as number | undefined) ?? 0;
  let fileOfCatalog = "";
  for (let review = 1; review <= reviewCurrent + 1; review += 1) {
    fileOfCatalog = path.join(dir, `catalogo-revisao-${review}.json`);
    await cli(["export", "--db", database, "--output", fileOfCatalog]);
  }
  const exported = JSON.parse(await readFile(fileOfCatalog, "utf8")) as { revision: number };
  if (exported.revision !== reviewCurrent + 1) {
    throw new Error(
      `A revisão exportada (${exported.revision}) não sucede a admitida (${reviewCurrent}). ` +
        `Sem isto a admissão é recusada e o cartão nunca aparece.`,
    );
  }

  const server = execFile("python3", [CLI, "serve", "--db", database, "--port", String(port)]);

  const DEADLINE_OF_SERVER = 60;
  let inAr = false;
  for (let i = 0; i < DEADLINE_OF_SERVER && !inAr; i += 1) {
    try {
      const r = await fetch(`${origem}/`, { signal: AbortSignal.timeout(500) });
      if (r.status > 0) inAr = true;
    } catch {
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  if (!inAr) {
    server.kill("SIGTERM");
    throw new Error(
      `A bancada do catálogo não atendeu em ${origem} após ${DEADLINE_OF_SERVER} tentativas. ` +
        `Isto é falha de AMBIENTE, não da extensão: nada foi exercitado.`,
    );
  }

  return {
    origem,
    arquivoDoCatalogo: fileOfCatalog,
    publisher: base.publisher as string,
    name: "duas-portas",
    version: base.version as string,
    parar: async () => {
      server.kill("SIGTERM");
      await rm(dir, { recursive: true, force: true });
    },
  };
}


async function waitInstallation(publisher: string, name: string): Promise<string> {
  for (let i = 0; i < 60; i += 1) {
    const { data: date } = await atores!.db
      .from("extension_installations")
      .select("id")
      .eq("publisher", publisher)
      .eq("name", name)
      .is("removed_at", null)
      .maybeSingle();
    if (date?.id) return date.id as string;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`instalação de ${publisher}/${name} não apareceu no banco`);
}

async function login(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(email);
  await page.getByLabel(/senha/i).fill(password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(?:\/|$)/, { timeout: 60_000 });
}

test.beforeAll(async () => {
  await mkdir(EVIDENCE, { recursive: true });
  atores = await criarAtoresDasExtensoes();
  bench = await buildBench();
});

test.afterAll(async () => {
  await bench?.parar();
  await atores?.limpar();
});

test("an extension of two ports: the screen tells you which ones they are, and each button leads to its own", async ({
  page,
}) => {
  const a = atores!;
  const b = bench!;

  await login(page, a.usuarios.owner.email, a.senha);
  await page.goto("/app/extensions");

  await expect(page.getByTestId("extension-catalog-admission")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("extension-catalog-file").setInputFiles(b.arquivoDoCatalogo);
  await expect(page.getByTestId("extension-catalog-submit")).toBeVisible();
  await page.getByTestId("extension-catalog-submit").click();

  await expect(page.getByText("Catalog admitted and available for installation.")).toBeVisible();

  await page.getByRole("tab", { name: "Catalog" }).click();

  const card = page.getByTestId(`extension-catalog-${b.publisher}-${b.name}-${b.version}`);

  try {
    await expect(card).toBeVisible({ timeout: 30_000 });
  } catch (error) {
    const notice = (await page.getByRole("alert").allInnerTexts()).join(" | ").trim();
    const listados = await page
      .locator('[data-testid^="extension-catalog-"]')
      .evaluateAll((inValue) => inValue.map((n) => n.getAttribute("data-testid")).filter(Boolean) as string[]);
    await page.screenshot({ path: `${EVIDENCE}/0-cartao-ausente.png`, fullPage: true });
    throw new Error(
      `O cartão de ${b.publisher}/${b.name}@${b.version} não apareceu.\n` +
        `Aviso na tela: ${notice || "(nenhum)"}\n` +
        `Cartões presentes: ${listados.length > 0 ? listados.join(", ") : "(nenhum)"}\n` +
        `Catálogo enviado: ${b.arquivoDoCatalogo}\n` +
        `Causa original: ${(error as Error).message}`,
    );
  }

  await expect(card).toContainText("Conversations");
  await expect(card).toContainText("Pipeline");
  await expect(card).not.toContainText("Abre Tarefas");
  await page.screenshot({ path: `${EVIDENCE}/1-vitrine-diz-as-portas.png`, fullPage: true });

  const identity = `${b.publisher}-${b.name}-${b.version}`;
  await page.getByTestId(`extension-install-${identity}`).click();
  const confirm = page.getByTestId(`extension-install-confirm-${identity}`);
  if (await confirm.isVisible().catch(() => false)) await confirm.click();

  const installationId = await waitInstallation(b.publisher, b.name);

  await page.getByRole("tab", { name: "Installed" }).click();

  const installed = page.getByTestId(`extension-installed-${installationId}`);
  await expect(installed).toBeVisible({ timeout: 30_000 });
  await installed.scrollIntoViewIfNeeded();
  await expect(installed).toContainText("Conversations");
  await expect(installed).toContainText("Pipeline");

  await page.getByTestId(`extension-enabled-${installationId}`).click();
  await expect(page.getByTestId(`extension-enabled-${installationId}`)).toHaveAttribute(
    "data-state",
    "checked",
  );
  await page.getByTestId(`extension-save-${installationId}`).click();
  await expect(page.getByText("Configuration saved.", { exact: true })).toBeVisible();
  await page.screenshot({ path: `${EVIDENCE}/2-instalada-e-ativa.png`, fullPage: true });

  await page.goto("/app/crm");
  const cardHub = page.getByTestId(`extension-contribution-${installationId}-falar-com-quem-espera`);
  await expect(cardHub).toBeVisible({ timeout: 30_000 });
  await expect(cardHub).toContainText("Falar com quem está esperando");
  await cardHub.click();
  await page.waitForURL(/\/app\/extensions\//, { timeout: 30_000 });
  await expect(page.getByTestId("extension-guide")).toBeVisible({ timeout: 30_000 });
  const urlOfGuide = page.url();
  await page.screenshot({ path: `${EVIDENCE}/3-guia-aberto.png`, fullPage: true });

  await page.getByTestId("extension-open-falar-com-quem-espera").click();
  await page.waitForURL(/\/app\/inbox/, { timeout: 30_000 });
  await page.screenshot({ path: `${EVIDENCE}/4-abriu-conversas.png`, fullPage: true });

  await page.goto(urlOfGuide);
  await expect(page.getByTestId("extension-guide")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("extension-open-mover-o-que-parou").click();
  await page.waitForURL(/\/app\/kanban/, { timeout: 30_000 });
  await page.screenshot({ path: `${EVIDENCE}/5-abriu-o-funil.png`, fullPage: true });
});
