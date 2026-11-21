import { esperarARevelacaoNasCargas, expect, test, type Page } from "./helpers/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";

const ESPERA = 60_000;
test.describe.configure({ mode: "serial", timeout: 180_000 });

test.describe("conectar a agenda do Google", () => {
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

  test("sem chave do Google, a Agenda abre e explica o que falta", async () => {
    await page.goto("/app/agenda");

    await expect(page.getByTestId("tela-agenda")).toBeVisible({ timeout: ESPERA });
    await expect(page.getByRole("heading", { name: "Appointments", exact: true })).toBeVisible();

    // 2. O BOTÃO NÃO APARECE — e não é "aparece desabilitado". Desabilitado
    //    diria "você não pode"; o certo é "esta instalação ainda não tem".
    await expect(page.getByTestId("conectar-google")).toHaveCount(0);

    // 3. E NO LUGAR DELE há explicação, com três propriedades que importam:
    const explicacao = page.getByTestId("google-nao-configurado");
    await expect(explicacao).toBeVisible();
    //    (a) não culpa quem está lendo
    await expect(explicacao).toContainText(/não é nada que você tenha feito/i);
    //    (b) diz QUEM resolve
    await expect(explicacao).toContainText(/quem instalou/i);
    //    (c) diz o que continua funcionando — senão a pessoa acha que a agenda quebrou
    await expect(explicacao).toContainText(/funciona normalmente/i);

    const corpo = await explicacao.innerText();
    const semOBloco = corpo.replace((await page.getByTestId("o-que-falta").innerText().catch(() => "")) || "\u0000", "");
    expect(semOBloco, `código cru na frase: ${semOBloco}`).not.toMatch(/[a-z]+_[a-z]+_[a-z]+/);
  });

  test.skip("conectar a agenda do Google pela tela e ver a faixa mudar", async () => {
    // Continua bloqueada, e NÃO pela frente 2: o botão existe agora. Falta uma
    // conta Google de teste com consentimento pré-aprovado — por isso ESTE CASO
    // é `test.skip`, e não a spec que fica sem existir: ela roda no CI pelo
    // caso 1. (Este comentário dizia "esta spec fica em FORA_DO_CI" — o gêmeo
    // literal da frase corrigida no cabeçalho, 77 linhas acima, e que passou
    // batido porque o conserto foi por instância. `grep -n 'FORA_DO_CI'` neste
    // arquivo fecha a classe.)
  });
});
