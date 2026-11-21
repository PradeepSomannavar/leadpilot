import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { test, expect, type Page } from "./helpers/test";

import { zoomAte } from "./utils/canvas-do-fluxo";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");
// evidence/ é versionado; e2e-artifacts/ está no .gitignore e evidência citada
// que não entra no repo é evidência que ninguém consegue conferir depois.
const ARTIFACTS_DIR = path.join(process.cwd(), "evidence", "followup-vivo");
fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });

/** A janela que o operador configura na tela. `MAX` é o teto que o motor cola hoje. */
const MIN_MINUTOS = 10;
const MAX_MINUTOS = 360; // 6h
const ORIENTACAO =
  "O lead pediu retorno ainda hoje, em cerca de meia hora. Volte rápido, dentro do menor prazo possível.";

interface Creds {
  password: string;
  users: Record<string, { email: string }>;
}

function loadCreds(): Creds {
  const needsSeed = (): boolean => {
    if (!fs.existsSync(CREDS_PATH)) return true;
    const c = JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
    return !c.users?.manager;
  };
  if (needsSeed()) {
    execFileSync("npx", ["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
  }
  return JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as Creds;
}

const creds = loadCreds();

async function login(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app\//);
}

async function connectHandles(page: Page, sourceNodeId: string, targetNodeId: string): Promise<void> {
  const TENTATIVAS = 4;
  const source = page.locator(`.react-flow__node[data-id="${sourceNodeId}"] .react-flow__handle.source`);
  const target = page.locator(`.react-flow__node[data-id="${targetNodeId}"] .react-flow__handle.target`);
  const antes = await page.locator(".react-flow__edge").count();

  for (let tentativa = 1; tentativa <= TENTATIVAS; tentativa++) {
    const sBox = await source.boundingBox();
    const tBox = await target.boundingBox();
    if (!sBox || !tBox) throw new Error(`handle não encontrado: ${sourceNodeId} -> ${targetNodeId}`);
    await page.mouse.move(sBox.x + sBox.width / 2, sBox.y + sBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(sBox.x + sBox.width / 2 + 5, sBox.y + sBox.height / 2 + 5, { steps: 3 });
    await page.mouse.move(tBox.x + tBox.width / 2, tBox.y + tBox.height / 2, { steps: 12 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    if ((await page.locator(".react-flow__edge").count()) > antes) return;
  }
  throw new Error(
    `a aresta ${sourceNodeId} -> ${targetNodeId} não nasceu em ${TENTATIVAS} tentativas — ` +
      `isto não é lentidão, é o gesto não estar chegando ao React Flow`,
  );
}

const PRAZO_SOB_CARGA = 60_000;

test.describe("nó de espera — o modo Adaptativo tem de decidir de verdade", () => {
  // Canvas grande: com 4 nós o fitView chega ao maxZoom e joga handles pra fora
  // do viewport, o que quebra os arrastes de conexão.
  test.use({ viewport: { width: 1600, height: 900 } });
  test.setTimeout(300_000);

  test("a espera configurada como Adaptativa não pode agendar o máximo", async ({ page }) => {
    const stamp = Date.now();
    const flowName = `E2E Tempo Adaptativo ${stamp}`;
    const contactName = `Cliente Tempo Adaptativo ${stamp}`;

    await login(page, creds.users.manager!.email);

    // ─── 1. o fluxo, criado pela tela ────────────────────────────────────
    await page.goto("/app/ai/followups");
    await page.getByRole("button", { name: "New flow" }).click();
    const dialog = page.getByRole("dialog");
    const campoNome = dialog.getByLabel("Name");
    await expect(campoNome).toBeFocused({ timeout: PRAZO_SOB_CARGA });
    await campoNome.fill(flowName);
    await expect(campoNome).toHaveValue(flowName);
    await dialog.getByRole("button", { name: "Create flow" }).click();
    await expect(dialog).not.toBeVisible({ timeout: PRAZO_SOB_CARGA });

    await page.locator("li", { hasText: flowName }).getByRole("link").click();
    await page.waitForURL(/\/app\/ai\/followups\/[0-9a-f-]+$/);
    const flowId = page.url().split("/").pop()!;
    await expect(page.locator(".react-flow")).toBeVisible({ timeout: PRAZO_SOB_CARGA });

    // ─── 2. gatilho → espera → mensagem → fim, montado no canvas ─────────
    await page.getByTestId("palette-add-trigger").click();
    await page.getByTestId("palette-add-wait").click();
    await page.getByTestId("palette-add-action").click();
    await page.getByTestId("palette-add-end").click();

    await zoomAte(page, 0.85);

    const triggerId = await page.locator('.react-flow__node[data-id^="trigger-"]').getAttribute("data-id");
    const waitId = await page.locator('.react-flow__node[data-id^="wait-"]').getAttribute("data-id");
    const actionId = await page.locator('.react-flow__node[data-id^="action-"]').getAttribute("data-id");
    const endId = await page.locator('.react-flow__node[data-id^="end-"]').getAttribute("data-id");
    if (!triggerId || !waitId || !actionId || !endId) throw new Error("node ids ausentes");

    await connectHandles(page, triggerId, waitId);
    await connectHandles(page, waitId, actionId);
    await connectHandles(page, actionId, endId);
    await expect(page.locator(".react-flow__edge")).toHaveCount(3, { timeout: PRAZO_SOB_CARGA });

    // ─── 3. A PROMESSA: o operador escolhe Adaptativo e orienta a IA ─────
    await page.locator(`.react-flow__node[data-id="${waitId}"]`).click();
    const painel = page.getByTestId("node-config-panel");
    await expect(painel).toBeVisible({ timeout: PRAZO_SOB_CARGA });

    await painel.locator("#wait-mode").click();
    await page.getByRole("option", { name: "The AI picks the time" }).click();

    await painel.locator("#wait-min").fill(String(MIN_MINUTOS));
    await painel.locator("#wait-max").fill(String(MAX_MINUTOS));
    await painel.locator("#wait-guidance").fill(ORIENTACAO);

    // A tela agora promete: "espero entre 10 min e 6h, e a IA decide com base nisto".
    await expect(painel.locator("#wait-min")).toHaveValue(String(MIN_MINUTOS));
    await expect(painel.locator("#wait-max")).toHaveValue(String(MAX_MINUTOS));
    await expect(painel.locator("#wait-guidance")).toHaveValue(ORIENTACAO);
    await page.screenshot({
      path: path.join(ARTIFACTS_DIR, "tempo-adaptativo-01-a-promessa-da-tela.png"),
      fullPage: true,
    });

    // A ação do agente precisa de conteúdo para o fluxo publicar.
    await page.locator(`.react-flow__node[data-id="${actionId}"]`).click();
    await page.getByTestId("node-config-panel").locator("#action-prompt-hint").fill(
      "Retome a conversa com o lead de forma breve e cordial.",
    );

    // ─── 4. salvar + publicar, pelos botões ──────────────────────────────
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByTestId("dirty-indicator")).toHaveCount(0, { timeout: PRAZO_SOB_CARGA });
    await page.getByTestId("publish-button").click();
    // O selo do fluxo passa a "Ativo" (FlowStatusBadge) e a barra confirma
    // "Fluxo publicado." — não existe rótulo "Publicado" em lugar nenhum.
    await expect(page.getByText("Flow published.")).toBeVisible({ timeout: PRAZO_SOB_CARGA });
    await expect(page.getByText("Active", { exact: true }).first()).toBeVisible({ timeout: PRAZO_SOB_CARGA });

    // ─── 5. um contato entra no fluxo (sem tela própria: via API) ────────
    const contactRes = await page.request.post("/api/v1/contacts", { data: { display_name: contactName } });
    expect(contactRes.ok(), `criar contato: ${contactRes.status()}`).toBe(true);
    const { data: contato } = (await contactRes.json()) as { data: { contact: { id: string } } };

    const enrollRes = await page.request.post("/api/v1/ai/followups/enrollments", {
      data: { pointer_id: flowId, contact_id: contato.contact.id },
    });
    expect(enrollRes.ok(), `matricular: ${enrollRes.status()} ${await enrollRes.text()}`).toBe(true);
    const { data: matricula } = (await enrollRes.json()) as { data: { id: string } };

    // ─── 6. o worker roda: sai do gatilho e ENTRA no nó de espera ────────
    // Dois ticks: o 1º avança trigger→wait, o 2º é o que arma o relógio da espera.
    const marcoZero = Date.now();
    for (let i = 0; i < 2; i++) {
      const tick = await page.request.post("/api/v1/cron/followup-flow-worker", {
        headers: { authorization: `Bearer ${process.env.INTERNAL_SECRET ?? "e2e-placeholder-nao-e-segredo"}` },
      });
      expect(tick.ok(), `tick ${i + 1} do worker: ${tick.status()} ${await tick.text()}`).toBe(true);
    }

    // ─── 7. A CONSEQUÊNCIA, lida na tela da Fila ─────────────────────────
    await page.goto("/app/ai/followups");
    await page.getByRole("tab", { name: "Queue" }).click();
    await page.getByLabel("Search contact").fill(contactName);
    const linha = page.locator('[data-testid="queue-row"]', { hasText: contactName });
    await expect(linha).toBeVisible({ timeout: PRAZO_SOB_CARGA });
    await page.screenshot({
      path: path.join(ARTIFACTS_DIR, "tempo-adaptativo-02-o-que-o-motor-agendou.png"),
      fullPage: true,
    });

    // O número da asserção vem da MESMA rota que alimenta a tabela acima — o
    // print e a medição falam do mesmo dado, não de dois caminhos diferentes.
    const filaRes = await page.request.get(`/api/v1/ai/followups/queue?pointer_id=${flowId}`);
    expect(filaRes.ok(), `ler fila: ${filaRes.status()}`).toBe(true);
    const { data: fila } = (await filaRes.json()) as {
      data: Array<{ id: string; next_fire_at: string | null; node_or_reason: string }>;
    };
    const minha = fila.find((r) => r.id === matricula.id);
    expect(minha, "o enrollment recém-criado não apareceu na fila").toBeTruthy();
    expect(minha!.next_fire_at, "enrollment sem próximo disparo — a espera nem foi armada").toBeTruthy();

    const atrasoMinutos = (Date.parse(minha!.next_fire_at!) - marcoZero) / 60_000;

    expect(
      minha!.node_or_reason,
      `O enrollment deveria estar parado no GATILHO pedindo o plano de tempo, e está em ` +
        `"${minha!.node_or_reason}". Se já avançou para o nó de espera antes de existir plano, ` +
        `o modo Adaptativo voltou a ser "fixo no máximo".`,
    ).toMatch(/^trigger/);

    expect(
      atrasoMinutos,
      `A tela prometeu espera ADAPTATIVA entre ${MIN_MINUTOS} e ${MAX_MINUTOS} min, com a orientação ` +
        `"${ORIENTACAO}". O motor agendou para daqui a ${atrasoMinutos.toFixed(1)} min. ` +
        `Colar no teto (${MAX_MINUTOS}) é o comportamento de 'fixo no máximo' — a orientação não muda nada, ` +
        `e o usuário não tem como perceber. Ver lib/followup/node-handlers.ts (case "wait").`,
    ).toBeLessThan(MAX_MINUTOS);

    // Higiene: não deixar enrollment vivo na fila real da org de teste.
    await page.request.post(`/api/v1/ai/followups/enrollments/${matricula.id}/cancel`, { data: {} });
    await page.request.post(`/api/v1/ai/followup-flows/${flowId}/disable`, { data: {} });
  });
});
