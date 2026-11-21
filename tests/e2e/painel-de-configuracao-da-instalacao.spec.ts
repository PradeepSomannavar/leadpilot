import * as os from "node:os";
import * as path from "node:path";

import { esperarARevelacaoNasCargas, expect, test } from "./helpers/test";

import { lerCreds, loginComoAdmin, loginComoDono } from "./helpers/login-admin";
import { afirmarDonoDoServidor } from "./utils/precondicao";

const CHAVE_DE_TESTE = "re_teste_do_painel_9f3a2b";

test.describe("Painel de configuração da instalação", () => {
  test.beforeAll(async () => {
    await afirmarDonoDoServidor(lerCreds().users.dono!.email);
  });

  test.describe("como dono do servidor", () => {
    const sessaoDoDono = path.join(os.tmpdir(), `e2e-sessao-dono-${process.pid}.json`);
    test.use({ storageState: sessaoDoDono });

    test.beforeAll(async ({ browser }, testInfo) => {
      test.setTimeout(90_000);
      const contexto = await browser.newContext({
        baseURL: testInfo.project.use.baseURL,
        storageState: undefined,
      });
      contexto.on("page", esperarARevelacaoNasCargas);
      const page = await contexto.newPage();
      await loginComoDono(page, lerCreds());
      await contexto.storageState({ path: sessaoDoDono });
      await contexto.close();
    });

    test("a porta do modo administrador é achável sem digitar URL", async ({ page }) => {
      await page.goto("/app");
      await page.waitForURL(/\/app\//);
      await page.getByRole("button", { name: /menu do usuário/i }).click();

      const porta = page.getByTestId("porta-modo-administrador");
      await expect(porta, "a porta do modo administrador não aparece no menu").toBeVisible();
      // O rótulo tem de ANUNCIAR o que é. "Gerenciar organizações" era o defeito.
      await expect(porta).toContainText(/modo administrador/i);
      await expect(porta).toContainText(/configurar este servidor/i);

      await porta.click();
      await expect(page).toHaveURL(/\/admin/);
    });

    test("a tela diz o que falta em vez de fingir que está pronto", async ({ page }) => {
      await page.goto("/admin/configuracao");

      await expect(
        page.getByRole("heading", { name: /configuração da instalação/i }),
      ).toBeVisible();

      // O grupo de e-mail vem PRIMEIRO: é o que falta em toda instalação nova.
      const primeiroGrupo = page.getByRole("heading", { level: 2 }).first();
      await expect(primeiroGrupo).toHaveText(/e-mail/i);

      await expect(
        page.locator("#config-RESEND_API_KEY"),
        "a chave do serviço externo voltou a aparecer em Credenciais — ela mora em E-mail",
      ).toHaveCount(0);

      const ponteiro = page.getByTestId("ponteiro-email");
      await expect(
        ponteiro,
        "sem o ponteiro, quem procura a chave aqui conclui que ela sumiu",
      ).toBeVisible();
      await ponteiro.click();
      await expect(page).toHaveURL(/\/admin\/email/);
      await expect(
        page.locator("#config-RESEND_API_KEY"),
        "o caminho levou a uma tela que não tem a chave — o ponteiro estaria mentindo",
      ).toBeVisible();
    });

    test("configurar pela tela vale na hora, e o segredo não volta ao navegador", async ({
      page,
    }) => {
      // Na tela de E-MAIL desde o DEC-009 — mesmo campo, mesma ação de servidor,
      // mesma linha do banco; o que mudou foi o lugar.
      await page.goto("/admin/email");

      const campo = page.locator("#config-RESEND_API_KEY");
      await campo.fill(CHAVE_DE_TESTE);
      await page.getByTestId("salvar-RESEND_API_KEY").click();

      // A confirmação é em português de gente, não "operação concluída".
      await expect(page.getByText(/já está valendo/i)).toBeVisible({ timeout: 15_000 });

      // Depois de salvar, a origem passa a dizer que foi definido AQUI.
      await expect(
        page.getByText(/definido aqui nesta tela/i).first(),
        "a tela não passou a declarar a nova origem do valor",
      ).toBeVisible();

      // Os 4 últimos identificam a chave sem revelá-la.
      await expect(page.getByText(new RegExp(`••••${CHAVE_DE_TESTE.slice(-4)}`))).toBeVisible();

      const html = await page.content();
      expect(
        html.includes(CHAVE_DE_TESTE),
        "o segredo inteiro apareceu no HTML da página — ele nunca deve voltar ao navegador",
      ).toBe(false);
    });

    test("o que não dá para editar não oferece campo — mostra o motivo", async ({ page }) => {
      await page.goto("/admin/configuracao");

      // Chave de partida: aparece (a pessoa precisa saber que existe), mas sem
      // campo de texto. Campo que aceita e ignora é pior que campo ausente.
      await expect(page.getByText(/endereço do banco de dados/i)).toBeVisible();
      await expect(
        page.locator("#config-NEXT_PUBLIC_SUPABASE_URL"),
        "chave de partida não pode ter campo editável",
      ).toHaveCount(0);

      // E o porquê está a um clique, em português.
      await page
        .getByRole("button", { name: /necessária para o sistema ligar/i })
        .first()
        .click();
      await expect(page.getByText(/trancar a chave dentro do cofre/i)).toBeVisible();
    });

    test("voltar ao padrão devolve a palavra ao arquivo de instalação", async ({ page }) => {
      await page.goto("/admin/email");

      const voltar = page.getByTestId("voltar-RESEND_API_KEY");
      await expect(voltar, "sem valor definido na tela não há o que reverter").toBeVisible();
      await voltar.click();

      await expect(
        page.locator("#config-RESEND_API_KEY"),
        "a tela não recarregou depois de voltar ao padrão",
      ).toBeVisible({ timeout: 15_000 });
      await expect(
        page.getByText(/definido aqui nesta tela/i),
        "a origem continuou dizendo que o valor foi definido na tela",
      ).toHaveCount(0, { timeout: 15_000 });
    });

    for (const tela of ["/admin/configuracao", "/admin/email"]) {
      test(`a tela é usável em ${tela}: sem rolagem lateral, sem botão fora da vista`, async ({
        page,
      }) => {
        await page.goto(tela);
        await page.setViewportSize({ width: 390, height: 844 }); // celular comum

        // Medido por ferramenta, nunca a olho: a olho tudo parece bem.
        const rolagemLateral = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(rolagemLateral, "a tela força rolagem horizontal no celular").toBeLessThanOrEqual(1);

        // Todo botão precisa caber na largura da tela e ter alvo de toque decente.
        const problemas = await page.evaluate(() => {
          const ruins: string[] = [];
          for (const b of Array.from(document.querySelectorAll("button, a[href]"))) {
            const r = b.getBoundingClientRect();
            if (r.width === 0 && r.height === 0) continue; // fora do fluxo, não conta
            if (r.right > window.innerWidth + 1)
              ruins.push(`fora da vista: ${b.textContent?.trim()}`);
            if (r.height > 0 && r.height < 24) ruins.push(`alvo pequeno: ${b.textContent?.trim()}`);
          }
          return ruins;
        });
        expect(problemas, `controles com problema de layout: ${problemas.join(" | ")}`).toEqual([]);
      });
    }
  });

  test("administrador de ORGANIZAÇÃO não vê a porta — e nem entra digitando a URL", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const creds = lerCreds();
    await loginComoAdmin(page, creds);

    await page.getByRole("button", { name: /menu do usuário/i }).click();
    await expect(
      page.getByTestId("porta-modo-administrador"),
      "a porta do modo administrador VAZOU para um admin de organização",
    ).toHaveCount(0);

    // E a segunda barreira: digitar a URL também não entra.
    await page.goto("/admin/configuracao");
    await expect(page).not.toHaveURL(/\/admin\/configuracao/);
  });
});
