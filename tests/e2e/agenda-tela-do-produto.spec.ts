import { esperarARevelacaoNasCargas, expect, test, type Page } from "./helpers/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";
import { partsInTimeZone } from "../../lib/agenda/fuso";

const wait = 60_000;
const FUSODAORG = "America/Sao_Paulo";
test.describe.configure({ mode: "serial", timeout: 180_000 });

test.describe("the Agenda as the product owner uses it", () => {
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(240_000);
    page = await browser.newPage();
    esperarARevelacaoNasCargas(page);
    await loginComoAdmin(page, lerCreds());
  });

  test.afterAll(async () => {
    await page.close();
  });

  test("I get to the Calendar by CLICKING on the menu, not typing the URL", async () => {
    await page.goto("/app");
    const item = page.getByRole("link", { name: "Calendar", exact: true }).first();
    await expect(item).toBeVisible({ timeout: wait });
    await item.click();

    await expect(page).toHaveURL(/\/app\/agenda/, { timeout: wait });
    await expect(page.getByTestId("tela-agenda")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Appointments", exact: true })).toBeVisible();
  });

  test("the people on the team are REAL — the filter is no longer invisible", async () => {
    await page.goto("/app/agenda");
    await expect(page.getByTestId("tela-agenda")).toBeVisible({ timeout: wait });

    const filter = page.getByTestId("filtro-de-pessoas");
    const avatares = page.locator('[data-testid^="avatar-pessoa-"]');

    await expect(filter).toBeVisible({ timeout: wait });
    const quantas = await avatares.count();
    expect(quantas, "o filtro apareceu mas sem avatares").toBeGreaterThan(1);

    const trails = await avatares.evaluateAll((els) =>
      els.map((e) => (e as HTMLElement).dataset.trilha),
    );
    expect(trails.every((t) => t && Number(t) >= 1 && Number(t) <= 8)).toBe(true);

    const porperson = await avatares.evaluateAll((els) =>
      els.map((e) => ({
        pessoa: (e as HTMLElement).dataset.testid?.replace("avatar-pessoa-", "") ?? "",
        trilha: (e as HTMLElement).dataset.trilha ?? "",
      })),
    );
    const trailOf = new Map<string, string>();
    const colisoes: string[] = [];
    for (const { pessoa: person, trilha: trail } of porperson) {
      for (const [other, t] of trailOf) {
        if (other !== person && t === trail) colisoes.push(`${other} e ${person} → trilha ${t}`);
      }
      trailOf.set(person, trail);
    }
    expect(
      trailOf.size,
      "o filtro tem menos de duas pessoas distintas — o teste de colisão mede o vazio",
    ).toBeGreaterThan(1);
    expect(
      [...new Set(colisoes)],
      "duas pessoas DIFERENTES ganharam a mesma trilha de cor — na grade elas viram " +
        "uma só, e quem olha não distingue de quem é o compromisso",
    ).toEqual([]);
  });

  test("the history is ON THE PRODUCT SCREEN, with the four tabs", async () => {
    const hist = page.getByTestId("historico-da-agenda");
    await expect(hist).toBeVisible({ timeout: wait });
    for (const tab of ["proximos", "aguardando", "passados", "cancelados"]) {
      await expect(page.getByTestId(`aba-${tab}`)).toBeVisible();
    }
  });

  test("the screen declares where what it shows came from — and never lies", async () => {
    const source = await page.getByTestId("tela-agenda").getAttribute("data-fonte");
    expect(source, "a tela precisa declarar sua fonte no DOM").not.toBeNull();
    expect(
      source,
      `data-fonte="${source}" não é fonte real — a tela do cliente lê o banco, ` +
        "e qualquer outro valor aqui significa que ela voltou a inventar",
    ).toMatch(/^api(-sem-dado)?$/);

    if (source === "api-sem-dado") {
      await expect(page.getByText("Marina Alves")).toHaveCount(0);
      await expect(page.getByText("Pedro Lima")).toHaveCount(0);
    }
  });

  test("the three visions draw, and the ruler of now exists — IN THE PRODUCT", async () => {
    await expect(page.getByTestId("grade-da-agenda")).toBeVisible({ timeout: wait });

    const alternador = page.getByTestId("alternador-de-visao");
    for (const view of ["Day", "Month", "Week"]) {
      await alternador.getByRole("button", { name: view, exact: true }).click();
      await expect(
        page.getByTestId("grade-da-agenda"),
        `a grade sumiu ao trocar para "${view}"`,
      ).toBeVisible({ timeout: wait });
      await expect(
        alternador.getByRole("button", { name: view, exact: true }),
        `"${view}" foi clicado e não ficou marcado como a visão atual`,
      ).toHaveAttribute("aria-pressed", "true");
    }

    const now = new Date();
    const parede = partsInTimeZone(now, FUSODAORG);
    const minutesSinceTop = (parede.hora - 7) * 60 + parede.minuto;
    const insideOfRange = minutesSinceTop >= 0 && minutesSinceTop <= (21 - 7 + 1) * 60;
    const hourRead = `${parede.hora}h${String(parede.minuto).padStart(2, "0")} em ${FUSODAORG}`;
    const rule = page.getByTestId("regua-do-agora");
    if (insideOfRange) {
      await expect(rule, `dentro da faixa desenhada (${hourRead}) e sem régua do agora`).toBeVisible();
    } else {
      await expect(rule, `fora da faixa (${hourRead}) e a régua apareceu mesmo assim`).toHaveCount(0);
    }
  });

  test("the filter per person truly ISOLATES — by clicking on the product", async () => {
    const filter = page.getByTestId("filtro-de-pessoas");
    await expect(filter).toBeVisible({ timeout: wait });

    const cards = () => page.getByTestId("grade-da-agenda").getByRole("button", { name: /\d{2}:\d{2} às \d{2}:\d{2}/ });
    const all = await cards().count();

    const first = filter.getByRole("button").first();
    await first.click();
    const isoside = await cards().count();
    expect(
      isoside,
      "isolar uma pessoa não pode mostrar MAIS do que a agenda inteira",
    ).toBeLessThanOrEqual(all);
    await expect(first, "cliquei na pessoa e ela não ficou marcada").toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await page.getByTestId("botao-todos").click();
    await expect
      .poll(() => cards().count(), { message: "\"Todos\" não desfez o isolamento" })
      .toBe(all);
  });

  test("visual evidence of the product screen", async () => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto("/app/agenda");
    await expect(page.getByTestId("tela-agenda")).toBeVisible({ timeout: wait });
    await page.screenshot({ path: "evidence/calendario/tela-do-produto-claro.png", fullPage: true });

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByTestId("tela-agenda")).toBeVisible();
    await page.screenshot({ path: "evidence/calendario/tela-do-produto-celular.png", fullPage: true });

    const estouro = await page.evaluate(
      () => document.body.scrollWidth - document.documentElement.clientWidth,
    );
    const culpados = await page.evaluate(() => {
      const limit = document.documentElement.clientWidth;
      const out: string[] = [];
      document.querySelectorAll("*").forEach((el) => {
        const b = el.getBoundingClientRect();
        if (b.right > limit + 1 && b.width > 0) {
          const e = el as HTMLElement;
          const id = e.getAttribute("data-testid");
          out.push(
            `${e.tagName.toLowerCase()}${id ? `[${id}]` : ""} right=${Math.round(b.right)} w=${Math.round(b.width)} cls=${String(e.className).slice(0, 60)}`,
          );
        }
      });
      return out.slice(0, 5);
    });
    expect(
      estouro,
      `a tela do produto estourou a largura no celular. Quem passa da borda:\n${culpados.join("\n") || "  (nenhum elemento individual — veja margem/transform)"}`,
    ).toBeLessThanOrEqual(0);
  });
});
