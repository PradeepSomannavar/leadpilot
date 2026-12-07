import { expect, test } from "./helpers/test";

import { readCredentials, loginAsAdmin } from "./helpers/login-admin";

test.describe.configure({ timeout: 180_000 });

const PHRASE_OF_LANDING = "atendimento e vendas por WhatsApp com agentes de IA";

const SCREENS: ReadonlyArray<readonly [string, string]> = [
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

test("the app screens say their own name in the tab, and none of them fall into the landing title", async ({
  page,
}) => {
  await loginAsAdmin(page, readCredentials());

  const read: Array<{ rota: string; titulo: string }> = [];
  for (const [route, name] of SCREENS) {
    await page.goto(route, { waitUntil: "domcontentloaded" });
    const titulo = await page.title();
    read.push({ rota: route, titulo });

    expect(titulo, `${route} caiu no título default da landing`).not.toContain(PHRASE_OF_LANDING);
    expect(titulo, `${route} não abriu com o nome curto da tela`).toMatch(
      new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} · .+$`),
    );
  }

  const distinct = new Set(read.map((l) => l.titulo));
  expect(
    distinct.size,
    `duas telas abrem a aba com o mesmo título: ${JSON.stringify(read, null, 2)}`,
  ).toBe(SCREENS.length);

  await page.goto("/app/team", { waitUntil: "domcontentloaded" });
  await page.screenshot({ path: "evidence/triagem-14set/727-titulo-equipe.png", fullPage: false });
  // eslint-disable-next-line no-console
  console.log(JSON.stringify(read, null, 2));
});
