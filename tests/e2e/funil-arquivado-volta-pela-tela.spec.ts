import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test, type Locator, type Page } from "./helpers/test";
import { createClient } from "@supabase/supabase-js";

import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
const EVIDENCIA =
  process.env.E2E_EVIDENCIA_ARQUIVO ??
  path.join(process.cwd(), "evidence/funil-arquivado-volta");

interface Creds {
  password: string;
  org_id: string;
  users: Record<string, { id: string; email: string; role: string }>;
}

const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

let creds: Creds;
const SUFIXO = `${Date.now()}`.slice(-7);
const PREFIXO = "Arquivo E2E";

/** Arquivado no seed — é ele que a gaveta tem de mostrar e devolver. */
const VOLTA = `${PREFIXO} ${SUFIXO} de volta`;
/** Vivo o tempo todo: o controle POSITIVO do seletor de destino. */
const VIVO = `${PREFIXO} ${SUFIXO} em uso`;
/** Nasce vivo, é arquivado pela tela e excluído de vez da gaveta. */
const DESCARTAVEL = `${PREFIXO} ${SUFIXO} descartavel`;
/** Arquivado e intocado: o que o `agent` não pode enxergar. */
const INVISIVEL = `${PREFIXO} ${SUFIXO} invisivel`;

/** nome do funil → id, preenchido pelo seed. A tela não expõe id ao usuário. */
const ids = new Map<string, string>();

function idDe(nome: string): string {
  const id = ids.get(nome);
  if (!id) throw new Error(`fixture «${nome}» não foi semeada`);
  return id;
}

async function login(page: Page, email: string, senha: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(senha);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app/, { timeout: 60_000 });
}

const sidebar = (page: Page) => page.getByRole("navigation", { name: "Main navigation" });

async function irParaFunis(page: Page): Promise<void> {
  await sidebar(page).getByRole("link", { name: "Pipelines", exact: true }).click();
  await page.waitForURL(/\/app\/kanban/);
  await expect(page.getByRole("heading", { name: "Pipelines", level: 1 })).toBeVisible();
}

/** A linha do funil VIVO, pelo nome — o mesmo locator de `pipelines-gestao`. */
function linhaViva(page: Page, nome: string): Locator {
  return page.locator('li[data-testid^="funil-"]').filter({ hasText: nome });
}

async function captura(page: Page, nome: string): Promise<void> {
  fs.mkdirSync(EVIDENCIA, { recursive: true });
  await page.screenshot({ path: path.join(EVIDENCIA, `${nome}.png`), fullPage: true });
}

async function aparecerDeVerdade(alvo: Locator, contexto: string): Promise<void> {
  await alvo.scrollIntoViewIfNeeded();
  const m = await alvo.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return {
      largura: r.width,
      altura: r.height,
      visibilidade: s.visibility,
      viewport: document.documentElement.clientWidth,
      direita: r.right,
    };
  });
  fs.mkdirSync(EVIDENCIA, { recursive: true });
  fs.writeFileSync(
    path.join(EVIDENCIA, `medidas-${contexto.replace(/\W+/g, "-")}.json`),
    JSON.stringify(m, null, 2),
  );
  expect(m.altura, `${contexto}: altura ZERO — presente no DOM e invisível na tela`).toBeGreaterThan(
    0,
  );
  expect(m.largura, `${contexto}: largura ZERO`).toBeGreaterThan(0);
  expect(m.visibilidade, `${contexto}: visibility computado`).toBe("visible");
  expect(m.direita, `${contexto}: desenhado fora da janela`).toBeLessThanOrEqual(m.viewport + 1);
}

/** Os nomes que o seletor de destino da importação oferece AGORA. */
async function destinosOferecidos(page: Page): Promise<string[]> {
  await page.getByTestId("abrir-importar-leads").click();
  const dialogo = page.getByRole("dialog", { name: "Import leads from a spreadsheet" });
  await expect(dialogo).toBeVisible();
  await dialogo.getByLabel("Destination pipeline").click();
  const opcoes = page.getByRole("option");
  await expect(opcoes.first()).toBeVisible();
  const nomes = await opcoes.allInnerTexts();
  await page.keyboard.press("Escape");
  await expect(page.locator('[role="listbox"]')).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("dialog", { name: "Import leads from a spreadsheet", includeHidden: true }),
  ).toHaveCount(0);
  return nomes.map((n) => n.trim());
}

