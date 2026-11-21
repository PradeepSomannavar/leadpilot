import { expect, test } from "./helpers/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";

test.describe.configure({ timeout: 180_000 });

/** O pedaço do título DEFAULT — se ele aparece, a página não declarou o seu. */
const FRASE_DA_LANDING = "atendimento e vendas por WhatsApp com agentes de IA";

const TELAS: ReadonlyArray<readonly [string, string]> = [
  ["/app/inbox", "Inbox"],
  ["/app/crm", "CRM"],
  ["/app/contacts", "Contacts"],
  ["/app/kanban", "Pipelines"],
  ["/app/team", "Team"],
  ["/app/tasks", "Tasks"],
  ["/app/activities", "Activities"],
  ["/app/settings", "Settings"],
  ["/app/templates", "Quick replies"],
  ["/app/webhooks", "Webhooks"],
  ["/app/metrics", "Performance"],
  ["/app/radar", "Radar"],
  ["/app/audit", "Audit Log"],
  ["/app/ai", "AI agent"],
  ["/app/analise", "Analytics"],
  ["/app/products", "Products"],
  ["/app/connections", "Connections"],
  ["/app/ai/cases/avisos", "WhatsApp alert"],
];

test("as telas do app dizem o próprio nome na aba, e nenhuma cai no título da landing", async ({
  page,
}) => {
  await loginComoAdmin(page, lerCreds());

  const lidos: Array<{ rota: string; titulo: string }> = [];
  for (const [rota, nome] of TELAS) {
    await page.goto(rota, { waitUntil: "domcontentloaded" });
    const titulo = await page.title();
    lidos.push({ rota, titulo });

    expect(titulo, `${rota} caiu no título default da landing`).not.toContain(FRASE_DA_LANDING);
    expect(titulo, `${rota} não abriu com o nome curto da tela`).toMatch(
      new RegExp(`^${nome.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} · .+$`),
    );
  }

  const distintos = new Set(lidos.map((l) => l.titulo));
  expect(
    distintos.size,
    `duas telas abrem a aba com o mesmo título: ${JSON.stringify(lidos, null, 2)}`,
  ).toBe(TELAS.length);

  // O título é invisível em screenshot — a evidência é a lista medida.
  await page.goto("/app/team", { waitUntil: "domcontentloaded" });
  await page.screenshot({ path: "evidence/triagem-14set/727-titulo-equipe.png", fullPage: false });
  // eslint-disable-next-line no-console
  console.log(JSON.stringify(lidos, null, 2));
});
