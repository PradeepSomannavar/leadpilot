import * as fs from "node:fs";
import * as path from "node:path";

import { chromium, type Page } from "@playwright/test";

import { generateTotp, msUntilNextTotpWindow } from "./e2e/utils/totp";

const PORT = process.env.E2E_PORT ?? "3011";
const BASE = `http://localhost:${PORT}`;
const CREDS = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), ".e2e-creds.json"), "utf8"),
) as {
  password: string;
  users: Record<string, { email: string }>;
  admin_totp?: { secret: string };
  capacidades: { agent_id: string };
};

const achados: string[] = [];
function find(severity: "DEFEITO" | "ATENCAO" | "OK", text: string): void {
  achados.push(`[${severity}] ${text}`);
  console.info(`[${severity}] ${text}`);
}

async function login(page: Page): Promise<void> {
  await page.goto(`${BASE}/login`);
  await page.locator("#email").fill(CREDS.users.manager!.email);
  await page.locator("#password").fill(CREDS.password);
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await page.waitForURL(/\/app(\/|$)/);
}

async function main(): Promise<void> {
  const browser = await chromium.launch();


  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  await login(page);
  await page.goto(`${BASE}/app/ai/agents/${CREDS.capacidades.agent_id}`);
  await page.getByTestId("tool-picker").waitFor({ state: "visible", timeout: 90_000 });

  await page.getByTestId("pacote-atender").scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  const overlap = await page.getByTestId("pacote-atender").evaluate((el) => {
    const r = el.getBoundingClientRect();
    const points = [
      { nome: "canto superior direito", x: r.right - 30, y: r.top + 30 },
      { nome: "centro", x: r.left + r.width / 2, y: r.top + r.height / 2 },
      { nome: "contagem (rodapé do cabeçalho)", x: r.left + 120, y: r.top + 70 },
    ];
    return points.map((p) => {
      const inBoard =
        p.x >= 0 && p.y >= 0 && p.x <= window.innerWidth && p.y <= window.innerHeight;
      if (!inBoard) return { ponto: p.nome, medivel: false, dentro: false, intruso: null };
      const target = document.elementFromPoint(p.x, p.y);
      const inside = target ? el.contains(target) : false;
      return {
        ponto: p.nome,
        medivel: true,
        dentro: inside,
        intruso: inside ? null : (target?.className?.toString?.() ?? target?.tagName ?? "null"),
      };
    });
  });
  const mediveis = overlap.filter((s) => s.medivel);
  if (mediveis.length === 0) {
    find("ATENCAO", "sobreposição: nenhum ponto ficou dentro da viewport — medição inválida, não conclusão");
  } else {
    for (const s of mediveis) {
      if (!s.dentro) find("DEFEITO", `algo cobre o card no ponto "${s.ponto}": ${s.intruso}`);
    }
    if (mediveis.every((s) => s.dentro)) {
      find(
        "OK",
        `nada cobre o card do pacote em 1280x800 (${mediveis.length} pontos medidos) — o widget do screenshot era do render do elemento, não da tela`,
      );
    }
  }

  const contrastes = await page.evaluate(() => {
    const out: Array<{ texto: string; razao: number; tamanhoPx: number }> = [];
    for (const el of document.querySelectorAll(
      '[data-testid^="capacidade-"] *, [data-testid^="pacote-"] *, [data-testid^="uso-"] *, [data-testid="tool-picker"] p, [data-testid="tool-picker"] label',
    )) {
      const t = (el.textContent ?? "").trim();
      if (!t || t.length > 40 || el.children.length > 0) continue;
      const cs = getComputedStyle(el);

      let background = "rgb(255, 255, 255)";
      let current: Element | null = el;
      while (current) {
        const bg = getComputedStyle(current).backgroundColor;
        if (bg && !/rgba?\(0, 0, 0, 0\)/.test(bg)) {
          background = bg;
          break;
        }
        current = current.parentElement;
      }

      const lums: number[] = [];
      for (const color of [cs.color, background]) {
        const m = color.match(/\d+(\.\d+)?/g);
        if (!m) {
          lums.push(0);
          continue;
        }
        const channels: number[] = [];
        for (const v of m.slice(0, 3)) {
          const c = Number(v) / 255;
          channels.push(c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
        }
        lums.push(0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!);
      }

      const reason = (Math.max(lums[0]!, lums[1]!) + 0.05) / (Math.min(lums[0]!, lums[1]!) + 0.05);
      out.push({
        texto: t.slice(0, 34),
        razao: Math.round(reason * 100) / 100,
        tamanhoPx: parseFloat(cs.fontSize),
      });
    }
    return out;
  });

  const ruins = contrastes.filter((c) => c.razao < 4.5);
  if (contrastes.length < 10) {
    find(
      "ATENCAO",
      `contraste: só ${contrastes.length} textos casaram o seletor — amostra pequena demais para concluir "nenhum abaixo de 4.5". Não é aprovação`,
    );
  }
  if (ruins.length > 0) {
    for (const r of ruins.slice(0, 6)) {
      find("ATENCAO", `contraste ${r.razao}:1 (mínimo AA 4.5) em "${r.texto}" (${r.tamanhoPx}px)`);
    }
  } else {
    find("OK", `contraste: ${contrastes.length} textos medidos, nenhum abaixo de 4.5:1`);
  }


  for (const vp of [
    { w: 1280, h: 800, nome: "notebook comum" },
    { w: 1024, h: 768, nome: "notebook antigo" },
    { w: 390, h: 844, nome: "celular" },
  ]) {
    await page.setViewportSize({ width: vp.w, height: vp.h });
    await page.waitForTimeout(300);
    const m = await page.evaluate(() => ({
      overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      alturaDoPicker: document.querySelector('[data-testid="tool-picker"]')!.getBoundingClientRect().height,
      alturaDaJanela: window.innerHeight,
    }));
    if (m.overflowX > 1) {
      find(
        "ATENCAO",
        `${vp.nome} (${vp.w}x${vp.h}): a página rola ${m.overflowX}px na horizontal — comparar com o controle abaixo antes de atribuir a esta tela`,
      );
    } else {
      find("OK", `${vp.nome} (${vp.w}x${vp.h}): sem rolagem horizontal; o bloco de capacidades ocupa ${Math.round(m.alturaDoPicker / m.alturaDaJanela * 10) / 10}x a altura da tela`);
    }
  }


  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${BASE}/app/ai/agents`);
  await page.waitForTimeout(800);
  const control = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  find(
    control > 1 ? "ATENCAO" : "OK",
    `controle em 390x844: a LISTA de agentes (tela que não é desta wave) estoura ${control}px — este é o piso do app; o que passar disso na tela de capacidades é desta wave`,
  );
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${BASE}/app/ai/agents/${CREDS.capacidades.agent_id}`);
  await page.getByTestId("tool-picker").waitFor({ state: "visible", timeout: 90_000 });

  const keyboard = await page.evaluate(() => {
    const target = document.querySelector('[data-testid="switch-pacote-atender"]') as HTMLButtonElement | null;
    if (!target) return { existe: false, habilitado: false, focavel: false };
    if (target.disabled) return { existe: true, habilitado: false, focavel: false };
    target.focus();
    return { existe: true, habilitado: true, focavel: document.activeElement === target };
  });
  if (!keyboard.habilitado) {
    find(
      "ATENCAO",
      "teclado (manager): não medido — o switch está desabilitado por readOnly. Medido abaixo com sessão de admin",
    );
  } else if (!keyboard.focavel) {
    find("DEFEITO", "o switch do pacote não recebe foco de teclado");
  } else {
    find("OK", "o switch do pacote recebe foco de teclado");
  }


  const ctxAdmin = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const admin = await ctxAdmin.newPage();
  await admin.goto(`${BASE}/login`);
  await admin.locator("#email").fill(CREDS.users.admin!.email);
  await admin.locator("#password").fill(CREDS.password);
  await admin.getByRole("button", { name: "Log in", exact: true }).click();
  await admin.waitForURL(/\/login\/mfa/);
  for (let attempt = 0; attempt < 2; attempt++) {
    if (msUntilNextTotpWindow() < 3_000) await admin.waitForTimeout(msUntilNextTotpWindow() + 200);
    await admin.locator('input[aria-label="Dígito 1"]').click();
    await admin.keyboard.type(generateTotp(CREDS.admin_totp!.secret), { delay: 40 });
    try {
      await admin.waitForURL(/\/app\//, { timeout: 8_000 });
      break;
    } catch {
      await admin.waitForTimeout(msUntilNextTotpWindow() + 200);
    }
  }
  await admin.goto(`${BASE}/app/ai/agents/${CREDS.capacidades.agent_id}`);
  await admin.getByTestId("tool-picker").waitFor({ state: "visible", timeout: 90_000 });
  const keyboardAdmin = await admin.evaluate(() => {
    const target = document.querySelector('[data-testid="switch-pacote-atender"]') as HTMLButtonElement | null;
    if (!target || target.disabled) return { medivel: false, focavel: false, rotulo: null as string | null };
    target.focus();
    return {
      medivel: true,
      focavel: document.activeElement === target,
      rotulo: target.getAttribute("aria-label"),
    };
  });
  if (!keyboardAdmin.medivel) {
    find("ATENCAO", "teclado (admin): switch ainda desabilitado — cenário não alcançado");
  } else {

    await admin.keyboard.press("Space");
    const called = await admin
      .getByTestId("pacote-atender")
      .getAttribute("data-estado")
      .catch(() => null);
    find(
      keyboardAdmin.focavel && called === "ligado" ? "OK" : "DEFEITO",
      `teclado (admin): foco=${keyboardAdmin.focavel}, rótulo="${keyboardAdmin.rotulo}", ligar com Espaço deixou o pacote em "${called}"`,
    );
  }


  const ctxDark = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    colorScheme: "dark",
  });
  const dark = await ctxDark.newPage();
  await login(dark);
  await dark.goto(`${BASE}/app/ai/agents/${CREDS.capacidades.agent_id}`);
  await dark.getByTestId("tool-picker").waitFor({ state: "visible", timeout: 90_000 });
  const themeDark = await dark.evaluate(() => {
    const root = document.documentElement;
    const block = document.querySelector('[data-testid="criticas-atender"]') as HTMLElement | null;
    return {
      classeDark: root.className.includes("dark"),
      fundoDaPagina: getComputedStyle(document.body).backgroundColor,
      corDoAvisoCritico: block ? getComputedStyle(block.querySelector("p")!).color : null,
    };
  });
  const channelsBackground = (themeDark.fundoDaPagina.match(/\d+/g) ?? ["255"]).map(Number);
  const backgroundDark = channelsBackground.slice(0, 3).reduce((a, b) => a + b, 0) / 3 < 80;
  find(
    backgroundDark ? "OK" : "DEFEITO",
    `tema escuro ${backgroundDark ? "em vigor" : "NÃO aplicado"}: fundo=${themeDark.fundoDaPagina}, aviso crítico=${themeDark.corDoAvisoCritico}`,
  );
  fs.mkdirSync(path.join(process.cwd(), "evidence", "ai-360-w1"), { recursive: true });
  await dark
    .getByTestId("tool-picker")
    .screenshot({ path: "evidence/ai-360-w1/w1-tema-escuro.png" });

  const ctxError = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const pError = await ctxError.newPage();
  await login(pError);
  let requestBlocked = false;
  await pError.route("**/api/v1/ai/agents/*/tool-usage*", (r) => {
    requestBlocked = true;
    return r.abort();
  });
  await pError.goto(`${BASE}/app/ai/agents/${CREDS.capacidades.agent_id}`);
  await pError.getByRole("tab", { name: /capacidades/i }).click();
  const error = await pError
    .getByText(/não foi possível carregar/i)
    .waitFor({ state: "visible", timeout: 20_000 })
    .then(() => true)
    .catch(() => false);
  if (!requestBlocked) {
    find("ATENCAO", "estado de erro: não medido — a requisição nem chegou a ser feita (rota não interceptada)");
  }
  else {
    find(
      error ? "OK" : "DEFEITO",
      error
        ? "aba Capacidades com a rota fora do ar: mostra recado, não tela em branco"
        : "aba Capacidades com a rota fora do ar: NÃO mostra recado ao usuário",
    );
  }

  await browser.close();

  console.info(`\n===== RESUMO =====`);
  console.info(`defeitos: ${achados.filter((a) => a.startsWith("[DEFEITO")).length}`);
  console.info(`atenção:  ${achados.filter((a) => a.startsWith("[ATENCAO")).length}`);
  console.info(`ok:       ${achados.filter((a) => a.startsWith("[OK")).length}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