async function semear(nome: string, sufixoDoSlug: string, arquivado: boolean): Promise<void> {
  const { data, error } = await admin
    .from("crm_pipelines")
    .insert({
      organization_id: creds.org_id,
      name: nome,
      slug: `arq-e2e-${sufixoDoSlug}-${SUFIXO}`,
      is_archived: arquivado,
    })
    .select("id")
    .single();
  if (error) throw new Error(`fixture «${nome}»: ${error.message}`);
  ids.set(nome, (data as { id: string }).id);
}

async function limparFixtures(): Promise<void> {
  const { data } = await admin
    .from("crm_pipelines")
    .select("id")
    .eq("organization_id", creds.org_id)
    .like("name", `${PREFIXO} %`);
  const alvos = ((data ?? []) as { id: string }[]).map((p) => p.id);
  if (alvos.length === 0) return;
  // Na ordem das FKs: atividade → negócio → etapa → funil. As fixtures nascem
  // sem nada disso, mas uma rodada interrompida no meio pode ter deixado.
  await admin.from("crm_lead_activities").delete().in("pipeline_id", alvos);
  await admin.from("crm_leads").delete().in("pipeline_id", alvos);
  await admin.from("crm_stages").delete().in("pipeline_id", alvos);
  await admin.from("crm_pipelines").delete().in("id", alvos);
}

test.describe.configure({ timeout: 240_000 });

test.beforeAll(async () => {
  if (!fs.existsSync(CREDS_PATH)) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
  }
  creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  if (!creds.users?.manager || !creds.users?.agent) {
    // Arquivo de uma versão antiga do seed: reescreve em vez de morrer num
    // `undefined` três linhas adiante, que não diz o que fazer.
    execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
    creds = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
  }
  await limparFixtures();

  await semear(VIVO, "vivo", false);
  await semear(DESCARTAVEL, "desc", false);
  await semear(VOLTA, "volta", true);
  await semear(INVISIVEL, "invis", true);
});

test.afterAll(async () => {
  await limparFixtures();
});

test("a gaveta nasce fechada, mostra o arquivado que não vaza para os vivos, e o devolve à lista", async ({
  page,
}) => {
  await login(page, creds.users.manager!.email, creds.password);
  await irParaFunis(page);

  await expect(linhaViva(page, VOLTA)).toHaveCount(0);
  // Controle positivo: o funil VIVO está lá. Sem ele, o zero acima também
  // passaria com a lista inteira vazia — isto é, com a tela quebrada.
  await expect(linhaViva(page, VIVO)).toBeVisible();

  const destinos = await destinosOferecidos(page);
  expect(destinos, "o seletor não abriu — a asserção seguinte seria vácuo").not.toHaveLength(0);
  expect(destinos, "funil arquivado oferecido como destino de importação").not.toContain(VOLTA);
  expect(destinos, "o seletor precisa oferecer os vivos — senão o teste acima mede nada").toContain(
    VIVO,
  );

  const abrir = page.getByTestId("arquivados-abrir");
  await expect(abrir).toBeVisible();
  await aparecerDeVerdade(abrir, "botao da gaveta fechada");
  // `aria-expanded` é a verdade acessível do estado: sem ele, leitor de tela
  // anuncia um botão que não diz se abre ou fecha.
  await expect(abrir).toHaveAttribute("aria-expanded", "false");
  // Fechada de verdade = o conteúdo não está no DOM, não "está e é invisível".
  await expect(page.getByTestId("arquivados-explicacao")).toHaveCount(0);
  await expect(page.getByTestId(`arquivado-${idDe(VOLTA)}`)).toHaveCount(0);
  await expect(abrir).toContainText(/Funis arquivados \(\s*[1-9]\d*\s*\)/);
  await captura(page, "01-gaveta-fechada");

  // ── 4. ABRIR MOSTRA O FUNIL ARQUIVADO ──────────────────────────────────────
  await abrir.click();
  await expect(abrir).toHaveAttribute("aria-expanded", "true");
  const linhaArquivada = page.getByTestId(`arquivado-${idDe(VOLTA)}`);
  await expect(linhaArquivada).toBeVisible();
  await aparecerDeVerdade(linhaArquivada, "linha do funil arquivado");
  await expect(linhaArquivada).toContainText(VOLTA);
  // A explicação é o que impede a gaveta de ser um depósito mudo: ela diz que o
  // arquivado não recebe negócio e quais são as duas saídas.
  await expect(page.getByTestId("arquivados-explicacao")).toBeVisible();
  await captura(page, "02-gaveta-aberta");

  // ── 5. TIRAR DO ARQUIVO DEVOLVE O FUNIL À LISTA ────────────────────────────
  await page.getByTestId(`desarquivar-${idDe(VOLTA)}`).click();
  // Some da gaveta na mesma resposta: se continuasse aqui, o clique seguinte
  // pediria ao servidor algo que já não é verdade.
  await expect(page.getByTestId(`arquivado-${idDe(VOLTA)}`)).toHaveCount(0);
  const devolvido = page.getByTestId(`funil-${idDe(VOLTA)}`);
  await expect(devolvido).toBeVisible();
  await aparecerDeVerdade(devolvido, "funil devolvido a lista viva");
  await captura(page, "03-devolvido");

  await page.reload();
  await expect(page.getByTestId(`funil-${idDe(VOLTA)}`)).toBeVisible();
  // E ele volta a ser destino válido: desarquivar que não devolve o funil aos
  // seletores devolveria pela metade.
  expect(
    await destinosOferecidos(page),
    "funil tirado do arquivo tem de voltar a ser destino de importação",
  ).toContain(VOLTA);
});

