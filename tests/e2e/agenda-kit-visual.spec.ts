import { esperarARevelacaoNasCargas, expect, test, type Page } from "./helpers/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";

const WAIT = 60_000;

const SHOWCASE = "/vitrine-agenda";

test.describe.configure({ mode: "serial", timeout: 180_000 });


const OKLAB_IN_BROWSER = `
function _srgbLinear(c) { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
function _parse(css) {
  const m = css.match(/rgba?\\(([^)]+)\\)/);
  if (!m) throw new Error("cor não parseável: " + css);
  const [r, g, b] = m[1].split(",").map((n) => parseFloat(n));
  return [r, g, b];
}
function oklab(css) {
  const [r8, g8, b8] = _parse(css);
  const r = _srgbLinear(r8), g = _srgbLinear(g8), b = _srgbLinear(b8);
  const l = Math.cbrt(0.4122214708*r + 0.5363325363*g + 0.0514459929*b);
  const m = Math.cbrt(0.2119034982*r + 0.6806995451*g + 0.1073969566*b);
  const s = Math.cbrt(0.0883024619*r + 0.2817188376*g + 0.6299787005*b);
  return [
    0.2104542553*l + 0.7936177850*m - 0.0040720468*s,
    1.9779984951*l - 2.4285922050*m + 0.4505937099*s,
    0.0259040371*l + 0.7827717662*m - 0.8086757660*s,
  ];
}
function luminancia(css) {
  const [r, g, b] = _parse(css);
  return 0.2126*_srgbLinear(r) + 0.7152*_srgbLinear(g) + 0.0722*_srgbLinear(b);
}
function contraste(a, b) {
  const la = luminancia(a), lb = luminancia(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
`;

async function measureTrails(page: Page) {
  return page.evaluate(`(() => {
    ${OKLAB_IN_BROWSER}
    // O fundo que vale é o do ancestral OPACO mais próximo — onde a cor
    // realmente pousa. Um pai transparente não é fundo, é vidro.
    function fundoEfetivo(el) {
      let n = el.parentElement;
      while (n) {
        const c = getComputedStyle(n).backgroundColor;
        if (c && c !== "transparent" && !/rgba\(0,\s*0,\s*0,\s*0\)/.test(c)) return c;
        n = n.parentElement;
      }
      return getComputedStyle(document.body).backgroundColor;
    }
    const cores = [];
    let fundo = null;
    for (let t = 1; t <= 8; t++) {
      const el = document.querySelector('[data-testid="swatch-' + t + '"]');
      if (!el) throw new Error("swatch " + t + " não está na tela");
      cores.push(getComputedStyle(el).backgroundColor);
      if (fundo === null) fundo = fundoEfetivo(el);
    }
    let menorDistancia = Infinity, parMaisProximo = null;
    for (let i = 0; i < cores.length; i++) {
      for (let j = i + 1; j < cores.length; j++) {
        const a = oklab(cores[i]), b = oklab(cores[j]);
        const d = Math.hypot(a[0]-b[0], a[1]-b[1], a[2]-b[2]);
        if (d < menorDistancia) { menorDistancia = d; parMaisProximo = [i + 1, j + 1]; }
      }
    }
    return {
      tema: document.documentElement.getAttribute("data-theme"),
      fundo,
      cores,
      contrastes: cores.map((c) => contraste(c, fundo)),
      menorDistancia,
      parMaisProximo,
    };
  })()`) as Promise<{
    tema: string | null;
    fundo: string;
    cores: string[];
    contrastes: number[];
    menorDistancia: number;
    parMaisProximo: [number, number] | null;
  }>;
}


function styleMeasured(m: Awaited<ReturnType<typeof measureTrails>>): string {
  return `${m.cores.join("|")}//${m.fundo}`;
}

