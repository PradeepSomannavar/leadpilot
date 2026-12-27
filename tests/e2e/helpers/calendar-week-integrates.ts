import { expect, type Page } from "@playwright/test";

import {
  requireOpeningMonthWithAvailability,
  ensureAvailableDayInMonth,
  goToDashboardMonth,
  monthFromKey,
} from "./calendar-month-with-slot";

const DAYS_BY_WEEK = 7;

export const HYDRATION_MARKER = "__reactFiber$";

export async function waitForHydratedGrid(page: Page, ceiling = 25_000): Promise<void> {
  const columns = page.locator('[data-testid^="coluna-dia-"]');
  await expect(
    columns.first(),
    "a grade não desenhou dia nenhum — a tela da agenda não chegou a montar",
  ).toBeAttached({ timeout: 25_000 });

  await expect
    .poll(
      () =>
        page
          .getByTestId("periodo-seguinte")
          .evaluate(
            (el, brand) => Object.keys(el).some((k) => k.startsWith(brand)),
            HYDRATION_MARKER,
          )
          .catch(() => false),
      {
        timeout: ceiling,
        message:
          "a grade não hidratou: o botão de período continua sendo o desenho do " +
          "servidor, sem o React por trás. Ler ou clicar aqui mede o HTML inicial, " +
          "não o produto (veja `MARCA_DE_HIDRATACAO` se o React mudou de versão).",
      },
    )
    .toBe(true);
}

export async function goToNextWeek(page: Page): Promise<string[]> {
  await waitForHydratedGrid(page);
  const before = await renderedDays(page);

  const weekOfBrowser = await sundayOfClock(page);
  const suspicion =
    (before[0] ?? "") === weekOfBrowser
      ? "a tela pintou a semana do próprio navegador → suspeite da hidratação (a leitura " +
        "ou o clique chegaram antes de o React assumir)"
      : "a tela pintou uma semana que NÃO é a do relógio do navegador → suspeite do fuso: " +
        "a pintura veio de um relógio e a comparação, de outro (ver #1350)";

  await page.getByTestId("periodo-seguinte").click();

  await expect
    .poll(async () => (await renderedDays(page))[0] ?? "", {
      timeout: 20_000,
      message:
        "a grade não trocou de semana depois do clique em `periodo-seguinte` " +
        `(lido antes do clique: ${before[0] ?? "—"}; domingo pelo relógio do navegador: ` +
        `${weekOfBrowser}; ${suspicion})`,
    })
    .not.toBe(before[0] ?? "");

  const after = await renderedDays(page);
  expect(
    after.length,
    "a semana desenhada não tem sete dias — o recorte da grade mudou de forma",
  ).toBe(DAYS_BY_WEEK);
  return after;
}

export async function goToAppointmentWeek(page: Page, instanteISO: string): Promise<string> {
  const day = await page.evaluate((iso) => {
    const d = new Date(iso);
    const dd = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${dd(d.getMonth() + 1)}-${dd(d.getDate())}`;
  }, instanteISO);

  await waitForHydratedGrid(page);

  for (let jump = 0; jump < 4; jump++) {
    if ((await renderedDays(page)).includes(day)) return day;
    await goToNextWeek(page);
  }
  expect(
    await renderedDays(page),
    `a grade não chegou à semana de ${day} em quatro saltos — o compromisso está ` +
      "fora da janela que a tela sabe desenhar",
  ).toContain(day);
  return day;
}

async function sundayOfClock(page: Page): Promise<string> {
  return page.evaluate(() => {
    const d = new Date();
    d.setDate(d.getDate() - d.getDay());
    const dd = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${dd(d.getMonth() + 1)}-${dd(d.getDate())}`;
  });
}

export async function renderedDays(page: Page): Promise<string[]> {
  return (
    await page
      .locator('[data-testid^="coluna-dia-"]')
      .evaluateAll((els) =>
        els.map((el) => el.getAttribute("data-testid")!.replace("coluna-dia-", "")),
      )
  ).sort();
}

export async function chooseRenderedDay(page: Page, days: readonly string[]): Promise<string> {
  await requireOpeningMonthWithAvailability(page);
  expect(
    days.length,
    "a semana desenhada veio vazia — sem ela não há como escolher um dia que a grade mostre",
  ).toBeGreaterThan(0);

  const target = monthFromKey([...days].sort()[0]!);
  await goToDashboardMonth(page, target);

  const candidates = await ensureAvailableDayInMonth(
    page,
    (key) => days.includes(key),
    `nenhum dia da semana desenhada (${days.join(", ")}) tem vaga no mês de ${target} — ` +
      "o alvo e a grade deixariam de falar do mesmo período",
  );

  const chosen = candidates.sort()[0]!;
  await page.getByTestId(`dia-${chosen}`).click();
  return chosen;
}

async function daysCheios(
  page: Page,
  options: { teto?: number; meses?: number } = {},
): Promise<string[]> {
  await requireOpeningMonthWithAvailability(page);
  const today = await page.evaluate(() => {
    const d = new Date();
    const dd = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${dd(d.getMonth() + 1)}-${dd(d.getDate())}`;
  });

  return ensureAvailableDayInMonth(
    page,
    (key) => key > today,
    "nenhum dia FUTURO com vaga em nenhum dos meses percorridos — sem um dia com a " +
      "jornada inteira, a contagem de horários volta a depender da hora em que a suíte roda " +
      "(veja `agenda-painel-abre-no-mes-com-vaga.test.tsx`)",
    options,
  );
}

function requireDay(cheios: readonly string[], which: string): string {
  const day = which === "primeiro" ? cheios[0] : cheios[cheios.length - 1];
  expect(
    day,
    "nenhum dia FUTURO disponível — sem um dia com a jornada inteira, a contagem de " +
      "horários volta a depender da hora em que a suíte roda",
  ).toBeTruthy();
  return day!;
}

export async function chooseFirstFullDay(
  page: Page,
  options: { teto?: number; meses?: number } = {},
): Promise<string> {
  const day = requireDay(await daysCheios(page, options), "primeiro");
  await page.getByTestId(`dia-${day}`).click();
  return day;
}

export async function chooseLastFullDay(
  page: Page,
  options: { teto?: number; meses?: number } = {},
): Promise<string> {
  const day = requireDay(await daysCheios(page, options), "ultimo");
  await page.getByTestId(`dia-${day}`).click();
  return day;
}
