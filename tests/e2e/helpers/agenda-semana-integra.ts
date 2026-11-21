import { expect, type Page } from "@playwright/test";

import {
  exigirMesDeAberturaComVaga,
  garantirDiaComVagaNoMes,
  irParaOMesDoPainel,
  mesDaChave,
} from "./agenda-mes-com-vaga";

/** O passo da visão "semana" — o botão avança sete dias por clique. */
const DIAS_POR_SEMANA = 7;

export const MARCA_DE_HIDRATACAO = "__reactFiber$";

export async function aguardarGradeHidratada(page: Page, teto = 25_000): Promise<void> {
  const colunas = page.locator('[data-testid^="coluna-dia-"]');
  await expect(
    colunas.first(),
    "a grade não desenhou dia nenhum — a tela da agenda não chegou a montar",
  ).toBeAttached({ timeout: 25_000 });

  await expect
    .poll(
      () =>
        page
          .getByTestId("periodo-seguinte")
          .evaluate(
            (el, marca) => Object.keys(el).some((k) => k.startsWith(marca)),
            MARCA_DE_HIDRATACAO,
          )
          .catch(() => false),
      {
        timeout: teto,
        message:
          "a grade não hidratou: o botão de período continua sendo o desenho do " +
          "servidor, sem o React por trás. Ler ou clicar aqui mede o HTML inicial, " +
          "não o produto (veja `MARCA_DE_HIDRATACAO` se o React mudou de versão).",
      },
    )
    .toBe(true);
}

export async function irParaASemanaSeguinte(page: Page): Promise<string[]> {
  await aguardarGradeHidratada(page);
  const antes = await diasDesenhados(page);

  const semanaDoNavegador = await domingoDoRelogio(page);
  const suspeita =
    (antes[0] ?? "") === semanaDoNavegador
      ? "a tela pintou a semana do próprio navegador → suspeite da hidratação (a leitura " +
        "ou o clique chegaram antes de o React assumir)"
      : "a tela pintou uma semana que NÃO é a do relógio do navegador → suspeite do fuso: " +
        "a pintura veio de um relógio e a comparação, de outro (ver #1350)";

  await page.getByTestId("periodo-seguinte").click();

  await expect
    .poll(async () => (await diasDesenhados(page))[0] ?? "", {
      timeout: 20_000,
      message:
        "a grade não trocou de semana depois do clique em `periodo-seguinte` " +
        `(lido antes do clique: ${antes[0] ?? "—"}; domingo pelo relógio do navegador: ` +
        `${semanaDoNavegador}; ${suspeita})`,
    })
    .not.toBe(antes[0] ?? "");

  const depois = await diasDesenhados(page);
  expect(
    depois.length,
    "a semana desenhada não tem sete dias — o recorte da grade mudou de forma",
  ).toBe(DIAS_POR_SEMANA);
  return depois;
}

export async function irParaASemanaDoCompromisso(page: Page, instanteISO: string): Promise<string> {
  const dia = await page.evaluate((iso) => {
    const d = new Date(iso);
    const dd = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${dd(d.getMonth() + 1)}-${dd(d.getDate())}`;
  }, instanteISO);

  await aguardarGradeHidratada(page);

  for (let salto = 0; salto < 4; salto++) {
    if ((await diasDesenhados(page)).includes(dia)) return dia;
    await irParaASemanaSeguinte(page);
  }
  expect(
    await diasDesenhados(page),
    `a grade não chegou à semana de ${dia} em quatro saltos — o compromisso está ` +
      "fora da janela que a tela sabe desenhar",
  ).toContain(dia);
  return dia;
}

/** O mesmo, calculado DENTRO do navegador — que pode estar em outro fuso. */
async function domingoDoRelogio(page: Page): Promise<string> {
  return page.evaluate(() => {
    const d = new Date();
    d.setDate(d.getDate() - d.getDay());
    const dd = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${dd(d.getMonth() + 1)}-${dd(d.getDate())}`;
  });
}

/** Os dias que a grade desenha AGORA, lidos da própria tela. */
export async function diasDesenhados(page: Page): Promise<string[]> {
  return (
    await page
      .locator('[data-testid^="coluna-dia-"]')
      .evaluateAll((els) =>
        els.map((el) => el.getAttribute("data-testid")!.replace("coluna-dia-", "")),
      )
  ).sort();
}

export async function escolherDiaDesenhado(page: Page, dias: readonly string[]): Promise<string> {
  await exigirMesDeAberturaComVaga(page);
  expect(
    dias.length,
    "a semana desenhada veio vazia — sem ela não há como escolher um dia que a grade mostre",
  ).toBeGreaterThan(0);

  const alvo = mesDaChave([...dias].sort()[0]!);
  await irParaOMesDoPainel(page, alvo);

  const candidatos = await garantirDiaComVagaNoMes(
    page,
    (chave) => dias.includes(chave),
    `nenhum dia da semana desenhada (${dias.join(", ")}) tem vaga no mês de ${alvo} — ` +
      "o alvo e a grade deixariam de falar do mesmo período",
  );

  const escolhido = candidatos.sort()[0]!;
  await page.getByTestId(`dia-${escolhido}`).click();
  return escolhido;
}

async function diasCheios(
  page: Page,
  opcoes: { teto?: number; meses?: number } = {},
): Promise<string[]> {
  await exigirMesDeAberturaComVaga(page);
  const hoje = await page.evaluate(() => {
    const d = new Date();
    const dd = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${dd(d.getMonth() + 1)}-${dd(d.getDate())}`;
  });

  return garantirDiaComVagaNoMes(
    page,
    (chave) => chave > hoje,
    "nenhum dia FUTURO com vaga em nenhum dos meses percorridos — sem um dia com a " +
      "jornada inteira, a contagem de horários volta a depender da hora em que a suíte roda " +
      "(veja `agenda-painel-abre-no-mes-com-vaga.test.tsx`)",
    opcoes,
  );
}

function exigirDia(cheios: readonly string[], qual: string): string {
  const dia = qual === "primeiro" ? cheios[0] : cheios[cheios.length - 1];
  expect(
    dia,
    "nenhum dia FUTURO disponível — sem um dia com a jornada inteira, a contagem de " +
      "horários volta a depender da hora em que a suíte roda",
  ).toBeTruthy();
  return dia!;
}

export async function escolherPrimeiroDiaCheio(
  page: Page,
  opcoes: { teto?: number; meses?: number } = {},
): Promise<string> {
  const dia = exigirDia(await diasCheios(page, opcoes), "primeiro");
  await page.getByTestId(`dia-${dia}`).click();
  return dia;
}

export async function escolherUltimoDiaCheio(
  page: Page,
  opcoes: { teto?: number; meses?: number } = {},
): Promise<string> {
  const dia = exigirDia(await diasCheios(page, opcoes), "ultimo");
  await page.getByTestId(`dia-${dia}`).click();
  return dia;
}
