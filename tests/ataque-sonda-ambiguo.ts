
import { chromium } from "@playwright/test";
import pg from "pg";

import { BASE, CREDS, carimbar, login, shotPage } from "./qa-helpers";
import { carregarEnvLocal } from "../scripts/lib/env-de-teste";

const env = carregarEnvLocal();
const ORG = CREDS.org_id as string;

async function main(): Promise<void> {
  const suffix = carimbar([
    "tests/sonda-ambiguo-na-caixa.ts",
    "app/api/v1/pipelines/[id]/board/route.ts",
    "lib/ai/agent-inbox-copy.ts",
  ]);
  const pool = new pg.Pool({ connectionString: env.SUPABASE_DB_URL });
  let plantado: string | null = null;

  try {
    const { rows: alvos } = await pool.query<{ contact_id: string; abertos: string }>(
      `select ls.contact_id,
              (select count(*) from crm_leads x
                where x.organization_id = $1 and x.contact_id = ls.contact_id
                  and x.status = 'open') as abertos
         from lead_state ls
         join crm_leads l on l.contact_id = ls.contact_id and l.status = 'open'
        where ls.organization_id = $1 and coalesce(ls.next_action, '') <> ''
          and (select count(*) from crm_leads x
                where x.organization_id = $1 and x.contact_id = ls.contact_id
                  and x.status = 'open') = 1
        order by ls.contact_id
        limit 1`,
      [ORG],
    );
    const target = alvos[0];
    if (!target) throw new Error("sem contato elegível — o ataque não se monta");
    console.info(
      `[alvo] contato ${target.contact_id.slice(0, 8)} com ${target.abertos} negócio aberto — SEM ambiguidade`,
    );

    const preexistentes = await pool.query(
      `select id from agent_inbox_items
        where organization_id = $1 and kind = 'next_action_ambiguous' and ref_id = $2`,
      [ORG, target.contact_id],
    );
    console.info(`[antes] avisos deste kind para o alvo: ${preexistentes.rowCount}`);



    const { rows: created } = await pool.query<{ id: string }>(
      `insert into agent_inbox_items
         (organization_id, kind, severity, title, body, ref_kind, ref_id, status)
       values ($1, 'next_action_ambiguous', 'warn',
               'A IA propôs uma próxima ação, mas o contato tem 2 negócios abertos',
               'Proposta: "planta do ataque". Escolha a qual negócio ela pertence — o sistema não adivinha para não executar no negócio errado.',
               'contact', $2, 'open')
       returning id`,
      [ORG, target.contact_id],
    );
    plantado = created[0]!.id;
    console.info(`[planta] aviso inserido à mão: ${plantado.slice(0, 8)} — zero código de produção rodou`);

    const browser = await chromium.launch();
    const page = await browser
      .newContext({ viewport: { width: 1440, height: 900 } })
      .then((c) => c.newPage());
    page.setDefaultTimeout(60_000);
    await login(page, "admin");



    await page.goto(`${BASE}/app/ai/inbox`, { waitUntil: "networkidle" });

    const { rows: items } = await pool.query(
      `select id from agent_inbox_items
        where organization_id = $1 and kind = 'next_action_ambiguous' and ref_id = $2`,
      [ORG, target.contact_id],
    );

    const row = page
      .locator('[data-testid="inbox-item"]')
      .filter({ hasText: "A IA propôs uma próxima ação" });
    await row.first().waitFor({ state: "visible", timeout: 15_000 }).catch(() => null);
    const inScreen = await row.count();
    const text = inScreen > 0 ? await row.first().innerText() : "";
    await shotPage(page, `wave-4-ataque-sonda-verde-sem-deteccao${suffix}.png`);
    await browser.close();

    const wasborn = items.length === 1 && inScreen === 1;
    const rotulado = /Próxima ação sem negócio definido/.test(text);
    const withoutGeneric = !/Aviso do assistente/.test(text);
    const askChoice = /Escolha a qual negócio ela pertence/.test(text);

    console.info("\n=== AS QUATRO ASSERÇÕES DA SONDA, CONTRA UM AVISO PLANTADO ===");
    console.info(`  nasceu (itens=1 e naTela=1) : ${wasborn}`);
    console.info(`  rótulo específico            : ${rotulado}`);
    console.info(`  não cai no genérico          : ${withoutGeneric}`);
    console.info(`  corpo diz o que fazer        : ${askChoice}`);
    console.info(
      wasborn && rotulado && withoutGeneric && askChoice
        ? "\n==> 4/4 VERDE sem o board ter detectado nada. O verde prova o RÓTULO, não a CORRENTE.\n" +
            "    Conserto: ler a contagem ANTES de abrir o board e exigir que ela suba de 0 para 1."
        : "\n==> alguma asserção reprovou — o furo NÃO se confirma por este caminho.",
    );
  } finally {
    if (plantado) {
      const r = await pool.query(`delete from agent_inbox_items where id = $1`, [plantado]);
      console.info(`[limpeza] aviso plantado removido (${r.rowCount})`);
    }
    await pool.end();
  }
}

main().catch((err) => {
  console.error("❌ ataque falhou:", err);
  process.exit(1);
});
