import { expect, type Page } from "@playwright/test";

const WAIT_OF_QUERY = 20_000;

const MONTHS_PERCORRIDOS = 2;

const two = (n: number) => String(n).padStart(2, "0");

export function monthFromKey(key: string): string {
  return key.slice(0, 7);
}

export function gridMonth(firstDayOfGrid: string): string {
  const d = new Date(`${firstDayOfGrid}T00:00:00Z`);
  for (let step = 0; step < 7 && d.getUTCDate() !== 1; step++) {
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}`;
}

export function monthsBetween(of: string, to: string): number {
  const [yearOf, monthOf] = of.split("-").map(Number) as [number, number];
  const [yearTo, monthTo] = to.split("-").map(Number) as [number, number];
  return yearTo * 12 + monthTo - (yearOf * 12 + monthOf);
}

export function nextMonth(month: string): string {
  const [year, number] = month.split("-").map(Number) as [number, number];
  return number === 12 ? `${year + 1}-01` : `${year}-${two(number + 1)}`;
}

async function keysOfCalendar(page: Page): Promise<string[]> {
  const keys = await page
    .locator('[data-testid^="dia-"]')
    .evaluateAll((els) => els.map((el) => el.getAttribute("data-testid")!.slice("dia-".length)));
  return keys.sort();
}

export async function visibleDashboardMonth(page: Page): Promise<string> {
  const keys = await keysOfCalendar(page);
  expect(
    keys.length,
    "o mini-calendário não desenhou dia nenhum — o painel de marcação não chegou a montar",
  ).toBeGreaterThanOrEqual(28);
  return gridMonth(keys[0]!);
}

export async function availableDaysInMonth(page: Page): Promise<string[]> {
  const month = await visibleDashboardMonth(page);
  const acesos = await page
    .locator('[data-testid^="dia-"][data-disponivel="true"]')
    .evaluateAll((els) => els.map((el) => el.getAttribute("data-testid")!.slice("dia-".length)));
  return acesos.filter((key) => monthFromKey(key) === month).sort();
}

export async function requireOpeningMonthWithAvailability(page: Page): Promise<void> {
  await expect
    .poll(() => availableDaysInMonth(page), {
      timeout: WAIT_OF_QUERY,
      message:
        "o painel abriu num mês sem nenhum dia com vaga. A regra de `PainelDeMarcacao.tsx` " +
        '("A ABERTURA NÃO CAI NUM MÊS QUE ACABOU") manda passar ao mês seguinte quando o mês ' +
        "de abertura não tem horário publicado e a jornada existe — inclusive depois de trocar " +
        "de tipo (#3771). Se o seed publica jornada, isto é defeito de PRODUTO, não do teste.",
    })
    .not.toEqual([]);
}

export async function goToDashboardMonth(page: Page, target: string): Promise<void> {
  for (let step = 0; step < 12; step++) {
    const visible = await visibleDashboardMonth(page);
    const distancia = monthsBetween(visible, target);
    if (distancia === 0) return;
    const button = distancia > 0 ? "mes-seguinte" : "mes-anterior";
    await page.getByTestId(button).click();
    await expect
      .poll(() => visibleDashboardMonth(page), {
        timeout: WAIT_OF_QUERY,
        message:
          `o calendário não saiu de ${visible} depois do clique em \`${button}\` ` +
          `(alvo: ${target}) — o botão de mês não moveu a tela`,
      })
      .not.toBe(visible);
  }
  expect(
    await visibleDashboardMonth(page),
    `o calendário não chegou a ${target} em doze passos — o alvo está fora da janela que a tela desenha`,
  ).toBe(target);
}

async function serveInMonthInScreen(
  page: Page,
  accept: (day: string) => boolean,
  ceiling: number,
): Promise<string[]> {
  try {
    await expect
      .poll(async () => (await availableDaysInMonth(page)).filter(accept), {
        timeout: ceiling,
        intervals: [50, 100, 250, 500, 1_000],
      })
      .not.toEqual([]);
  } catch {
    return [];
  }
  return (await availableDaysInMonth(page)).filter(accept).sort();
}

export async function ensureAvailableDayInMonth(
  page: Page,
  accept: (day: string) => boolean,
  why: string,
  options: { teto?: number; meses?: number } = {},
): Promise<string[]> {
  const ceiling = options.teto ?? WAIT_OF_QUERY;
  const months = options.meses ?? MONTHS_PERCORRIDOS;

  for (let jump = 0; jump <= months; jump++) {
    const serve = await serveInMonthInScreen(page, accept, ceiling);
    if (serve.length > 0) return serve;
    if (jump === months) break;
    await goToDashboardMonth(page, nextMonth(await visibleDashboardMonth(page)));
  }

  throw new Error(
    `${why}\n\n` +
      `O calendário foi percorrido por ${months + 1} mês(es) e nenhum dia serviu. ` +
      `Se o mês em tela está apagado, o problema é a jornada publicada pelo seed ` +
      `(\`scripts/seed-e2e-agenda.ts\`), não a data: a medição do motor está no ` +
      `cabeçalho de \`agenda-mes-com-vaga.ts\`.`,
  );
}
