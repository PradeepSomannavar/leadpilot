import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const BASE = process.env.E2E_PORT
  ? `http://127.0.0.1:${process.env.E2E_PORT}`
  : "http://127.0.0.1:3100";
const CONVERSATION = "8b9fcd5f-252d-4f6b-9538-f7c2c538807f";
const CONTACT = "564d1c58-52a1-4610-bd43-2d88df13064c";
const ORG = "ad365e5b-45e5-45d3-99fa-33b388501fec";
const BRAND = "sonda-inbox-demanda";
const c = JSON.parse(readFileSync("/Users/rafaelmelgaco/DeskcommCRM/.e2e-creds.json", "utf8"));

function psql(script: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", "supabase_db_deskcomm-crm", "psql", "-U", "postgres", "-d", "postgres", "-tA"],
    { input: script, encoding: "utf8" },
  );
}

const clean = `delete from public.demandas where assunto = '${BRAND}';`;

function seed(): number {
  psql(`
    ${clean}
    insert into public.demandas
      (organization_id, contact_id, aberta_em, origem, estado, assunto, proximo_passo, proximo_passo_em)
    values
      ('${ORG}', '${CONTACT}', now() - interval '9 hours', 'inbound', 'aberta', '${BRAND}', null, null),
      ('${ORG}', '${CONTACT}', now() - interval '3 hours', 'handoff', 'em_atendimento', '${BRAND}',
       'Enviar o orçamento revisado', now() + interval '1 day');
  `);
  return Number(
    psql(
      `select count(*) from public.demandas where contact_id='${CONTACT}' and fechada_em is null;`,
    ).trim(),
  );
}

async function signIn(p: import("@playwright/test").Page): Promise<void> {
  await p.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
  const email = p.locator('input[type="email"]');
  const password = p.locator('input[type="password"]');
  await email.waitFor({ state: "visible" });

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    await email.fill("");
    await email.click();
    await email.pressSequentially(c.users.manager.email, { delay: 12 });
    await password.fill("");
    await password.click();
    await password.pressSequentially(c.password, { delay: 12 });
    const typed = await email.inputValue();
    const passwordOk = (await password.inputValue()).length === c.password.length;
    if (typed === c.users.manager.email && passwordOk) break;
    if (attempt === 3) {
      throw new Error(`campo não aceitou o texto: "${typed}" (esperado "${c.users.manager.email}")`);
    }
  }

  await p.click('button[type="submit"]');
  await p.waitForURL(/\/app/, { timeout: 30000 });
}