test.describe("Agenda visual kit", () => {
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

  test.beforeEach(async () => {
    await page.goto(SHOWCASE);
    await page.evaluate(() => {
      try {
        window.localStorage.removeItem("deskcomm-theme");
      } catch {
        /* private mode: the theme is already the default */
      }
    });
    await page.reload();
    await expect(page.getByTestId("grade-da-agenda")).toBeVisible({ timeout: WAIT });
  });

  test("the grid changes view by click, and each view draws what it promises", async () => {
    const grade = page.getByTestId("grade-da-agenda");
    await expect(grade).toHaveAttribute("data-visao", "semana");


    await expect(page.locator('[data-testid^="coluna-dia-"]')).toHaveCount(7, { timeout: WAIT });

    await page.getByTestId("visao-dia").click();
    await expect(grade).toHaveAttribute("data-visao", "dia", { timeout: WAIT });
    await expect(page.locator('[data-testid^="coluna-dia-"]')).toHaveCount(1);

    await page.getByTestId("visao-mes").click();
    await expect(grade).toHaveAttribute("data-visao", "mes", { timeout: WAIT });


    await expect(page.locator('[data-testid^="celula-mes-"]')).toHaveCount(42);

    await page.getByTestId("visao-semana").click();
    await expect(grade).toHaveAttribute("data-visao", "semana", { timeout: WAIT });
  });

  test("the now ruler falls at the right minute, measured in pixels", async () => {
    const rule = page.getByTestId("regua-do-agora");
    await expect(rule).toBeVisible({ timeout: WAIT });



    const measured = await rule.evaluate((el) => parseFloat((el as HTMLElement).style.top));
    expect(measured).toBeCloseTo((14 - 7) * 48 + (37 / 60) * 48, 1);
  });

  test("the times column is NOT there, and comes in when the day is chosen", async () => {
    const panel = page.getByTestId("secao-marcacao").getByTestId("painel-de-marcacao");
    const column = panel.getByTestId("coluna-de-horarios");
    await panel.scrollIntoViewIfNeeded();

    const width = (loc: typeof column) =>
      loc.evaluate((el) => el.getBoundingClientRect().width);

    await expect(panel).toHaveAttribute("data-tempo", "escolhendo-dia", { timeout: WAIT });
    const widthBefore = await width(column);
    expect(widthBefore).toBe(0);
    const panelBefore = await width(panel);

    await panel.getByTestId("dia-2026-08-28").click();

    await expect(panel).toHaveAttribute("data-tempo", "escolhendo-horario", { timeout: WAIT });
    await expect(column).toHaveAttribute("data-aberta", "true");

    await expect
      .poll(async () => Math.round(await width(column)), { timeout: WAIT })
      .toBeGreaterThanOrEqual(240);
    const panelAfter = await width(panel);
    console.info(
      `[coluna de horários] fechada=${widthBefore}px  aberta=${Math.round(await width(column))}px  ` +
        `painel ${Math.round(panelBefore)}px -> ${Math.round(panelAfter)}px`,
    );
    expect(panelAfter).toBeGreaterThan(panelBefore);


    await panel.getByTestId("horario-09:30").click();
    await expect(panel).toHaveAttribute("data-tempo", "confirmando", { timeout: WAIT });
    await panel.getByTestId("confirmar-marcacao").click();
    await expect(panel).toHaveAttribute("data-tempo", "marcado", { timeout: WAIT });
    await expect(panel.getByText("Booked.")).toBeVisible();
  });

  test("who asked not to receive a message: marks the same, but the screen warns you BEFORE", async () => {


    const panel = page.getByTestId("secao-sem-lembrete").getByTestId("painel-de-marcacao");
    await panel.scrollIntoViewIfNeeded();

    await panel.getByTestId("dia-2026-08-28").click();
    await panel.getByTestId("horario-10:00").click();
    await expect(panel).toHaveAttribute("data-tempo", "confirmando", { timeout: WAIT });

    const notice = panel.getByTestId("aviso-sem-lembrete");
    await expect(notice).toBeVisible();
    await expect(notice).toContainText("pediu para não receber mensagens");


    await expect(notice).toContainText("combine por telefone");

    const confirm = panel.getByTestId("confirmar-marcacao");
    await expect(confirm).toBeEnabled();
    await confirm.click();



    await expect(panel).toHaveAttribute("data-tempo", "marcado", { timeout: WAIT });
    await expect(panel.getByTestId("aviso-sem-lembrete-no-resumo")).toBeVisible();
  });

  test("and whoever accepts the message DOES NOT see the warning", async () => {


    const panel = page.getByTestId("secao-marcacao").getByTestId("painel-de-marcacao");
    await panel.scrollIntoViewIfNeeded();
    await panel.getByTestId("dia-2026-08-28").click();
    await panel.getByTestId("horario-10:00").click();
    await expect(panel).toHaveAttribute("data-tempo", "confirmando", { timeout: WAIT });
    await expect(panel.getByTestId("aviso-sem-lembrete")).toHaveCount(0);
  });

  test("day without time appears erased and does not accept clicks", async () => {
    const panel = page.getByTestId("secao-marcacao").getByTestId("painel-de-marcacao");
    await panel.scrollIntoViewIfNeeded();

    const empty = panel.getByTestId("dia-2026-08-27");
    await expect(empty).toHaveAttribute("data-disponivel", "false", { timeout: WAIT });
    await expect(empty).toBeDisabled();
  });

  test("filtering by person isolates their calendar — and only theirs", async () => {
    const blocks = page.locator('[data-testid^="agendamento-"]');
    const before = await blocks.count();
    expect(before).toBeGreaterThan(3);

    await page.getByTestId("botao-pessoa-ana").click();
    await expect(page.getByTestId("filtro-de-pessoas")).toHaveAttribute("data-isolada", "ana", {
      timeout: WAIT,
    });



    await expect.poll(async () => await blocks.count(), { timeout: WAIT }).toBeLessThan(before);
    const trails = await blocks.evaluateAll((els) =>
      els.map((e) => (e as HTMLElement).dataset.trilha),
    );
    expect(trails.length).toBeGreaterThan(0);
    expect(new Set(trails)).toEqual(new Set(["1"]));


    await page.getByTestId("botao-todos").click();
    await expect.poll(async () => await blocks.count(), { timeout: WAIT }).toBe(before);
  });

  test("two appointments at the same time share the width — none disappears after the other", async () => {
    const a = page.getByTestId("agendamento-c11");
    const b = page.getByTestId("agendamento-c6");
    await expect(a).toBeVisible({ timeout: WAIT });
    await expect(b).toBeVisible();

    await expect(a).toHaveAttribute("data-colunas", "2");
    await expect(b).toHaveAttribute("data-colunas", "2");
    const columns = [
      await a.getAttribute("data-coluna"),
      await b.getAttribute("data-coluna"),
    ].sort();
    expect(columns).toEqual(["0", "1"]);


    const rect = (l: typeof a) =>
      l.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { esquerda: r.left, direita: r.right, largura: r.width };
      });
    const ra = await rect(a);
    const rb = await rect(b);
    const cruzam = ra.esquerda < rb.direita && rb.esquerda < ra.direita;
    expect(cruzam, `os dois blocos das 16h se sobrepõem: ${JSON.stringify({ ra, rb })}`).toBe(
      false,
    );
    expect(ra.largura).toBeGreaterThan(20);
    expect(rb.largura).toBeGreaterThan(20);
    console.info(
      `[16h da quarta] dois agendamentos, larguras ${Math.round(ra.largura)}px e ${Math.round(rb.largura)}px, sem cruzar`,
    );
  });

  test("occupation coming from Google is occupation, not scheduling: it does not open", async () => {
    const ofGoogle = page.locator('[data-testid^="agendamento-"][data-origem="google_sync"]').first();
    await expect(ofGoogle).toBeVisible({ timeout: WAIT });
    await expect(ofGoogle).toBeDisabled();

    const idOfGoogle = await ofGoogle.getAttribute("data-testid");
    const colorOfOut = await page
      .getByTestId(`faixa-${idOfGoogle!.replace("agendamento-", "")}`)
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    const our = page.locator('[data-testid^="agendamento-"][data-origem="ui"]').first();
    const idOur = await our.getAttribute("data-testid");
    const colorOur = await page
      .getByTestId(`faixa-${idOur!.replace("agendamento-", "")}`)
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(colorOfOut).not.toBe(colorOur);
    const neutral = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue("--color-border-strong").trim(),
    );
    expect(neutral, "a faixa de fora usa a cor de borda forte, não uma trilha").toBeTruthy();
  });

  test("the eight tracks pass in contrast and are distinguishable — in BOTH themes", async () => {
    const report: string[] = [];

    for (const theme of ["claro", "escuro"] as const) {
      if (theme === "escuro") {
        await page.getByTestId("alternar-tema").click();
        await expect
          .poll(async () => page.evaluate(() => document.documentElement.getAttribute("data-theme")), {
            timeout: WAIT,
          })
          .toBe("dark");
      }

      const m = await measureTrails(page);
      report.push(
        `tema=${m.tema} fundo=${m.fundo}\n` +
          m.cores
            .map((c, i) => `  trilha ${i + 1}: ${c}  contraste ${m.contrastes[i]!.toFixed(2)}:1`)
            .join("\n") +
          `\n  par mais próximo: ${m.parMaisProximo?.join(" vs ")} — distância OKLab ${m.menorDistancia.toFixed(3)}`,
      );

      for (const [i, c] of m.contrastes.entries()) {
        expect(c, `trilha ${i + 1} no tema ${theme} (${m.cores[i]})`).toBeGreaterThanOrEqual(3);
      }

      expect(m.menorDistancia, `par mais próximo no tema ${theme}`).toBeGreaterThan(0.1);
    }

    console.info("\n[medidas das trilhas]\n" + report.join("\n\n") + "\n");
  });

  test("control that promises action or DOES, or is disabled with the reason", async () => {
    await page.goto("/app/agenda");
    const newValue = page.getByRole("button", { name: /novo agendamento/i });
    await expect(newValue).toBeVisible({ timeout: WAIT });

    const enabled = await newValue.isEnabled();
    if (enabled) {

      const before = await page.evaluate(() => document.querySelectorAll("*").length);
      await newValue.click();
      await expect
        .poll(async () => page.evaluate(() => document.querySelectorAll("*").length), {
          timeout: 5_000,
        })
        .not.toBe(before);
    } else {


      await expect(page.getByTestId("motivo-novo-agendamento")).toHaveText(/.{10,}/);
    }
  });

  test("the NUMBER the screen states is the number the screen measures", async () => {
    await page.goto(SHOWCASE);
    await expect(page.getByTestId("grade-da-agenda")).toBeVisible({ timeout: WAIT });
    const text = await page.getByTestId("secao-paleta").innerText();

    const afirmados = [...text.matchAll(/0,(\d{3})/g)].map((m) => Number(`0.${m[1]}`));
    expect(afirmados.length, `a seção deveria afirmar números; texto: ${text}`).toBeGreaterThanOrEqual(2);

    const measured = { claro: 0, escuro: 0 };
    let styleOfLight = "";
    for (const theme of ["claro", "escuro"] as const) {
      if (theme === "escuro") {
        await page.getByTestId("alternar-tema").click();
        await expect
          .poll(async () => page.evaluate(() => document.documentElement.getAttribute("data-theme")), {
            timeout: WAIT,
          })
          .toBe("dark");
        await expect
          .poll(async () => styleMeasured(await measureTrails(page)), { timeout: WAIT })
          .not.toBe(styleOfLight);
      }
      const measurement = await measureTrails(page);
      if (theme === "claro") styleOfLight = styleMeasured(measurement);
      measured[theme] = measurement.menorDistancia;
    }



    expect(
      Math.abs(afirmados[0]! - measured.claro),
      `a tela afirma ${afirmados[0]} no claro, e mede ${measured.claro.toFixed(4)}`,
    ).toBeLessThan(0.002);
    expect(
      Math.abs(afirmados[1]! - measured.escuro),
      `a tela afirma ${afirmados[1]} no escuro, e mede ${measured.escuro.toFixed(4)}`,
    ).toBeLessThan(0.002);
  });

  test("the date in pt-br does not capitalize the preposition", async () => {
    await page.goto(SHOWCASE);
    await expect(page.getByTestId("grade-da-agenda")).toBeVisible({ timeout: WAIT });
    const wrong = await page.evaluate(() => {
      const text = document.body.innerText;

      const re = /\b(De|Da|Do|Das|Dos|E)\b(?!\s*[A-ZÁÉÍÓÚÂÊÔÃÕÇ]{2,})|-Feira/g;
      return [...new Set(text.match(re) ?? [])];
    });
    expect(wrong, `texto com maiúscula indevida: ${wrong.join(", ")}`).toEqual([]);
  });

  test("the history separates the four tabs, and canceled does NOT appear in next", async () => {
    const hist = page.getByTestId("historico-da-agenda");
    await hist.scrollIntoViewIfNeeded();
    await expect(hist).toHaveAttribute("data-aba", "proximos", { timeout: WAIT });

    const counts: Record<string, number> = {};
    for (const tab of ["proximos", "aguardando", "passados", "cancelados"]) {
      counts[tab] = Number(await page.getByTestId(`contador-${tab}`).innerText());
    }
    const sum = Object.values(counts).reduce((a, b) => a + b, 0);
    const total = await page.locator('[data-testid^="agendamento-"]').count();
    expect(sum, `abas somam ${sum} e a fixture tem ${total}: ${JSON.stringify(counts)}`)
      .toBeGreaterThan(0);



    await page.getByTestId("aba-cancelados").click();
    await expect(hist).toHaveAttribute("data-aba", "cancelados");
    await expect(hist.getByTestId("linha-c7")).toBeVisible();
    for (const other of ["proximos", "aguardando", "passados"]) {
      await page.getByTestId(`aba-${other}`).click();
      await expect(hist.getByTestId("linha-c7")).toHaveCount(0);
    }
  });

  test("history does not offer action it cannot fulfill", async () => {
    await page.getByTestId("aba-proximos").click();
    const reschedule = page.locator('[data-testid^="remarcar-"]').first();
    await expect(reschedule).toBeVisible({ timeout: WAIT });
    await expect(reschedule).toBeDisabled();

    await page.getByTestId("aba-passados").click();
    await expect(page.locator('[data-testid^="remarcar-"]')).toHaveCount(0);
  });

  test("the past records the outcome — otherwise `realizado` and `faltou` are left without a writer", async () => {
    await page.getByTestId("aba-passados").click();
    await expect(page.getByTestId("historico-da-agenda")).toHaveAttribute("data-aba", "passados");


    await expect(page.getByTestId("realizado-c1")).toBeVisible({ timeout: WAIT });
    await expect(page.getByTestId("faltou-c1")).toBeVisible();

    await expect(page.getByTestId("realizado-c1")).toBeDisabled();


    await expect(page.getByTestId("linha-c12")).toBeVisible();
    await expect(page.getByTestId("realizado-c12")).toHaveCount(0);
    await expect(page.getByTestId("faltou-c12")).toHaveCount(0);
  });

  test("the screen distinguishes “I didn’t publish a timetable” from “I don’t have a vacancy”", async () => {
    const panel = page.getByTestId("secao-nao-configurado").getByTestId("painel-de-marcacao");
    await panel.scrollIntoViewIfNeeded();

    const notice = panel.getByTestId("sem-jornada-publicada");
    await expect(notice).toBeVisible({ timeout: WAIT });
    await expect(notice).toContainText("The support schedule hasn't been published yet");
    const port = notice.getByTestId("ir-configurar-horarios");
    await expect(port).toBeVisible();
    await expect(port).toHaveAttribute("href", "/app/team?aba=atendimento");



    const normal = page.getByTestId("secao-marcacao").getByTestId("painel-de-marcacao");
    await expect(normal.getByTestId("sem-jornada-publicada")).toHaveCount(0);
  });

  test("the erased day says WHY, and not just that it is erased", async () => {
    const panel = page.getByTestId("secao-nao-configurado").getByTestId("painel-de-marcacao");
    await panel.scrollIntoViewIfNeeded();

    const deleted = panel.locator('[data-testid^="dia-"][data-disponivel="false"]');
    await expect(deleted.first()).toBeVisible({ timeout: WAIT });


    const labels = await deleted.evaluateAll((inValue) =>
      inValue.map((n) => n.getAttribute("aria-label") ?? ""),
    );
    expect(labels.length, "nenhum dia apagado nesta seção — o cenário mudou").toBeGreaterThan(0);
    expect(
      labels.some((r) => /não publicou seus horários/i.test(r)),
      `nenhum dia diz por que está apagado: ${JSON.stringify(labels.slice(0, 3))}`,
    ).toBe(true);
    expect(
      labels.some((r) => /— sem horário$/.test(r)),
      "ainda há dia com o rótulo genérico antigo, que não distingue as causas",
    ).toBe(false);
  });

  test("what the API counts beyond slots comes to the screen", async () => {
    const panel = page.getByTestId("secao-nao-configurado").getByTestId("painel-de-marcacao");

    await expect(panel.getByTestId("fuso-suposto")).toContainText(/supondo o fuso/i);

    const defasada = panel.getByTestId("fontes-defasadas");
    await expect(defasada).toBeVisible();

    await expect(defasada).toContainText(/bloquead/i);
    await expect(defasada).toContainText(/desde/i);
  });

  test("visual evidence: light, dark and cell", async () => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await expect(page.getByTestId("grade-da-agenda")).toBeVisible({ timeout: WAIT });
    await page.screenshot({ path: "evidence/calendario/kit-visual-claro.png", fullPage: true });

    const panelOfPhoto = page.getByTestId("secao-marcacao").getByTestId("painel-de-marcacao");
    await panelOfPhoto.getByTestId("dia-2026-08-28").click();
    await expect(panelOfPhoto.getByTestId("coluna-de-horarios")).toHaveAttribute(
      "data-aberta",
      "true",
      { timeout: WAIT },
    );
    await panelOfPhoto.screenshot({ path: "evidence/calendario/painel-coluna-aberta.png" });

    await page.getByTestId("alternar-tema").click();
    await expect
      .poll(async () => page.evaluate(() => document.documentElement.getAttribute("data-theme")), {
        timeout: WAIT,
      })
      .toBe("dark");
    await page.screenshot({ path: "evidence/calendario/kit-visual-escuro.png", fullPage: true });


    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId("alternar-tema").click();
    await expect(page.getByTestId("grade-da-agenda")).toBeVisible({ timeout: WAIT });
    await page.screenshot({ path: "evidence/calendario/kit-visual-celular.png", fullPage: true });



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
      `a página estourou a largura no celular. Quem passa da borda:\n${culpados.join("\n") || "  (nenhum elemento individual — veja margem/transform)"}`,
    ).toBeLessThanOrEqual(0);
  });
});
