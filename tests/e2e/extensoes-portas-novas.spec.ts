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
let bancada: Bancada | undefined;

interface Bancada {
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

async function montarBancada(): Promise<Bancada> {
  const dir = await mkdtemp(path.join(tmpdir(), "portas-novas-"));
  const banco = path.join(dir, "catalog.sqlite");
  const manifesto = path.join(dir, "pacote.json");
  const origem = process.env.EXTENSIONS_LOCAL_CATALOG_ORIGIN;
  if (!origem) {
    throw new Error(
      "EXTENSIONS_LOCAL_CATALOG_ORIGIN ausente: o runner E2E não publicou o ambiente canônico.",
    );
  }
  const porta = Number(new URL(origem).port);

  await cli(["init", "--db", banco, "--origin", origem]);
  await cli(["make-example", "--output", manifesto]);

  const sufixo = randomUUID().replaceAll("-", "").slice(0, 8);
  const base = JSON.parse(await readFile(manifesto, "utf8")) as Record<string, unknown>;
  base.publisher = `porta-nova-${sufixo}`;
  base.name = "duas-portas";
  base.permissions = ["navigation.inbox", "navigation.kanban"];
  const display = base.display as Record<string, unknown>;
  display.title = { "pt-BR": "Duas portas", es: "Dos puertas" };
  display.summary = {
    "pt-BR": "Um roteiro que leva às Conversas e ao Funil, sem passar por Tarefas.",
    es: "Una rutina que lleva a Conversaciones y al Embudo.",
  };
  const contribuicoes = base.contributions as { crm_cards: Record<string, unknown>[] };
  const modelo = contribuicoes.crm_cards[0]!;
  contribuicoes.crm_cards = [
    {
      ...modelo,
      id: "falar-com-quem-espera",
      title: { "pt-BR": "Falar com quem está esperando", es: "Hablar con quien espera" },
      action: { label: { "pt-BR": "Abrir Conversas" }, capability: "inbox.open" },
    },
    {
      ...modelo,
      id: "mover-o-que-parou",
      title: { "pt-BR": "Mover o que parou", es: "Mover lo detenido" },
      action: { label: { "pt-BR": "Abrir o Funil" }, capability: "kanban.open" },
    },
  ];
  await writeFile(manifesto, JSON.stringify(base));

  await cli(["publish", "--db", banco, "--manifest", manifesto]);

  const { data: admitido } = await atores!.db
    .from("extension_catalogs")
    .select("revision")
    .eq("origin", origem)
    .maybeSingle();
  const revisaoVigente = (admitido?.revision as number | undefined) ?? 0;
  let arquivoDoCatalogo = "";
  for (let revisao = 1; revisao <= revisaoVigente + 1; revisao += 1) {
    arquivoDoCatalogo = path.join(dir, `catalogo-revisao-${revisao}.json`);
    await cli(["export", "--db", banco, "--output", arquivoDoCatalogo]);
  }
  const exportado = JSON.parse(await readFile(arquivoDoCatalogo, "utf8")) as { revision: number };
  if (exportado.revision !== revisaoVigente + 1) {
    throw new Error(
      `A revisão exportada (${exportado.revision}) não sucede a admitida (${revisaoVigente}). ` +
        `Sem isto a admissão é recusada e o cartão nunca aparece.`,
    );
  }

  const servidor = execFile("python3", [CLI, "serve", "--db", banco, "--port", String(porta)]);

  const PRAZO_DO_SERVIDOR = 60;
  let noAr = false;
  for (let i = 0; i < PRAZO_DO_SERVIDOR && !noAr; i += 1) {
    try {
      const r = await fetch(`${origem}/`, { signal: AbortSignal.timeout(500) });
      if (r.status > 0) noAr = true;
    } catch {
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  if (!noAr) {
    servidor.kill("SIGTERM");
    throw new Error(
      `A bancada do catálogo não atendeu em ${origem} após ${PRAZO_DO_SERVIDOR} tentativas. ` +
        `Isto é falha de AMBIENTE, não da extensão: nada foi exercitado.`,
    );
  }

  return {
    origem,
    arquivoDoCatalogo,
    publisher: base.publisher as string,
    name: "duas-portas",
    version: base.version as string,
    parar: async () => {
      servidor.kill("SIGTERM");
      await rm(dir, { recursive: true, force: true });
    },
  };
}


/** O id da instalação nasce no servidor; a tela o usa nos `data-testid`. */
async function esperarInstalacao(publisher: string, name: string): Promise<string> {
  for (let i = 0; i < 60; i += 1) {
    const { data } = await atores!.db
      .from("extension_installations")
      .select("id")
      .eq("publisher", publisher)
      .eq("name", name)
      .is("removed_at", null)
      .maybeSingle();
    if (data?.id) return data.id as string;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`instalação de ${publisher}/${name} não apareceu no banco`);
}

async function login(page: Page, email: string, senha: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel(/e-?mail/i).fill(email);
  await page.getByLabel(/senha/i).fill(senha);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(?:\/|$)/, { timeout: 60_000 });
}

test.beforeAll(async () => {
  await mkdir(EVIDENCE, { recursive: true });
  atores = await criarAtoresDasExtensoes();
  bancada = await montarBancada();
});

test.afterAll(async () => {
  await bancada?.parar();
  await atores?.limpar();
});

test("uma extensão de duas portas: a tela diz quais são, e cada botão leva à sua", async ({
  page,
}) => {
  const a = atores!;
  const b = bancada!;

  await login(page, a.usuarios.owner.email, a.senha);
  await page.goto("/app/extensions");

  await expect(page.getByTestId("extension-catalog-admission")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("extension-catalog-file").setInputFiles(b.arquivoDoCatalogo);
  await expect(page.getByTestId("extension-catalog-submit")).toBeVisible();
  await page.getByTestId("extension-catalog-submit").click();

  // A confirmação da ADMISSÃO, antes de procurar qualquer cartão. Sem ela, uma recusa vira
  // "cartão ausente" vinte segundos depois, longe da causa.
  await expect(page.getByText("Catalog admitted and available for installation.")).toBeVisible();

  await page.getByRole("tab", { name: "Catalog" }).click();

  const cartao = page.getByTestId(`extension-catalog-${b.publisher}-${b.name}-${b.version}`);

  try {
    await expect(cartao).toBeVisible({ timeout: 30_000 });
  } catch (erro) {
    const aviso = (await page.getByRole("alert").allInnerTexts()).join(" | ").trim();
    const listados = await page
      .locator('[data-testid^="extension-catalog-"]')
      .evaluateAll((nos) => nos.map((n) => n.getAttribute("data-testid")).filter(Boolean) as string[]);
    await page.screenshot({ path: `${EVIDENCE}/0-cartao-ausente.png`, fullPage: true });
    throw new Error(
      `O cartão de ${b.publisher}/${b.name}@${b.version} não apareceu.\n` +
        `Aviso na tela: ${aviso || "(nenhum)"}\n` +
        `Cartões presentes: ${listados.length > 0 ? listados.join(", ") : "(nenhum)"}\n` +
        `Catálogo enviado: ${b.arquivoDoCatalogo}\n` +
        `Causa original: ${(erro as Error).message}`,
    );
  }

  // ── 2. A pergunta que importa: a tela diz o que a extensão abre? ──────────
  // Antes desta entrega, este texto era fixo: "Abre Tarefas" aparecia para TODO pacote.
  await expect(cartao).toContainText("Conversations");
  await expect(cartao).toContainText("Pipeline");
  await expect(cartao).not.toContainText("Abre Tarefas");
  await page.screenshot({ path: `${EVIDENCE}/1-vitrine-diz-as-portas.png`, fullPage: true });

  // ── 3. Instalar ──────────────────────────────────────────────────────────
  const identidade = `${b.publisher}-${b.name}-${b.version}`;
  await page.getByTestId(`extension-install-${identidade}`).click();
  // Quando há confirmação (troca/reinstalação), ela aparece; numa instalação nova, não.
  const confirmar = page.getByTestId(`extension-install-confirm-${identidade}`);
  if (await confirmar.isVisible().catch(() => false)) await confirmar.click();

  // O id da instalação é UUID, então ele vem do banco — a tela o usa nos data-testid.
  const instalacaoId = await esperarInstalacao(b.publisher, b.name);

  await page.getByRole("tab", { name: "Installed" }).click();

  const instalada = page.getByTestId(`extension-installed-${instalacaoId}`);
  await expect(instalada).toBeVisible({ timeout: 30_000 });
  // A irmã rola até o cartão antes de mexer nos controles dele: a lista cresce com o número de
  // extensões, e um clique em elemento fora da viewport falha por motivo que não é o do teste.
  await instalada.scrollIntoViewIfNeeded();
  // A lista de portas também aparece DEPOIS de instalada, no cartão de gestão.
  await expect(instalada).toContainText("Conversations");
  await expect(instalada).toContainText("Pipeline");

  await page.getByTestId(`extension-enabled-${instalacaoId}`).click();
  await expect(page.getByTestId(`extension-enabled-${instalacaoId}`)).toHaveAttribute(
    "data-state",
    "checked",
  );
  await page.getByTestId(`extension-save-${instalacaoId}`).click();
  await expect(page.getByText("Configuration saved.", { exact: true })).toBeVisible();
  await page.screenshot({ path: `${EVIDENCE}/2-instalada-e-ativa.png`, fullPage: true });

  await page.goto("/app/crm");
  const cardHub = page.getByTestId(`extension-contribution-${instalacaoId}-falar-com-quem-espera`);
  await expect(cardHub).toBeVisible({ timeout: 30_000 });
  await expect(cardHub).toContainText("Falar com quem está esperando");
  await cardHub.click();
  await page.waitForURL(/\/app\/extensions\//, { timeout: 30_000 });
  // A irmã confirma o guia montado antes de usar os botões dele — sem isso, o clique pode cair
  // num guia ainda carregando e falhar por motivo que não é o do teste.
  await expect(page.getByTestId("extension-guide")).toBeVisible({ timeout: 30_000 });
  const urlDoGuia = page.url();
  await page.screenshot({ path: `${EVIDENCE}/3-guia-aberto.png`, fullPage: true });

  await page.getByTestId("extension-open-falar-com-quem-espera").click();
  // A PROVA: vai para Conversas, não para Tarefas.
  await page.waitForURL(/\/app\/inbox/, { timeout: 30_000 });
  await page.screenshot({ path: `${EVIDENCE}/4-abriu-conversas.png`, fullPage: true });

  await page.goto(urlDoGuia);
  await expect(page.getByTestId("extension-guide")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("extension-open-mover-o-que-parou").click();
  await page.waitForURL(/\/app\/kanban/, { timeout: 30_000 });
  await page.screenshot({ path: `${EVIDENCE}/5-abriu-o-funil.png`, fullPage: true });
});