test("arquivar pela tela cai na gaveta na mesma hora, e de lá o funil se exclui de vez", async ({
  page,
}) => {
  await login(page, creds.users.manager!.email, creds.password);
  await irParaFunis(page);

  const alvo = idDe(DESCARTAVEL);
  await expect(linhaViva(page, DESCARTAVEL)).toBeVisible();

  // ── 1. ARQUIVAR ────────────────────────────────────────────────────────────
  await page.getByTestId(`arquivar-${alvo}`).click();
  await expect(page.getByTestId(`arquivar-painel-${alvo}`)).toBeVisible();
  await page.getByTestId(`arquivar-confirmar-${alvo}`).click();
  await expect(linhaViva(page, DESCARTAVEL)).toHaveCount(0);

  const abrir = page.getByTestId("arquivados-abrir");
  // Arquivar NÃO escancara a gaveta na cara de quem acabou de arquivar.
  await expect(abrir).toHaveAttribute("aria-expanded", "false");
  await abrir.click();
  const linhaArquivada = page.getByTestId(`arquivado-${alvo}`);
  await expect(linhaArquivada).toBeVisible();
  await aparecerDeVerdade(linhaArquivada, "recem-arquivado na gaveta");
  await captura(page, "04-recem-arquivado-na-gaveta");

  // ── 3. EXCLUIR DE VEZ PERGUNTA ANTES ───────────────────────────────────────
  await page.getByTestId(`excluir-arquivado-${alvo}`).click();
  const painel = page.getByTestId(`excluir-painel-${alvo}`);
  await expect(painel).toBeVisible();
  // Ação sem volta que não avisa é armadilha: o painel tem de dizer o que
  // acontece, não só oferecer um botão vermelho.
  await expect(painel).toContainText(/não tem volta/i);
  await captura(page, "05-confirmar-exclusao");

  await page.getByTestId(`excluir-confirmar-${alvo}`).click();
  await expect(page.getByTestId(`arquivado-${alvo}`)).toHaveCount(0);
  // Nem volta para os vivos pelo caminho oposto — "sumiu da gaveta" sozinho
  // também seria verdade se a exclusão apenas o desarquivasse.
  await expect(linhaViva(page, DESCARTAVEL)).toHaveCount(0);

  const { data } = await admin.from("crm_pipelines").select("id").eq("id", alvo).maybeSingle();
  expect(data, "o funil continua no banco — a tela mentiu sobre a exclusão").toBeNull();
});

test("quem não gerencia não vê a gaveta nem o nome do funil arquivado", async ({ page }) => {
  await login(page, creds.users.agent!.email, creds.password);
  await irParaFunis(page);

  // Controle positivo PRIMEIRO: a tela carregou e o `agent` vê os funis vivos.
  // Sem isto, os três zeros abaixo passariam numa página em branco.
  await expect(linhaViva(page, VIVO)).toBeVisible();

  await expect(page.getByTestId("arquivados")).toHaveCount(0);
  await expect(page.getByTestId("arquivados-abrir")).toHaveCount(0);
  await expect(page.getByTestId(`arquivado-${idDe(INVISIVEL)}`)).toHaveCount(0);
  await expect(page.getByText(INVISIVEL, { exact: true })).toHaveCount(0);
  await captura(page, "06-agent-sem-gaveta");
});