async function main(): Promise<void> {
  const inDatabase = seed();
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
  const errors: string[] = [];
  let statusSummary = 0;
  p.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  p.on("response", (r) => {
    if (r.url().includes("/crm-summary")) statusSummary = r.status();
  });

  await signIn(p);

  await p.goto(`${BASE}/app/inbox?id=${CONVERSATION}`, { waitUntil: "networkidle" });
  await p.waitForTimeout(3000);

  const m = (await p.evaluate(`(() => {
    var sec = document.querySelector('[data-testid="inbox-demandas"]');
    if (!sec) return { presente: false };
    var r = sec.getBoundingClientRect();
    var sem = sec.querySelectorAll('[data-testid="demanda-sem-proximo-passo"]');
    var com = sec.querySelectorAll('[data-testid="demanda-com-proximo-passo"]');
    var leads = null;
    var h3s = document.querySelectorAll("h3");
    for (var i = 0; i < h3s.length; i++) {
      // case-INSENSITIVE: o h3 usa \`uppercase\` no CSS e \`innerText\` no browser
      // devolve "LEADS RECENTES". No jsdom do teste unitário não há
      // text-transform, então lá o texto casa e aqui não casava — a medida
      // voltava \`null\` e a asserção reprovava por não ter medido, não por
      // estar errada.
      if (/leads recentes/i.test(h3s[i].innerText)) { leads = h3s[i]; break; }
    }
    return {
      presente: true,
      texto: sec.innerText.replace(/\\s+/g, " ").trim(),
      itens_sem_passo: sem.length,
      itens_com_passo: com.length,
      // A frase, não só a cor — acessibilidade medida, não presumida.
      diz_por_escrito: /Sem próximo passo definido/.test(sec.innerText),
      // Zero lisonjeiro: com dados no banco, dizer "nenhuma" seria a mentira.
      afirma_nenhuma: /Nenhuma demanda aberta/.test(sec.innerText),
      confessa_falha: /Não consegui ler/.test(sec.innerText),
      antes_dos_leads: leads
        ? !!(sec.compareDocumentPosition(leads) & Node.DOCUMENT_POSITION_FOLLOWING)
        : null,
      largura: Math.round(r.width),
      visivel: r.width > 0 && r.height > 0,
      scroll_horizontal:
        document.documentElement.scrollWidth > document.documentElement.clientWidth,
    };
  })()`)) as Record<string, unknown>;

  const statusFeliz = statusSummary;
  const errorsFeliz = [...errors];
  console.log(JSON.stringify({ ...m, statusSummary: statusFeliz, noBanco: inDatabase, erros: errorsFeliz }, null, 2));
  await p.screenshot({ path: "evidence/passo4-inbox-demandas.png", fullPage: false });

  const STEP = "Enviar a segunda via do boleto";
  let statusPatch = 0;
  p.on("response", (r) => {
    if (r.url().includes("/api/v1/demandas/")) statusPatch = r.status();
  });
  await p.locator('[data-testid="marcar-proximo-passo"]').first().click();
  await p.locator('[data-testid="campo-proximo-passo"]').pressSequentially(STEP, { delay: 8 });
  await p.locator('[data-testid="salvar-proximo-passo"]').click();
  await p.waitForTimeout(2500);

  const inDatabaseAfter = psql(
    `select coalesce(proximo_passo,'(nulo)') from public.demandas
      where assunto = '${BRAND}' and proximo_passo is not null;`,
  ).trim();
  const stillWithoutStep = Number(
    psql(
      `select count(*) from public.demandas where assunto='${BRAND}' and proximo_passo is null;`,
    ).trim(),
  );
  const inScreenAfter = (await p.evaluate(`(() => {
    var sec = document.querySelector('[data-testid="inbox-demandas"]');
    return {
      sem_passo: sec.querySelectorAll('[data-testid="demanda-sem-proximo-passo"]').length,
      texto: sec.innerText.replace(/\\s+/g, " ").trim()
    };
  })()`)) as { sem_passo: number; texto: string };
  const audit = psql(
    `select count(*) from public.api_audit_log
      where action = 'demanda.proximo_passo_definido'
        and created_at > now() - interval '2 minutes';`,
  ).trim();
  console.log(
    "CICLO:",
    JSON.stringify({ statusPatch, noBancoDepois: inDatabaseAfter, aindaSemPasso: stillWithoutStep, naTelaDepois: inScreenAfter, audit }),
  );
  await p.screenshot({ path: "evidence/passo4-inbox-proximo-passo.png", fullPage: false });

  await p.route("**/crm-summary", (r) =>
    r.fulfill({ status: 500, contentType: "application/json", body: '{"error":{"code":"boom"}}' }),
  );
  await p.reload({ waitUntil: "networkidle" });
  await p.waitForTimeout(2500);
  const failure = (await p.evaluate(`(() => {
    var sec = document.querySelector('[data-testid="inbox-demandas"]');
    if (!sec) return { presente: false };
    var t = sec.innerText;
    return {
      presente: true,
      confessa: /Não consegui ler/.test(t),
      mente: /Nenhuma demanda aberta/.test(t),
      oferece_retry: /Tentar de novo/.test(t),
    };
  })()`)) as Record<string, unknown>;
  console.log("SOB FALHA:", JSON.stringify(failure));
  await p.screenshot({ path: "evidence/passo4-inbox-demandas-falha.png", fullPage: false });

  await b.close();
  psql(clean);

  const cases: Array<[string, boolean]> = [
    ["a rota respondeu 200", statusFeliz === 200],
    ["a seção está na tela", m.presente === true],
    ["mostra TODAS as demandas abertas do banco", Number(m.itens_sem_passo) + Number(m.itens_com_passo) === inDatabase],
    ["a sem próximo passo é distinguível", Number(m.itens_sem_passo) >= 1],
    ["a com próximo passo também aparece", Number(m.itens_com_passo) >= 1],
    ["diz a ausência por escrito, não só por cor", m.diz_por_escrito === true],
    ["NÃO afirma 'nenhuma demanda' havendo demanda", m.afirma_nenhuma === false],
    ["não confessa falha de leitura (a RLS deixou ler)", m.confessa_falha === false],
    ["vem antes dos negócios", m.antes_dos_leads === true],
    ["sem scroll horizontal", m.scroll_horizontal === false],
    ["sem erro de console", errorsFeliz.length === 0],
    ["sob falha: a seção continua na tela", failure.presente === true],
    ["sob falha: CONFESSA que não conseguiu ler", failure.confessa === true],
    ["sob falha: NÃO afirma 'nenhuma demanda aberta'", failure.mente === false],
    ["sob falha: oferece tentar de novo", failure.oferece_retry === true],
    ["ciclo: o PATCH respondeu 200", statusPatch === 200],
    ["ciclo: o BANCO gravou o próximo passo", inDatabaseAfter.includes(STEP)],
    ["ciclo: sobrou 1 demanda sem passo (a outra já tinha)", stillWithoutStep === 0],
    ["ciclo: a tela releu e a demanda saiu do estado de vazamento", inScreenAfter.sem_passo === 0],
    ["ciclo: o texto novo aparece na tela", inScreenAfter.texto.includes(STEP)],
    ["ciclo: emitiu audit (invariante 3)", Number(audit) >= 1],
  ];
  let failures = 0;
  for (const [name, ok] of cases) {
    console.log(`${ok ? "  ok  " : "FALHA "} ${name}`);
    if (!ok) failures += 1;
  }
  console.log(failures === 0 ? "\nTODOS OS CASOS PASSARAM" : `\n${failures} CASO(S) FALHARAM`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  psql(clean);
  console.error(e);
  process.exit(1);
});
