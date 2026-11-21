import { expect, type Page } from "@playwright/test";

/** O teto que o repo usa para uma resposta da consulta de horários. */
const ESPERA_DA_CONSULTA = 20_000;

/** Quantos meses o helper percorre antes de declarar que não há vaga. */
const MESES_PERCORRIDOS = 2;

const dois = (n: number) => String(n).padStart(2, "0");

/** `"2026-10-30"` → `"2026-10"`. */
export function mesDaChave(chave: string): string {
  return chave.slice(0, 7);
}

export function mesDoGrid(primeiroDiaDoGrid: string): string {
  const d = new Date(`${primeiroDiaDoGrid}T00:00:00Z`);
  for (let passo = 0; passo < 7 && d.getUTCDate() !== 1; passo++) {
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return `${d.getUTCFullYear()}-${dois(d.getUTCMonth() + 1)}`;
}

/** Meses inteiros de `de` até `para`: positivo avança, negativo volta. */
export function distanciaEmMeses(de: string, para: string): number {
  const [anoDe, mesDe] = de.split("-").map(Number) as [number, number];
  const [anoPara, mesPara] = para.split("-").map(Number) as [number, number];
  return anoPara * 12 + mesPara - (anoDe * 12 + mesDe);
}

/** O mês seguinte a `"2026-12"` é `"2027-01"` — aritmética, não Date. */
export function mesSeguinte(mes: string): string {
  const [ano, numero] = mes.split("-").map(Number) as [number, number];
  return numero === 12 ? `${ano + 1}-01` : `${ano}-${dois(numero + 1)}`;
}

/** Todas as chaves de dia que o calendário desenha, em ordem. */
async function chavesDoCalendario(page: Page): Promise<string[]> {
  const chaves = await page
    .locator('[data-testid^="dia-"]')
    .evaluateAll((els) => els.map((el) => el.getAttribute("data-testid")!.slice("dia-".length)));
  return chaves.sort();
}

/** O mês que o painel está mostrando AGORA, lido da grade dele. */
export async function mesVisivelNoPainel(page: Page): Promise<string> {
  const chaves = await chavesDoCalendario(page);
  expect(
    chaves.length,
    "o mini-calendário não desenhou dia nenhum — o painel de marcação não chegou a montar",
  ).toBeGreaterThanOrEqual(28);
  return mesDoGrid(chaves[0]!);
}

export async function diasComVagaNoMes(page: Page): Promise<string[]> {
  const mes = await mesVisivelNoPainel(page);
  const acesos = await page
    .locator('[data-testid^="dia-"][data-disponivel="true"]')
    .evaluateAll((els) => els.map((el) => el.getAttribute("data-testid")!.slice("dia-".length)));
  return acesos.filter((chave) => mesDaChave(chave) === mes).sort();
}

export async function exigirMesDeAberturaComVaga(page: Page): Promise<void> {
  await expect
    .poll(() => diasComVagaNoMes(page), {
      timeout: ESPERA_DA_CONSULTA,
      message:
        "o painel abriu num mês sem nenhum dia com vaga. A regra de `PainelDeMarcacao.tsx` " +
        '("A ABERTURA NÃO CAI NUM MÊS QUE ACABOU") manda passar ao mês seguinte quando o mês ' +
        "de abertura não tem horário publicado e a jornada existe — inclusive depois de trocar " +
        "de tipo (#3771). Se o seed publica jornada, isto é defeito de PRODUTO, não do teste.",
    })
    .not.toEqual([]);
}

export async function irParaOMesDoPainel(page: Page, alvo: string): Promise<void> {
  for (let passo = 0; passo < 12; passo++) {
    const visivel = await mesVisivelNoPainel(page);
    const distancia = distanciaEmMeses(visivel, alvo);
    if (distancia === 0) return;
    const botao = distancia > 0 ? "mes-seguinte" : "mes-anterior";
    await page.getByTestId(botao).click();
    await expect
      .poll(() => mesVisivelNoPainel(page), {
        timeout: ESPERA_DA_CONSULTA,
        message:
          `o calendário não saiu de ${visivel} depois do clique em \`${botao}\` ` +
          `(alvo: ${alvo}) — o botão de mês não moveu a tela`,
      })
      .not.toBe(visivel);
  }
  expect(
    await mesVisivelNoPainel(page),
    `o calendário não chegou a ${alvo} em doze passos — o alvo está fora da janela que a tela desenha`,
  ).toBe(alvo);
}

async function servemNoMesEmTela(
  page: Page,
  aceita: (dia: string) => boolean,
  teto: number,
): Promise<string[]> {
  try {
    await expect
      .poll(async () => (await diasComVagaNoMes(page)).filter(aceita), {
        timeout: teto,
        intervals: [50, 100, 250, 500, 1_000],
      })
      .not.toEqual([]);
  } catch {
    return [];
  }
  return (await diasComVagaNoMes(page)).filter(aceita).sort();
}

export async function garantirDiaComVagaNoMes(
  page: Page,
  aceita: (dia: string) => boolean,
  porque: string,
  opcoes: { teto?: number; meses?: number } = {},
): Promise<string[]> {
  const teto = opcoes.teto ?? ESPERA_DA_CONSULTA;
  const meses = opcoes.meses ?? MESES_PERCORRIDOS;

  for (let salto = 0; salto <= meses; salto++) {
    const servem = await servemNoMesEmTela(page, aceita, teto);
    if (servem.length > 0) return servem;
    if (salto === meses) break;
    await irParaOMesDoPainel(page, mesSeguinte(await mesVisivelNoPainel(page)));
  }

  throw new Error(
    `${porque}\n\n` +
      `O calendário foi percorrido por ${meses + 1} mês(es) e nenhum dia serviu. ` +
      `Se o mês em tela está apagado, o problema é a jornada publicada pelo seed ` +
      `(\`scripts/seed-e2e-agenda.ts\`), não a data: a medição do motor está no ` +
      `cabeçalho de \`agenda-mes-com-vaga.ts\`.`,
  );
}
